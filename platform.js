/* Shared POST transport. Sessions and answers stay in the request body. */
window.Portal = (() => {
  const sessionKey='sungrow_learner_session_v2';
  let token=sessionStorage.getItem(sessionKey)||localStorage.getItem(sessionKey)||'';
  let revision=0;
  const logoutKey='sungrow_learner_logout_v1';
  const contentLoads = new WeakMap();
  function contentLoading(scope){
    contentLoads.set(scope,(contentLoads.get(scope)||0)+1);
    scope.setAttribute('data-portal-loading','');
    scope.setAttribute('aria-busy','true');
    let released=false;
    return ()=>{
      if(released)return;
      released=true;
      const count=contentLoads.get(scope)-1;
      if(count){contentLoads.set(scope,count);return;}
      contentLoads.delete(scope);
      scope.removeAttribute('data-portal-loading');
      scope.removeAttribute('aria-busy');
    };
  }
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function session(value,remember=false){if(value!==undefined){revision++;token=value||'';localStorage.removeItem(sessionKey);if(token){sessionStorage.setItem(sessionKey,token);if(remember)localStorage.setItem(sessionKey,token);}else{sessionStorage.removeItem(sessionKey);localStorage.setItem(logoutKey,crypto.randomUUID());}}return token;}
  function showView(id){for(const name of ['bootView','loginView','courseView','examView','resultView','dashboardView']){const el=document.getElementById(name);if(el)el.hidden=name!==id;}}
  function loading(message='Đang kiểm tra phiên đăng nhập…'){
    showView('bootView');const label=document.getElementById('bootMessage'),retry=document.getElementById('bootRetry'),login=document.getElementById('bootLogin');
    if(login){login.hidden=true;login.onclick=null;}
    document.getElementById('bootView')?.setAttribute('aria-busy','true');
    if(label)label.textContent=message;if(retry)retry.hidden=true;
  }
  function recovery(message,retryAction,loginAction){
    loading(message);
    document.getElementById('bootView')?.setAttribute('aria-busy','false');
    const retry=document.getElementById('bootRetry');
    if(retry){retry.hidden=false;retry.onclick=retryAction;}
    const login=document.getElementById('bootLogin');
    if(login){login.hidden=!loginAction;login.onclick=loginAction||null;}
  }
  function isAuthError(error){return !error?.isTransportError && (/^(AUTH_EXPIRED|AUTH_REVOKED)$/.test(error?.code||'')||/Phiên (đăng nhập|quản trị) (đã hết hạn|không hợp lệ)|Tài khoản (đã bị khóa|bị khóa hoặc phiên)|Quyền quản trị đã bị thu hồi|^Vui lòng đăng nhập lại[.!]?$/.test(error?.message||''));}
  const iframeUntil = new Map();
  const staleRequest = () => Object.assign(new Error('Phiên đã thay đổi trong lúc chờ phản hồi.'),{code:'STALE_AUTH'});

  function unavailable(action) {
    const message = action === 'startAttempt'
      ? 'Chưa nhận được xác nhận tạo đề. Yêu cầu có thể vẫn đang xử lý; bấm Kiểm tra lại yêu cầu để nhận đúng lượt cũ.'
      : ['adminBeginLessonUpload','adminUploadLessonChunk'].includes(action)
        ? 'Chưa nhận được xác nhận tải tài liệu từ Drive.'
        : ['submitAttempt','saveAttemptProgress'].includes(action)
          ? 'Máy chủ chưa xác nhận. Bài làm vẫn được giữ trên thiết bị.'
          : 'Chưa nhận được phản hồi từ máy chủ. Vui lòng thử lại.';
    return Object.assign(new Error(message),{isTransportError:true,uncertain:true});
  }
  function accept(data, requestRevision) {
    if (requestRevision !== revision) throw staleRequest();
    if (!data.ok) {
      throw Object.assign(new Error(data.message||'Yêu cầu chưa hoàn tất.'),{
        isTransportError:!!data.retryable,code:data.code,receiptTicket:data.receiptTicket
      });
    }
    if (data.sessionToken) session(data.sessionToken,data.remember===true);
    document.dispatchEvent(new CustomEvent('portal:connection',{detail:'online'}));
    return data;
  }
  async function postJson(endpoint, action, payload, timeoutMs) {
    const nativeTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
    const controller = nativeTimeout ? null : new AbortController();
    const signal = controller ? controller.signal : AbortSignal.timeout(timeoutMs);
    const timer = controller && setTimeout(() => controller.abort(), timeoutMs);
    try {
      // text/plain keeps the cross-origin POST simple. Apps Script parses its JSON body
      // and serves the response from a one-time Google Content Service URL.
      const response = await fetch(endpoint,{
        method:'POST',
        headers:{'Content-Type':'text/plain;charset=UTF-8'},
        body:JSON.stringify({...payload,action,clientOrigin:location.origin}),
        credentials:'omit',
        redirect:'follow',
        signal
      });
      if (!response.ok) throw unavailable(action);
      const data = await response.json();
      if (typeof data?.ok !== 'boolean') throw unavailable(action);
      return data;
    } catch {
      throw unavailable(action);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  function postIframe(endpoint, action, payload, timeoutMs) {
    return new Promise((resolve,reject)=>{
      const requestId=crypto.randomUUID(),frame=document.createElement('iframe'),form=document.createElement('form');
      frame.name='portal_'+requestId;frame.hidden=true;frame.title='Kết nối bảo mật';
      form.method='POST';form.action=endpoint;form.target=frame.name;form.hidden=true;
      const body={...payload,clientOrigin:location.origin};
      for(const [name,value] of Object.entries({action,payload:JSON.stringify(body),transport:'iframe',requestId})){
        const input=document.createElement('input');input.type='hidden';input.name=name;input.value=value;form.append(input);
      }
      const timer=setTimeout(()=>{cleanup();reject(unavailable(action));},timeoutMs);
      function cleanup(){
        if (timer) clearTimeout(timer);
        window.removeEventListener('message',receive);
        form.remove();
        frame.remove();
      }
      function receive(event){
        let origin;try{origin=new URL(event.origin);}catch{return;}
        if(origin.protocol!=='https:' || !(origin.hostname==='script.google.com'||/^([a-z0-9-]+[.-])?script\.googleusercontent\.com$/.test(origin.hostname)))return;
        const message=event.data;
        if(message?.source!=='MGRL_APPS_SCRIPT'||message.requestId!==requestId||typeof message.data?.ok!=='boolean')return;
        cleanup();
        resolve(message.data);
      }
      window.addEventListener('message',receive);
      document.body.append(frame,form);
      try { form.submit(); } catch { cleanup();reject(unavailable(action)); }
    });
  }
  const isLogin=(action,payload)=>action==='loginParticipant'||action==='loginAdmin'&&payload.portalLogin===true;
  const shortRequests = new Set([
    'getPublicConfig','getAdminDashboard','adminOpenLearner','adminParticipantAccounts','adminLearningEnrollments',
    'adminLearningCatalog','adminExamEditor','listCourseWindows'
  ]);
  function retryableRequest(action,payload){
    return shortRequests.has(action)||isLogin(action,payload)||action==='startAttempt'&&!!payload.startRequestId||
      ['resumeAttempt','listCourses','learningHome','getLearningPlayback','completeLearningLesson','getLatestResult','getAttemptResult','submitAttempt','saveAttemptProgress'].includes(action);
  }
  async function request(endpoint,action,payload={},onReceipt){
    const stable=JSON.parse(JSON.stringify({...payload,sessionToken:payload.sessionToken||token}));
    const requestRevision=revision;
    const login=isLogin(action,stable);
    if(login)stable.loginRequestId=crypto.randomUUID();
    const canRetry=retryableRequest(action,stable);
    const shortRequest=shortRequests.has(action);
    const participantList=action==='adminParticipantAccounts';
    // These handlers acquire the global lock before changing any data.
    const retryIfLockBusy=['adminManageParticipant','adminBulkApproveParticipants','requestLearningEnrollment'].includes(action);
    const tries=shortRequest||retryIfLockBusy?2:canRetry?7:1;
    const deadline=canRetry?Date.now()+(participantList?26000:shortRequest?50000:105000):Infinity;
    const timeout=action==='adminUploadLessonChunk'&&stable.data?90000:
      ['adminBeginLessonUpload','adminUploadLessonChunk'].includes(action)?60000:participantList?12000:shortRequest?24000:35000;
    let useIframe = (iframeUntil.get(endpoint)||0) > Date.now();
    const startedWithIframe = useIframe;
    let switched = false;
    if(login||action==='startAttempt'||action==='learningHome'){
      await pause(Math.random()*(login?2600:action==='startAttempt'?2200:900));
    }
    for(let attempt=0;attempt<tries;attempt++){
      if(requestRevision!==revision)throw staleRequest();
      try {
        const send=useIframe?postIframe:postJson;
        const data=await send(endpoint,action,stable,Math.min(timeout,Math.max(1,deadline-Date.now())));
        if(requestRevision!==revision)throw staleRequest();
        if(useIframe && !startedWithIframe) iframeUntil.set(endpoint,Date.now()+300000);
        else if(!useIframe) iframeUntil.delete(endpoint);
        return accept(data,requestRevision);
      } catch(error) {
        if(requestRevision!==revision)throw staleRequest();
        if(!error.isTransportError)throw error;
        if(error.receiptTicket){
          stable.receiptTicket=error.receiptTicket;
          onReceipt?.(error.receiptTicket);
        }
        if(stable.receiptTicket)error.receiptTicket=stable.receiptTicket;
        const switchTransport=error.uncertain&&canRetry&&!switched;
        const backoff=switchTransport?200:450+Math.random()*Math.min(12000,1600*2**attempt);
        const canRepeat=canRetry||retryIfLockBusy&&error.code==='SERVER_BUSY'&&!error.uncertain;
        if(attempt===tries-1||!canRepeat||Date.now()+backoff+1000>=deadline){
          document.dispatchEvent(new CustomEvent('portal:connection',{detail:error.code==='SERVER_BUSY'?'busy':'unavailable'}));
          throw error;
        }
        if(switchTransport){
          useIframe=!useIframe;
          switched=true;
        }
        document.dispatchEvent(new CustomEvent('portal:connection',{detail:'retry'}));
        await pause(backoff);
      }
    }
  }
  document.addEventListener('portal:connection',event=>{const el=document.getElementById('connectionStatus');if(el){el.textContent={online:'Đã kết nối',retry:'Đang kết nối lại…',busy:'Máy chủ đang bận',unavailable:'Chưa kết nối được máy chủ'}[event.detail];el.dataset.status=event.detail==='online'?'online':'retry';}});
  window.addEventListener('offline',()=>{const el=document.getElementById('connectionStatus');if(el){el.textContent='Mất mạng · Bài làm lưu trên máy';el.dataset.status='retry';}});
  window.addEventListener('storage',event=>{
    if(event.key===logoutKey||event.key===sessionKey&&event.newValue&&token&&event.newValue!==token){
      revision++;token='';sessionStorage.removeItem(sessionKey);
      document.dispatchEvent(new CustomEvent('portal:logout',{detail:{message:'Phiên đã đăng xuất hoặc thay đổi ở tab khác. Vui lòng đăng nhập lại.'}}));
    }
  });
  return {request,session,showView,loading,contentLoading,recovery,isAuthError};
})();
