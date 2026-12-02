window.PortalNotifications = (() => {
  const queues = [
    {key:'participants',label:'Yêu cầu cấp tài khoản',target:'participants'},
    {key:'enrollments',label:'Yêu cầu tham gia khóa học',target:'enrollments'}
  ];
  const reviewLabels = {APPROVED:'Đã duyệt tham gia',REJECTED:'Yêu cầu không được duyệt',PENDING:'Đang chờ duyệt'};
  const pollMs = 120000;
  let identity = '', role = '', epoch = 0, lastCheck = 0, pending, openTarget, learnerLoader;
  let adminLoader, courses = [], counts = {}, seen = new Set(), checked = false, accountApproved = false;
  let panel, list, message, refreshButton, renderedEntries, trigger, resetButton, nativePopover;
  let drag, suppressClick = false, customPosition = false;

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
    trigger.hidden = !identity;
    trigger.setAttribute('aria-label',count ? 'Thông báo, ' + count + (role === 'admin' ? ' yêu cầu chờ duyệt' : ' kết quả chưa đọc') : 'Thông báo');
    const badge = trigger.querySelector('b');
    badge.hidden = !count;
    badge.textContent = count > 99 ? '99+' : String(count);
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
    resetButton.hidden = !customPosition;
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
    if (identity) restorePosition();
    if (identity && role === 'admin') void refresh();
  }
  function isOpen() {
    return Boolean(panel && (nativePopover ? panel.matches(':popover-open') : !panel.hidden));
  }
  const edge = 12;
  const positionKey = () => 'sungrow_notice_position_v1:' + (window.innerWidth <= 720 ? 'mobile' : 'desktop');
  const clamp = (value,min,max) => Math.max(min,Math.min(value,max));
  function bounds() {
    return {
      right:Math.max(edge,document.documentElement.clientWidth-(trigger.offsetWidth||48)-edge),
      bottom:Math.max(edge,window.innerHeight-(trigger.offsetHeight||48)-edge)
    };
  }
  function moveTrigger(x,y) {
    const {right,bottom} = bounds();
    trigger.style.left = clamp(x,edge,right) + 'px';
    trigger.style.top = clamp(y,edge,bottom) + 'px';
    trigger.style.right = 'auto';
    trigger.style.bottom = 'auto';
    customPosition = true;
  }
  function savePosition() {
    const {right,bottom} = bounds();
    const rect = trigger.getBoundingClientRect();
    const position = {x:(rect.left-edge)/Math.max(1,right-edge),y:(rect.top-edge)/Math.max(1,bottom-edge)};
    try { localStorage.setItem(positionKey(),JSON.stringify(position)); } catch { /* Storage can be disabled. */ }
  }
  function restorePosition() {
    for (const property of ['left','top','right','bottom']) trigger.style.removeProperty(property);
    customPosition = false;
    let position;
    try { position = JSON.parse(localStorage.getItem(positionKey())||'null'); } catch { return; }
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y)) return;
    const {right,bottom} = bounds();
    moveTrigger(edge+position.x*(right-edge),edge+position.y*(bottom-edge));
  }
  function positionPanel() {
    if (!trigger?.getClientRects().length) {
      if (isOpen()) closePanel();
      return;
    }
    const anchor = trigger.getBoundingClientRect();
    const width = Math.min(312,document.documentElement.clientWidth-edge*2);
    const gap = 8;
    const below = window.innerHeight-anchor.bottom-gap-edge;
    const above = anchor.top-gap-edge;
    const opensAbove = below < 320 && above > below;
    panel.style.width = width + 'px';
    panel.style.left = clamp(anchor.right-width,edge,document.documentElement.clientWidth-edge-width) + 'px';
    panel.style.top = opensAbove ? 'auto' : anchor.bottom+gap+'px';
    panel.style.bottom = opensAbove ? window.innerHeight-anchor.top+gap+'px' : 'auto';
    panel.style.maxHeight = Math.max(0,Math.min(320,opensAbove?above:below)) + 'px';
  }
  function syncPopover() {
    const open = isOpen();
    trigger.setAttribute('aria-expanded',String(open));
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
    if (restoreFocus) trigger.focus({preventScroll:true});
  }
  function finishDrag(event) {
    if (event.pointerId !== drag?.id) return;
    const moved = drag.moved;
    drag = null;
    trigger.removeAttribute('data-dragging');
    if (moved) savePosition();
  }
  function createTrigger() {
    const button = document.createElement('button');
    button.className = 'portal-notice-trigger';
    button.type = 'button';
    button.hidden = true;
    button.setAttribute('aria-controls','portalNotifications');
    button.setAttribute('aria-expanded','false');
    button.setAttribute('aria-label','Thông báo');
    button.setAttribute('aria-keyshortcuts','Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown');
    button.setAttribute('aria-description','Giữ Shift và dùng phím mũi tên để di chuyển chuông.');
    button.title = 'Thông báo · Kéo hoặc dùng Shift + phím mũi tên để di chuyển';
    if (nativePopover) button.setAttribute('popovertarget','portalNotifications');
    button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-2 7-2 9h16c0-2-2-2-2-9m-8 12a2 2 0 0 0 4 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg><b hidden aria-hidden="true"></b>';
    button.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0 || drag) return;
      suppressClick = false;
      const rect = button.getBoundingClientRect();
      drag = {id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,moved:false};
      button.setPointerCapture(event.pointerId);
    };
    button.onpointermove = event => {
      if (event.pointerId !== drag?.id) return;
      const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
      if (!drag.moved) {
        if (Math.hypot(dx,dy)<6) return;
        drag.moved = true;
        suppressClick = true;
        button.setAttribute('data-dragging','');
        closePanel();
      }
      moveTrigger(drag.left+dx,drag.top+dy);
    };
    button.onpointerup = button.onpointercancel = button.onlostpointercapture = finishDrag;
    button.onkeydown = event => {
      const direction = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
      if (!event.shiftKey || !direction) return;
      event.preventDefault();
      closePanel();
      const rect = button.getBoundingClientRect();
      moveTrigger(rect.left+direction[0]*16,rect.top+direction[1]*16);
      savePosition();
    };
    button.onclick = event => {
      if (suppressClick && (event.detail !== 0 || event.pointerType)) {
        event.preventDefault();
        suppressClick = false;
        return;
      }
      positionPanel();
      if (nativePopover) return;
      if (isOpen()) closePanel();
      else {
        panel.hidden = false;
        syncPopover();
        panel.querySelector('h2').focus({preventScroll:true});
      }
    };
    return button;
  }
  function mount(navigate) {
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
        if (isOpen() && !panel.contains(event.target) && !trigger.contains(event.target)) closePanel();
      });
      document.addEventListener('keydown',event=>{
        if (isOpen() && event.key==='Escape') closePanel(true);
      });
    }
    panel.innerHTML = '<header><h2 id="portalNoticeTitle" tabindex="-1">Thông báo</h2><button type="button" class="portal-notice-refresh">Tải lại</button></header><p role="status"></p><ul></ul><button type="button" class="portal-notice-reset" hidden>Về góc mặc định</button>';
    list = panel.querySelector('ul');
    message = panel.querySelector('[role=status]');
    refreshButton = panel.querySelector('header button');
    refreshButton.onclick = () => refresh(true);
    resetButton = panel.querySelector('.portal-notice-reset');
    resetButton.onclick = () => {
      try { localStorage.removeItem(positionKey()); } catch { /* Storage can be disabled. */ }
      restorePosition();
      closePanel(true);
    };
    trigger = createTrigger();
    document.body.append(trigger,panel);
    window.addEventListener('resize',()=>{
      if (!drag && trigger.getClientRects().length) restorePosition();
      if (isOpen()) positionPanel();
    });
    setInterval(()=>refresh(),pollMs);
    document.addEventListener('visibilitychange',()=>refresh());
    window.addEventListener('focus',()=>refresh());
  }
  return {mount,setAccount,observeHome,observeQueue,recordRegistration,
    configureLearner:load=>{learnerLoader=load;},
    configureAdmin:load=>{adminLoader=load;}
  };
})();
