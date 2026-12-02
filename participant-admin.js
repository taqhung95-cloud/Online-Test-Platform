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
      <form class="admin-review-controls participant-filters">
        <input type="search" name="query" aria-label="Lọc học viên theo họ tên, email hoặc công ty" placeholder="Họ tên, email hoặc công ty">
        <select name="status" aria-label="Trạng thái"><option value="">Tất cả trạng thái</option></select>
        <button type="submit" class="button secondary-button">Lọc</button>
        <button type="button" class="button secondary-button" data-reload>Tải lại</button>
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
      <div class="enrollment-review-bulk participant-bulk" hidden>
        <label><input type="checkbox" data-select-page>Chọn tất cả trên trang này</label>
        <button type="button" class="button" data-approve-selected disabled>Duyệt đã chọn</button>
      </div>
      <p class="admin-review-feedback" role="status"></p>
      <ul class="participant-bulk-errors" hidden></ul>
      <ul class="participant-list"></ul>
      <nav class="participant-actions participant-pages" aria-label="Trang danh sách học viên" hidden>
        <button type="button" class="button secondary-button" data-prev>Trang trước</button>
        <span></span>
        <button type="button" class="button secondary-button" data-next>Trang sau</button>
      </nav>
    </div>`;

  const filters = root.querySelector('.participant-filters');
  const editor = root.querySelector('.participant-editor');
  const feedback = root.querySelector('.admin-review-feedback');
  const list = root.querySelector('.participant-list');
  const pager = root.querySelector('.participant-pages');
  const create = root.querySelector('[data-create]');
  const reload = root.querySelector('[data-reload]');
  const bulk = root.querySelector('.participant-bulk');
  const selectPage = root.querySelector('[data-select-page]');
  const approveSelected = root.querySelector('[data-approve-selected]');
  const bulkErrors = root.querySelector('.participant-bulk-errors');
  const selection = new Set();
  const pendingRows = new Map();
  const initialSearch = {status:'PENDING'};
  const savedStatus = {approve:'ACTIVE',reject:'REJECTED',block:'BLOCKED'};
  const previous = pager.querySelector('[data-prev]');
  const next = pager.querySelector('[data-next]');
  for (const [value,label] of Object.entries(labels)) filters.elements.status.add(new Option(label,value));

  filters.elements.status.value = initialSearch.status;
  let request, revision = 0, page = 1, search = initialSearch, selected, saving = false, loading = false, loaded = false;
  let bulkSupported = true;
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
  function syncControls() {
    list.setAttribute('aria-busy', String(loading));
    for (const field of root.querySelectorAll('button, input, select, textarea')) {
      field.disabled = saving || Boolean(field.dataset.boundary)
        || (loading && Boolean(field.closest('.participant-filters,.participant-pages')) && field !== create)
        || (field === create && !loaded);
    }
    const count = selection.size;
    bulk.hidden = !pendingRows.size;
    selectPage.checked = count > 0 && count === pendingRows.size;
    selectPage.indeterminate = count > 0 && count < pendingRows.size;
    approveSelected.disabled = saving || !count;
    approveSelected.textContent = count ? 'Duyệt đã chọn (' + count + ')' : 'Duyệt đã chọn';
  }
  function renderRow(row) {
    const item = document.createElement('li');
    item.className = 'learning-row enrollment-review-row admin-review-row';
    const info = document.createElement('div');
    info.className = 'admin-review-identity';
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
    controls.className = 'admin-review-actions';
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
        else if (!checks[operation] || window.confirm(checks[operation])) void save(operation,row,{},item);
      });
      controls.append(button);
    }
    if (!row.id) info.append('Cần cập nhật mã tài khoản để thao tác.');
    if (row.id && row.status === 'PENDING') {
      const choice = document.createElement('label');
      choice.className = 'enrollment-review-choice';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.setAttribute('aria-label', 'Chọn ' + [row.name,row.email].filter(Boolean).join(' · '));
      checkbox.checked = selection.has(row.id);
      checkbox.onchange = () => {
        if (checkbox.checked) selection.add(row.id);
        else selection.delete(row.id);
        syncControls();
      };
      choice.append(checkbox);
      item.append(choice);
      pendingRows.set(row.id,{row,item,checkbox});
    }
    item.append(info,controls);
    return item;
  }
  async function refresh(notice = '', query = search, requestedPage = page) {
    const current = ++revision;
    loading = true;
    syncControls();
    feedback.textContent = [notice, 'Đang tải danh sách học viên…'].filter(Boolean).join(' ');
    try {
      const data = await request('adminParticipantAccounts',{...query,page:requestedPage});
      if (current !== revision) return;
      loaded = true;
      search = query;
      page = data.page;
      pendingRows.clear();
      list.replaceChildren(...data.accounts.map(renderRow));
      for (const id of selection) if (!pendingRows.has(id)) selection.delete(id);
      pager.hidden = data.pages <= 1;
      previous.dataset.boundary = page === 1 ? 'true' : '';
      next.dataset.boundary = page >= data.pages ? 'true' : '';
      pager.querySelector('span').textContent = page + ' / ' + data.pages;
      feedback.textContent = [notice, data.total ? data.total + ' tài khoản' : 'Không tìm thấy tài khoản.'].filter(Boolean).join(' ');
      reload.onclick = () => refresh();
    } catch (error) {
      if (current !== revision) return;
      const message = /Yêu cầu không hợp lệ|Không hỗ trợ/i.test(error.message)
        ? 'Cần cập nhật Apps Script V2.9 để quản lý học viên.'
        : error.isTransportError
          ? 'Chưa tải được danh sách mới. Bấm Tải lại để thử lại.'
          : error.message;
      feedback.textContent = [notice, message].filter(Boolean).join(' ');
      reload.onclick = () => refresh(notice,query,requestedPage);
    } finally {
      if (current === revision) {
        loading = false;
        syncControls();
      }
    }
  }
  async function save(operation,row,fields = {},item) {
    if (saving) return;
    const current = ++revision;
    loading = false;
    saving = true;
    syncControls();
    feedback.textContent = 'Đang lưu…';
    try {
      const result = await request('adminManageParticipant',{
        operation, accountId:row?.id, expectedStatus:row?.status, expectedResetAt:row?.resetAt, ...fields
      });
      if (current !== revision) return;
      if (item && savedStatus[operation]) {
        updateStatus(row,item,savedStatus[operation]);
      }
      closeEditor();
      saving = false;
      void refresh(result.message);
    } catch (error) {
      if (current !== revision) return;
      saving = false;
      if (error.uncertain) {
        void refresh('Chưa nhận được xác nhận lưu. Kiểm tra trạng thái trước khi thao tác lại.');
      } else {
        feedback.textContent = error.message;
        syncControls();
      }
    }
  }
  function updateStatus(row,item,status) {
    if (row.status === status) return;
    selection.delete(row.id);
    pendingRows.delete(row.id);
    if (search.status && search.status !== status) item.remove();
    else item.replaceWith(renderRow({...row,status}));
  }
  function clearBatchFeedback() {
    bulkErrors.replaceChildren();
    bulkErrors.hidden = true;
  }
  async function approveOneAtATime(entries,current) {
    const results = [];
    for (const {row} of entries) {
      if (current !== revision) break;
      try {
        await request('adminManageParticipant',{operation:'approve',accountId:row.id,expectedStatus:'PENDING'});
        results.push({id:row.id,approved:true,status:'ACTIVE'});
      } catch (error) {
        if (current !== revision) break;
        results.push({id:row.id,approved:false,message:error.uncertain ? 'Chưa xác nhận được kết quả. Kiểm tra trạng thái trước khi duyệt lại.' : error.message});
        if (error.isTransportError) break;
      }
    }
    return results;
  }
  async function approveBatch() {
    if (saving || !selection.size) return;
    const entries = Array.from(selection,id=>pendingRows.get(id)).filter(Boolean);
    if (!entries.length) return;
    const current = ++revision;
    loading = false;
    saving = true;
    syncControls();
    clearBatchFeedback();
    feedback.textContent = 'Đang duyệt ' + entries.length + ' tài khoản…';
    let notice;
    try {
      let results;
      if (bulkSupported) {
        try {
          ({results} = await request('adminBulkApproveParticipants',{accountIds:entries.map(({row})=>row.id)}));
        } catch (error) {
          if (current !== revision || error.message !== 'Yêu cầu không hợp lệ.') throw error;
          bulkSupported = false;
        }
      }
      if (!bulkSupported) results = await approveOneAtATime(entries,current);
      if (current !== revision) return;
      const resultById = new Map(results.map(result=>[result.id,result]));
      let approved = 0;
      for (const {row,item,checkbox} of entries) {
        const result = resultById.get(row.id);
        if (result?.status) updateStatus(row,item,result.status);
        if (result?.approved) {
          approved++;
          continue;
        }
        const message = result?.message || 'Chưa gửi yêu cầu duyệt.';
        const errorItem = document.createElement('li');
        errorItem.textContent = [row.name || row.email,message].join(' · ');
        bulkErrors.append(errorItem);
        selection.delete(row.id);
        checkbox.checked = false;
      }
      bulkErrors.hidden = !bulkErrors.children.length;
      notice = 'Đã duyệt ' + approved + '/' + entries.length + ' tài khoản.';
    } catch (error) {
      if (current !== revision) return;
      notice = error.uncertain
        ? 'Chưa nhận được xác nhận duyệt. Kiểm tra trạng thái trước khi thao tác lại.'
        : error.message;
    }
    saving = false;
    void refresh(notice);
  }
  selectPage.onchange = () => {
    selection.clear();
    for (const [id,{checkbox}] of pendingRows) {
      checkbox.checked = selectPage.checked;
      if (selectPage.checked) selection.add(id);
    }
    syncControls();
  };
  approveSelected.onclick = approveBatch;
  function changePage(query,requestedPage) {
    selection.clear();
    for (const {checkbox} of pendingRows.values()) checkbox.checked = false;
    clearBatchFeedback();
    closeEditor();
    void refresh('',query,requestedPage);
  }
  filters.addEventListener('submit', event => {
    event.preventDefault();
    if (saving) return;
    const query = Object.fromEntries(new FormData(filters));
    changePage(query,1);
  });
  editor.addEventListener('submit', event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(editor));
    fields.maxAttempts = Number(fields.maxAttempts);
    void save(selected ? 'edit' : 'create', selected, fields);
  });
  create.addEventListener('click', () => openEditor(null));
  root.querySelector('[data-cancel]').addEventListener('click',closeEditor);
  previous.addEventListener('click', () => changePage(search,page-1));
  next.addEventListener('click', () => changePage(search,page+1));
  reload.onclick = () => refresh();
  window.ParticipantAdmin = {
    open(adminRequest) {
      request = adminRequest;
      if (!saving && !loading) void refresh();
    },
    clear() {
      revision++;
      loaded = false;
      search = initialSearch;
      selection.clear();
      pendingRows.clear();
      bulkSupported = true;
      clearBatchFeedback();
      page = 1;
      filters.reset();
      filters.elements.status.value = initialSearch.status;
      closeEditor();
      list.replaceChildren();
      pager.hidden = true;
      feedback.textContent = '';
      loading = false;
      saving = false;
      reload.onclick = () => refresh();
      syncControls();
    }
  };
})();
