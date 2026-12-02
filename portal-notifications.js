window.PortalNotifications = (() => {
  const queues = [
    {key:'participants',label:'Yêu cầu cấp tài khoản',target:'participants'},
    {key:'enrollments',label:'Yêu cầu tham gia khóa học',target:'enrollments'}
  ];
  const reviewLabels = {APPROVED:'Đã duyệt tham gia',REJECTED:'Yêu cầu không được duyệt',PENDING:'Đang chờ duyệt'};
  const pollMs = 120000;
  let identity = '', role = '', epoch = 0, lastCheck = 0, pending, openTarget, learnerLoader;
  let adminLoader, courses = [], counts = {}, seen = new Set(), checked = false, accountApproved = false;
  let panel, list, message, refreshButton, renderedEntries, invoker, nativePopover;
  const triggers = [];

  const readKey = () => 'sungrow_review_notices_v1:' + identity;
  const registrationKey = email => 'sungrow_account_requested_v1:' + email.toLowerCase();
  const accountApprovalKey = 'account-approved';
  function recordRegistration(email) {
    try { localStorage.setItem(registrationKey(email),'1'); } catch { /* Storage can be disabled. */ }
  }
  function readSeen() {
    try { return new Set(JSON.parse(localStorage.getItem(readKey()) || '[]')); } catch { return new Set(); }
  }
  function saveSeen() {
    try { localStorage.setItem(readKey(),JSON.stringify([...seen])); } catch { /* Storage can be disabled. */ }
  }
  const courseKey = course => course.id + ':' + course.enrollmentStatus;
  const reviewed = course => course.enrollmentStatus !== 'PENDING';
  const countNotices = () => role === 'admin'
    ? queues.reduce((total,queue)=>total+(counts[queue.key]||0),0)
    : courses.filter(course=>reviewed(course)&&!seen.has(courseKey(course))).length
      + Number(accountApproved&&!seen.has(accountApprovalKey));

  function render() {
    if (!panel) return;
    const count = countNotices();
    for (const trigger of triggers) {
      trigger.hidden = !identity;
      trigger.setAttribute('aria-label',count ? 'Thông báo, ' + count + (role === 'admin' ? ' yêu cầu chờ duyệt' : ' kết quả chưa đọc') : 'Thông báo');
      const badge = trigger.querySelector('b');
      badge.hidden = !count;
      badge.textContent = count > 99 ? '99+' : String(count);
    }
    if (!isOpen()) return;
    const entries = role === 'admin'
      ? queues.filter(queue=>counts[queue.key]>0).map(queue=>({
          title:queue.label,status:counts[queue.key]+' yêu cầu chờ duyệt',target:queue.target
        }))
      : courses.map(course=>({title:course.title,status:reviewLabels[course.enrollmentStatus],target:'courses'}));
    if (role === 'learner' && accountApproved) {
      entries.unshift({title:'Tài khoản đã được duyệt',status:'Tài khoản học viên đang hoạt động',target:'profile'});
    }
    const signature = JSON.stringify(entries);
    if (renderedEntries !== signature) {
      const focused = list.contains(document.activeElement);
      renderedEntries = signature;
      list.replaceChildren(...entries.map(entry=>{
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        const title = document.createElement('strong');
        title.textContent = entry.title;
        const status = document.createElement('span');
        status.textContent = entry.status;
        button.append(title,status);
        button.onclick = () => { closePanel(); openTarget(entry.target); };
        item.append(button);
        return item;
      }));
      if (focused) panel.querySelector('h2').focus({preventScroll:true});
    }
    refreshButton.disabled = Boolean(pending);
  }
  function setMessage(text = '') {
    message.textContent = text || (checked && !list.children.length ? 'Bạn chưa có thông báo.' : '');
  }
  function markSeen() {
    if (role !== 'learner' || !isOpen()) return;
    courses.filter(reviewed).forEach(course=>seen.add(courseKey(course)));
    if (accountApproved) seen.add(accountApprovalKey);
    saveSeen();
  }
  function observeHome(home) {
    if (!identity || role !== 'learner' || !Array.isArray(home?.courses)) return;
    const owner = String(home.profile?.email || identity).toLowerCase();
    if (owner !== identity) return;
    courses = home.courses.filter(course=>reviewLabels[course.enrollmentStatus]).sort((a,b)=>Number(reviewed(b))-Number(reviewed(a)));
    const current = new Set(courses.filter(reviewed).map(courseKey));
    if (accountApproved) current.add(accountApprovalKey);
    lastCheck = Date.now();
    seen = new Set([...seen].filter(key=>current.has(key)));
    markSeen();
    saveSeen();
    checked = true;
    render();
    if (isOpen()) setMessage();
  }
  function observeQueue(key, count) {
    if (role !== 'admin' || !Number.isInteger(count) || count < 0) return;
    counts[key] = count;
    checked = true;
    render();
    if (isOpen() && !pending) setMessage();
  }
  async function refresh(force = false) {
    if (!identity || pending || document.hidden || !document.querySelector('#examView')?.hidden) return;
    if (!force && Date.now() - lastCheck < pollMs) return;
    if (!force && role === 'learner' && checked && !courses.some(course=>course.enrollmentStatus==='PENDING')) return;
    const current = epoch;
    const load = role === 'admin' ? adminLoader : learnerLoader;
    if (!load) return;
    lastCheck = Date.now();
    const job = Promise.resolve().then(load);
    pending = job;
    render();
    if (isOpen()) setMessage('Đang cập nhật…');
    let errorMessage = '';
    try {
      await job;
    } catch {
      errorMessage = 'Chưa cập nhật được thông báo. Bấm Tải lại để thử lại.';
    } finally {
      if (current === epoch && pending === job) {
        pending = null;
        render();
        if (isOpen()) setMessage(errorMessage);
      }
    }
  }
  function setAccount(account, nextRole = 'learner') {
    const email = String(account?.email || '').trim().toLowerCase();
    if (email === identity && nextRole === role) return;
    epoch++;
    identity = email;
    role = nextRole;
    courses = [];
    counts = {};
    seen = identity ? readSeen() : new Set();
    accountApproved = false;
    if (identity && role === 'learner') {
      try { accountApproved = localStorage.getItem(registrationKey(identity)) === '1'; } catch { /* Storage can be disabled. */ }
    }
    checked = false;
    pending = null;
    lastCheck = 0;
    if (isOpen()) closePanel();
    render();
    if (identity && role === 'admin') void refresh();
  }
  function isOpen() {
    return Boolean(panel && (nativePopover ? panel.matches(':popover-open') : !panel.hidden));
  }
  function positionPanel() {
    if (!invoker?.getClientRects().length) {
      if (isOpen()) closePanel();
      return;
    }
    const anchor = invoker.getBoundingClientRect();
    const edge = 12;
    const width = Math.min(360,document.documentElement.clientWidth - edge * 2);
    const top = anchor.bottom + 8;
    panel.style.width = width + 'px';
    panel.style.left = Math.max(edge,Math.min(anchor.right,document.documentElement.clientWidth-edge)-width) + 'px';
    panel.style.top = top + 'px';
    panel.style.maxHeight = Math.max(0,Math.min(420,window.innerHeight-top-edge)) + 'px';
  }
  function syncPopover() {
    const open = isOpen();
    for (const button of triggers) button.setAttribute('aria-expanded',String(open && button===invoker));
    if (!open) return;
    markSeen();
    render();
    setMessage();
    void refresh(!checked || Date.now()-lastCheck>=pollMs);
  }
  function closePanel(restoreFocus = false) {
    if (!isOpen()) return;
    if (nativePopover) panel.hidePopover();
    else {
      panel.hidden = true;
      syncPopover();
    }
    if (restoreFocus) invoker?.focus({preventScroll:true});
  }
  function triggerButton() {
    const button = document.createElement('button');
    button.className = 'portal-notice-trigger';
    button.type = 'button';
    button.hidden = true;
    button.setAttribute('aria-controls','portalNotifications');
    button.setAttribute('aria-expanded','false');
    button.setAttribute('aria-label','Thông báo');
    button.title = 'Thông báo';
    if (nativePopover) button.setAttribute('popovertarget','portalNotifications');
    button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-2 7-2 9h16c0-2-2-2-2-9m-8 12a2 2 0 0 0 4 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg><b hidden aria-hidden="true"></b>';
    button.onclick = () => {
      invoker = button;
      positionPanel();
      if (nativePopover) return;
      if (isOpen()) closePanel();
      else {
        panel.hidden = false;
        syncPopover();
        panel.querySelector('h2').focus({preventScroll:true});
      }
    };
    triggers.push(button);
    return button;
  }
  function mount(desktopHeader, mobileMenu, navigate) {
    openTarget = navigate;
    panel = document.createElement('section');
    panel.id = 'portalNotifications';
    panel.className = 'portal-notices';
    panel.setAttribute('aria-labelledby','portalNoticeTitle');
    nativePopover = typeof panel.showPopover === 'function';
    if (nativePopover) {
      panel.setAttribute('popover','auto');
      panel.addEventListener('toggle',syncPopover);
    } else {
      panel.hidden = true;
      document.addEventListener('pointerdown',event=>{
        if (isOpen() && !panel.contains(event.target) && !triggers.some(button=>button.contains(event.target))) closePanel();
      });
      document.addEventListener('keydown',event=>{
        if (isOpen() && event.key==='Escape') closePanel(true);
      });
    }
    panel.innerHTML = '<header><h2 id="portalNoticeTitle" tabindex="-1">Thông báo</h2><button type="button" class="portal-notice-refresh">Tải lại</button></header><p role="status"></p><ul></ul>';
    list = panel.querySelector('ul');
    message = panel.querySelector('[role=status]');
    refreshButton = panel.querySelector('header button');
    refreshButton.onclick = () => refresh(true);
    document.body.append(panel);
    desktopHeader.append(triggerButton());
    mobileMenu.before(triggerButton());
    window.addEventListener('resize',()=>{ if (isOpen()) positionPanel(); });
    setInterval(()=>refresh(),pollMs);
    document.addEventListener('visibilitychange',()=>refresh());
    window.addEventListener('focus',()=>refresh());
  }
  return {mount,setAccount,observeHome,observeQueue,recordRegistration,
    configureLearner:load=>{learnerLoader=load;},
    configureAdmin:load=>{adminLoader=load;}
  };
})();
