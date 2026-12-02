(() => {
  const root = document.getElementById('participantAdmin');
  const labels = {PENDING:'Chờ duyệt', ACTIVE:'Đang hoạt động', REJECTED:'Đã từ chối', BLOCKED:'Đã khóa'};
  const actions = {approve:'Duyệt', reject:'Từ chối', block:'Khóa', reset:'Đặt lại lượt thi', unlink:'Gỡ thiết bị', edit:'Chỉnh sửa'};
  const checks = {
    reject:'Từ chối yêu cầu cấp tài khoản này?',
    block:'Khóa tài khoản và kết thúc phiên đăng nhập hiện tại?',
    reset:'Cấp lại lượt cho tất cả bài thi của học viên? Lịch sử điểm vẫn được giữ.',
    unlink:'Gỡ thiết bị hiện tại để học viên có thể đăng nhập lại trên thiết bị khác?'
  };
  root.innerHTML = `
    <div class="participant-scroll">
      <form class="participant-filters">
        <label>Học viên<input type="search" name="query" placeholder="Họ tên, email hoặc công ty"></label>
        <label>Trạng thái<select name="status"><option value="">Tất cả trạng thái</option></select></label>
        <button type="submit" class="button secondary-button">Lọc</button>
        <button type="button" class="button" data-create>Tạo tài khoản</button>
      </form>
      <form class="participant-editor" hidden>
        <h2></h2>
        <div class="participant-fields">
          <label>Họ và tên<input name="name" required maxlength="120" autocomplete="off"></label>
          <label>Email<input name="email" type="email" required maxlength="254" autocomplete="off"></label>
          <label>Công ty<input name="company" maxlength="150" autocomplete="off"></label>
          <label>Giới hạn lượt thi<select name="maxAttempts"><option value="1">1 lượt</option><option value="2">2 lượt</option></select></label>
        </div>
        <label>Ghi chú nội bộ<textarea name="notes" rows="2" maxlength="1000"></textarea></label>
        <div class="participant-actions">
          <button type="button" class="button secondary-button" data-cancel>Hủy</button>
          <button type="submit" class="button">Lưu tài khoản</button>
        </div>
      </form>
      <p class="participant-feedback" role="status"></p>
      <ul class="participant-list"></ul>
      <nav class="participant-actions participant-pages" aria-label="Trang danh sách học viên" hidden>
        <button type="button" class="button secondary-button" data-prev>Trang trước</button>
        <span></span>
        <button type="button" class="button secondary-button" data-next>Trang sau</button>
      </nav>
    </div>`;

  const filters = root.querySelector('.participant-filters');
  const editor = root.querySelector('.participant-editor');
  const feedback = root.querySelector('.participant-feedback');
  const list = root.querySelector('.participant-list');
  const pager = root.querySelector('.participant-pages');
  const create = root.querySelector('[data-create]');
  const previous = pager.querySelector('[data-prev]');
  const next = pager.querySelector('[data-next]');
  for (const [value,label] of Object.entries(labels)) filters.elements.status.add(new Option(label,value));

  let request, revision = 0, page = 1, search = {}, selected, busy = false, loaded = false;
  function closeEditor() {
    editor.hidden = true;
    editor.reset();
    selected = null;
  }
  function openEditor(row) {
    selected = row;
    editor.querySelector('h2').textContent = row ? 'Chỉnh sửa tài khoản' : 'Tạo tài khoản học viên';
    for (const [key,value] of Object.entries({name:row?.name || '', email:row?.email || '', company:row?.company || '', notes:row?.notes || '', maxAttempts:row?.maxAttempts || 2})) {
      editor.elements[key].value = value;
    }
    editor.hidden = false;
    editor.elements.name.focus();
  }
  function setBusy(value) {
    busy = value;
    root.setAttribute('aria-busy', String(value));
    for (const field of root.querySelectorAll('button, input, select, textarea')) {
      field.disabled = value || Boolean(field.dataset.boundary) || (field === create && !loaded);
    }
  }
  function renderRow(row) {
    const item = document.createElement('li');
    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = row.name || row.email;
    const details = document.createElement('p');
    details.textContent = [row.email, row.company, row.registrationType, labels[row.status], row.status === 'ACTIVE' && row.maxAttempts + ' lượt thi',
      row.resetPending && 'Có yêu cầu đặt lại lượt'].filter(Boolean).join(' · ');
    const dates = document.createElement('p');
    for (const [date,label] of [[row.requestedAt,'Gửi yêu cầu'],[row.resetAt,'Đặt lại lượt']]) {
      if (!date) continue;
      const time = new Date(date).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'});
      dates.append((dates.textContent ? ' · ' : '') + label + ' ' + time);
    }
    info.append(name,details);
    if (dates.textContent) info.append(dates);
    const controls = document.createElement('div');
    controls.className = 'participant-actions';
    let available = ['edit'];
    if (row.status === 'ACTIVE') available.push('reset', ...(row.linked ? ['unlink'] : []), 'block');
    else if (row.status === 'PENDING') available = ['approve','reject','edit'];
    else available.unshift('approve');
    for (const operation of row.id ? available : []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button ' + (operation === 'approve' && row.status === 'PENDING' ? '' : 'secondary-button');
      button.textContent = operation === 'approve' && row.status !== 'PENDING' ? 'Mở lại' : actions[operation];
      button.addEventListener('click', () => {
        if (operation === 'edit') openEditor(row);
        else if (!checks[operation] || window.confirm(checks[operation])) void save(operation,row);
      });
      controls.append(button);
    }
    if (!row.id) info.append('Cần cập nhật mã tài khoản để thao tác.');
    item.append(info,controls);
    return item;
  }
  async function refresh(notice = '') {
    const current = ++revision;
    setBusy(true);
    feedback.textContent = notice || 'Đang tải danh sách học viên…';
    try {
      const data = await request('adminParticipantAccounts',{...search,page});
      if (current !== revision) return;
      loaded = true;
      page = data.page;
      list.replaceChildren(...data.accounts.map(renderRow));
      pager.hidden = data.pages <= 1;
      previous.dataset.boundary = page === 1 ? 'true' : '';
      next.dataset.boundary = page >= data.pages ? 'true' : '';
      pager.querySelector('span').textContent = page + ' / ' + data.pages;
      feedback.textContent = [notice, data.total ? data.total + ' tài khoản' : 'Không tìm thấy tài khoản.'].filter(Boolean).join(' ');
    } catch (error) {
      if (current !== revision) return;
      loaded = false;
      list.replaceChildren();
      pager.hidden = true;
      feedback.textContent = /Yêu cầu không hợp lệ|Không hỗ trợ/i.test(error.message)
        ? 'Cần cập nhật Apps Script V2.9 để quản lý học viên.' : error.message;
    } finally {
      if (current === revision) setBusy(false);
    }
  }
  async function save(operation,row,fields = {}) {
    if (busy) return;
    const current = ++revision;
    setBusy(true);
    feedback.textContent = 'Đang lưu…';
    try {
      const result = await request('adminManageParticipant',{
        operation, accountId:row?.id, expectedStatus:row?.status, expectedResetAt:row?.resetAt, ...fields
      });
      if (current !== revision) return;
      closeEditor();
      await refresh(result.message);
    } catch (error) {
      if (current === revision) feedback.textContent = error.message;
    } finally {
      if (current === revision) setBusy(false);
    }
  }
  filters.addEventListener('submit', event => {
    event.preventDefault();
    search = Object.fromEntries(new FormData(filters));
    page = 1;
    closeEditor();
    void refresh();
  });
  editor.addEventListener('submit', event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(editor));
    fields.maxAttempts = Number(fields.maxAttempts);
    void save(selected ? 'edit' : 'create', selected, fields);
  });
  create.addEventListener('click', () => openEditor(null));
  root.querySelector('[data-cancel]').addEventListener('click',closeEditor);
  previous.addEventListener('click', () => { page--; closeEditor(); void refresh(); });
  next.addEventListener('click', () => { page++; closeEditor(); void refresh(); });
  window.ParticipantAdmin = {
    open(adminRequest) {
      request = adminRequest;
      if (!busy) void refresh();
    },
    clear() {
      revision++;
      loaded = false;
      search = {};
      page = 1;
      filters.reset();
      closeEditor();
      list.replaceChildren();
      pager.hidden = true;
      feedback.textContent = '';
      setBusy(false);
    }
  };
})();
