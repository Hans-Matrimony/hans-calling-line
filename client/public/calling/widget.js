/* Native CRM calling: microphone access belongs to the host CRM document. */
(() => {
  'use strict';
  if (window.HansCalling) return;
  const config = window.HansCallingConfig;
  if (!config) return;
  const owner = crypto.randomUUID();
  let leads=[],client=null,sessionId=null,audioUp=false,activeUUID=null,busy=false,muted=false,generation=0,audioGeneration=0,poll=null,refreshing=false;
  let sdkPromise=null, stopped=false, settingUp=false, currentLead=null;
  const notice=document.getElementById('hans-calling-notice');
  const panel=document.createElement('section');
  const surface=config.surfaceId ? document.getElementById(config.surfaceId) : null;
  panel.setAttribute('role','dialog');panel.setAttribute('aria-label','Lead calling');panel.hidden=true;
  panel.style.cssText='position:fixed;right:20px;bottom:20px;z-index:1060;background:white;color:#172033;border:1px solid #cbd5e1;border-radius:14px;box-shadow:0 10px 35px #0003;padding:22px;width:340px;max-width:calc(100vw - 40px);font:14px/1.5 system-ui';
  panel.innerHTML='<strong>Hans Calling</strong><div data-name style="margin-top:12px;font-size:18px"></div><div data-phone></div><p data-status role="status" aria-live="polite"></p><button type="button" data-mute disabled>Mute</button> <button type="button" data-stop>Cancel</button> <button type="button" data-close hidden>Close</button>';
  if(surface) {
    panel.removeAttribute('style');panel.className='hc-panel';panel.setAttribute('role','region');panel.setAttribute('aria-label','Current call');
    const icon=path=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+path+'</svg>';
    const phone=icon('<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.1 9.9a16 16 0 0 0 6 6l1.26-1.26a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>');
    const mic=icon('<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>');
    const speaker=icon('<path d="m11 5-6 4H2v6h3l6 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>');
    panel.innerHTML='<div class="hc-heading"><span>OUTGOING CALL</span><span class="hc-phase" data-phase-label role="status" aria-live="polite">Connecting audio</span></div><div class="hc-person"><span class="hc-avatar">'+phone+'</span><div><h2 data-name></h2><p data-phone></p></div></div><div class="hc-progress"><strong data-timer aria-label="Call duration">00:00</strong><p data-status role="status" aria-live="polite"></p></div><div class="hc-actions"><button type="button" data-mute disabled aria-pressed="false">'+mic+'<span data-label>Mute</span></button><button type="button" data-speaker aria-label="Speaker" aria-pressed="false" disabled hidden>'+speaker+'<span data-label>Speaker</span></button><button type="button" data-stop>'+phone+'<span data-label>Cancel</span></button><button type="button" data-close hidden>Close</button></div><p class="hc-audio-route" data-audio-route hidden aria-live="polite"></p><p class="hc-audio-error" data-audio-error role="status" hidden></p>';
    surface.appendChild(panel);
    surface.hidden=true;
  } else document.body.appendChild(panel);
  const actionLabel=(selector,label)=>{const button=panel.querySelector(selector);const text=button.querySelector('[data-label]');if(text)text.textContent=label;else button.textContent=label;};
  let nativePort=null,nativeState=null,nativeSequence=0,nativeAudioWanted=false,switchingAudio=false;
  const audioRequests=new Map();
  function paintAudioControls() {
    if(!surface)return;
    const button=panel.querySelector('[data-speaker]'),label=panel.querySelector('[data-audio-route]');
    button.hidden=!nativePort || !nativeState?.active;
    button.disabled=switchingAudio || !audioUp || !nativeState?.active || !nativeState?.canToggle;
    button.setAttribute('aria-pressed',String(Boolean(nativeState?.speaker)));
    label.hidden=!nativePort || !nativeState?.active;
    label.textContent=({earpiece:'Phone earpiece',speaker:'Speaker',headset:'Headset'})[nativeState?.route] || '';
  }
  function nativeAudio(action,extra={}) {
    if(!nativePort)return Promise.resolve(null);
    const id=++nativeSequence;
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{audioRequests.delete(id);reject(new Error('Audio controls did not respond. Please retry.'));},6000);
      audioRequests.set(id,{resolve,reject,timeout});
      try{nativePort.postMessage(JSON.stringify({id,action,...extra}));}
      catch(error){clearTimeout(timeout);audioRequests.delete(id);reject(error);}
    });
  }
  const audioError=error=>{if(surface){const label=panel.querySelector('[data-audio-error]');label.textContent=error.message;label.hidden=false;}};
  const clearAudioError=()=>{if(surface)panel.querySelector('[data-audio-error]').hidden=true;};
  const releaseNativeAudio=()=>{nativeAudioWanted=false;nativeAudio('stop').catch(()=>{});};
  function acceptAudioPort(event) {
    if(event.data!=='hans-ivr-audio' || event.ports?.length!==1 || (event.source && event.source!==window))return;
    nativePort?.close();
    for(const pending of audioRequests.values()){clearTimeout(pending.timeout);pending.reject(new Error('Audio controls reconnected.'));}
    audioRequests.clear();nativePort=event.ports[0];nativeState=null;
    nativePort.onmessage=event=>{
      let response;try{response=JSON.parse(event.data);}catch{return;}
      if(response.type==='state')nativeState=response;
      else {
        const pending=audioRequests.get(response.id);if(!pending)return;
        audioRequests.delete(response.id);clearTimeout(pending.timeout);
        if(response.ok){nativeState=response.state;pending.resolve(response.state);}
        else pending.reject(new Error(response.error || 'Could not change audio output.'));
      }
      paintAudioControls();
    };
    nativePort.start();
    nativeAudio(nativeAudioWanted?'start':'status').then(paintAudioControls).catch(audioError);
  }
  if(surface) {
    window.addEventListener('message',acceptAudioPort);
    panel.querySelector('[data-speaker]').onclick=async()=>{
      if(!nativePort || !nativeState?.active || switchingAudio)return;
      switchingAudio=true;clearAudioError();paintAudioControls();
      try{await nativeAudio('speaker',{enabled:!nativeState.speaker});}
      catch(error){audioError(error);}
      finally{switchingAudio=false;paintAudioControls();}
    };
  }
  let currentPhase=null;
  const phase=(value,active=!['ended','error','ready'].includes(value))=>{
    if(!surface || (currentPhase===value && panel.dataset.active===String(active)))return;
    currentPhase=value;panel.dataset.phase=value;panel.dataset.active=String(active);
    const names={audio:'Connecting audio',calling:'Calling',ringing:'Ringing',connected:'Connected',ending:'Ending call',ended:'Call ended',error:'Call unsuccessful',ready:'Audio ready'};
    panel.querySelector('[data-phase-label]').textContent=names[value] || value;
    window.dispatchEvent(new CustomEvent('hans:calling-state',{detail:{phase:value,active}}));
    if(value==='connected' && nativePort && nativeAudioWanted)nativeAudio('refresh').catch(audioError);
  };
  const status=(message,state)=>{const label=panel.querySelector('[data-status]');if(label.textContent!==message)label.textContent=message;if(state)phase(state);};
  let elapsedTick=null,answeredTime=null;
  const utcTime=value=>Date.parse(String(value).replace(' ','T')+'Z');
  function stopClock() {clearTimeout(elapsedTick);elapsedTick=null;answeredTime=null;}
  function paintClock(until=Date.now()) {
    if(!surface || answeredTime===null)return;
    const seconds=Math.max(0,Math.floor((until-answeredTime)/1000));
    const text=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    const label=panel.querySelector('[data-timer]');if(label.textContent!==text)label.textContent=text;
  }
  function runClock() {
    clearTimeout(elapsedTick);elapsedTick=null;
    if(!surface || answeredTime===null)return;
    paintClock();
    if(document.visibilityState!=='hidden')elapsedTick=setTimeout(runClock,1000-(Math.max(0,Date.now()-answeredTime)%1000));
  }
  function startClock(value) {
    if(!surface)return;
    const timestamp=utcTime(value);if(!Number.isFinite(timestamp)||answeredTime===timestamp)return;
    answeredTime=timestamp;runClock();
  }
  const clockVisibility=()=>{if(document.visibilityState==='hidden'){clearTimeout(elapsedTick);elapsedTick=null;}else if(answeredTime!==null)runClock();};
  if(surface)document.addEventListener('visibilitychange',clockVisibility);
  async function api(path,body,keepalive=false) {
    const response=await fetch(config.base+'/'+path,{method:body?'POST':'GET',credentials:'include',keepalive,
      headers:{Accept:'application/json',...(body?{'Content-Type':'application/json','X-CSRF-TOKEN':config.csrf || ''}:{})},
      ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(35000)});
    let data;try{data=await response.json();}catch{throw new Error('Calling service is unavailable.');}
    if(!response.ok){const error=new Error(data.error || data.message || 'Calling request failed.');error.code=data.code;throw error;}
    return data;
  }
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  // Local feedback belongs to the CRM document and is never sent as provider audio.
  let audioContext=null,toneTimer=null;
  function unlockAudio() {
    try { const Context=window.AudioContext || window.webkitAudioContext; if(Context && !audioContext)audioContext=new Context();audioContext?.resume().catch(()=>{}); } catch {}
  }
  function tone() {
    try { if(!audioContext || audioContext.state!=='running')return;
      const oscillator=audioContext.createOscillator(),gain=audioContext.createGain(),now=audioContext.currentTime;
      oscillator.frequency.value=440;gain.gain.setValueAtTime(0,now);gain.gain.linearRampToValueAtTime(.045,now+.03);
      gain.gain.setValueAtTime(.045,now+.35);gain.gain.linearRampToValueAtTime(0,now+.4);
      oscillator.connect(gain);gain.connect(audioContext.destination);oscillator.start(now);oscillator.stop(now+.42);
    } catch {}
  }
  function quiet() {clearInterval(toneTimer);toneTimer=null;window.speechSynthesis?.cancel();}
  function announce(message,ring=false) {
    quiet();tone();
    try {if(window.speechSynthesis && window.SpeechSynthesisUtterance){const words=new SpeechSynthesisUtterance(message);words.lang='en-IN';words.rate=1;window.speechSynthesis.speak(words);}} catch {}
    if(ring)toneTimer=setInterval(tone,3000);
  }

  function disconnect() {
    releaseNativeAudio();clearAudioError();
    stopClock();
    audioGeneration++;audioUp=false;activeUUID=null;muted=false;
    if(client){client.removeAllListeners();try{client.hangup();}catch{}try{client.logout();}catch{}client=null;}
    panel.querySelector('[data-mute]').disabled=true;actionLabel('[data-mute]','Mute');panel.querySelector('[data-mute]').setAttribute('aria-pressed','false');
    paintAudioControls();
  }
  function check(current) {if(current!==generation)throw new Error('Call cancelled.');}
  async function sdk() {
    if(window.Plivo)return;
    if(!sdkPromise)sdkPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src=config.sdk;script.onload=resolve;script.onerror=()=>reject(new Error('Could not load browser audio.'));document.head.appendChild(script);
    }).catch(e=>{sdkPromise=null;throw e;});
    await sdkPromise;
  }
  async function connect(current) {
    status(surface?'Allow microphone access to start your call.':'Allow microphone access to connect audio...','audio');announce('Connecting audio');
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('Audio needs HTTPS and a microphone.');
    const probe=navigator.mediaDevices.getUserMedia({audio:true}).then(stream=>{stream.getTracks().forEach(track=>track.stop());});
    let timeout;
    try {await Promise.race([probe,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Microphone permission timed out.')),30000);})]);}
    finally{clearTimeout(timeout);}
    check(current);
    if(surface){nativeAudioWanted=true;clearAudioError();await nativeAudio('start');check(current);}
    const [credentials]=await Promise.all([api('credentials',{owner}),sdk()]);check(current);
    const Constructor=window.Plivo.default || window.Plivo;
    client=new Constructor({debug:'ERROR',permOnClick:true,enableTracking:false,closeProtection:false}).client;
    const audioToken=++audioGeneration;
    client.setRingTone(false);client.setConnectTone(false);
    let logged=false,failed=null;
    client.on('onLogin',()=>{if(audioToken===audioGeneration)logged=true;});
    client.on('onLoginFailed',()=>{if(audioToken===audioGeneration)failed=new Error('Audio login failed.');});
    client.on('onMediaPermission',event=>{if(audioToken===audioGeneration && event.status==='failure')failed=new Error('Microphone permission denied.');});
    client.on('onConnectionChange',info=>{if(audioToken===audioGeneration && info.state==='disconnected'){audioUp=false;releaseNativeAudio();paintAudioControls();failed=new Error('Audio connection lost.');}});
    client.on('onIncomingCall',(_caller,_headers,info)=>{
      if(audioToken!==audioGeneration || activeUUID){client?.reject(info.callUUID);return;}
      activeUUID=info.callUUID;if(!client.answer(info.callUUID,'reject'))failed=new Error('Could not connect audio.');
    });
    client.on('onCallAnswered',info=>{if(audioToken===audioGeneration && info?.callUUID===activeUUID){audioUp=true;paintAudioControls();}});
    const ended=info=>{if(audioToken===audioGeneration && info?.callUUID===activeUUID){audioUp=false;activeUUID=null;releaseNativeAudio();paintAudioControls();}};
    client.on('onCallTerminated',(_cause,info)=>ended(info));client.on('onIncomingCallCanceled',ended);
    client.on('onCallFailed',(_cause,info)=>ended(info));
    if(!client.loginWithAccessToken(credentials.token))throw new Error('Audio login was rejected.');
    const loginDeadline=Date.now()+20000;
    while(!logged){check(current);if(failed)throw failed;if(Date.now()>loginDeadline)throw new Error('Audio login timed out.');await sleep(150);}
    check(current);status('Connecting audio...','audio');
    const audio=await api('audio',{owner});
    if(current!==generation){await api('stop',{sessionId:audio.id,owner});check(current);}
    sessionId=audio.id;
    const deadline=Date.now()+60000;
    while(Date.now()<deadline){
      check(current);if(failed)throw failed;
      const state=await api('state');check(current);
      if(state.session?.id!==sessionId || state.session?.ended_at || state.session?.stop_requested)throw new Error('Audio session ended. Try again.');
      if(audioUp && state.session.status==='ready'){if(nativePort)await nativeAudio('refresh');check(current);panel.querySelector('[data-mute]').disabled=false;paintAudioControls();return;}
      await sleep(600);
    }
    throw new Error('Audio connection timed out.');
  }
  function finishUnanswered(message) {
    stopClock();
    quiet();clearTimeout(poll);poll=null;
    settingUp=false;busy=false;status(message,'ready');announce('Call did not connect. Audio is ready for the next lead.');
    panel.querySelector('[data-stop]').disabled=false;
    actionLabel('[data-stop]','Disconnect audio');
    panel.querySelector('[data-close]').hidden=false;
    window.dispatchEvent(new CustomEvent('hans:calling-ended',{detail:{lead:currentLead,reason:'ended'}}));
    currentLead=null;
  }
  async function stop(message='Call ended.',reason='ended') {
    quiet();
    phase('ending');
    generation++;clearTimeout(poll);disconnect();
    panel.querySelector('[data-stop]').disabled=true;
    try {
      // Also recover an audio request whose HTTP response was lost.
      if(!sessionId){const state=await api('state');if(state.session?.owner_token===owner && !state.session.ended_at)sessionId=state.session.id;}
      if(sessionId)await api('stop',{sessionId,owner});
      sessionId=null;busy=settingUp;status(message,reason==='error' || reason==='skipped'?'error':'ended');announce('Call ended');
      window.dispatchEvent(new CustomEvent('hans:calling-ended',{detail:{lead:currentLead,reason}}));panel.querySelector('[data-close]').hidden=false;
    }catch(error){status(error.message+' Use End call again to retry.');phase('error',true);}
    finally{panel.querySelector('[data-stop]').disabled=false;actionLabel('[data-stop]','End call');if(surface && !busy && !sessionId)panel.querySelector('[data-stop]').hidden=true;}
  }
  async function call(lead) {
    if(busy){panel.hidden=false;status('A call or audio setup is already in progress.');return;}
    unlockAudio();currentLead=lead;busy=true;settingUp=true;stopped=false;const current=++generation;
    if(surface && document.activeElement instanceof HTMLElement)document.activeElement.blur();
    panel.hidden=false;panel.querySelector('[data-close]').hidden=true;panel.querySelector('[data-stop]').hidden=false;actionLabel('[data-stop]','Cancel');
    if(surface){stopClock();surface.hidden=false;panel.querySelector('[data-timer]').textContent='00:00';phase('audio');requestAnimationFrame(()=>surface.scrollIntoView({block:'start',behavior:'auto'}));}
    panel.querySelector('[data-name]').textContent=lead.name || 'Requested lead';panel.querySelector('[data-name]').title=lead.name || 'Requested lead';panel.querySelector('[data-phone]').textContent=lead.phone || '';
    try {
      let reuseAudio=Boolean(client && audioUp && sessionId);
      if(reuseAudio){
        const state=await api('state');check(current);
        reuseAudio=state.session?.id===sessionId && !state.session?.ended_at && !state.session?.stop_requested && state.session?.status==='ready';
        if(!reuseAudio){disconnect();sessionId=null;}
      }
      if(!reuseAudio)await connect(current);
      check(current);
      status(surface?'Connecting your call...':'Audio connected. Calling lead...','calling');announce('Audio connected. Connecting call',true);
      const row=await api('call',{owner,sessionId,...(lead.callbackId ? {callbackId:lead.callbackId,key:crypto.randomUUID()} : lead.manualPhone ? {manualPhone:lead.manualPhone,key:lead.manualDialKey || crypto.randomUUID()} : lead.autoLeadId ? {autoLeadId:lead.autoLeadId,key:lead.autoLeadId} : {requestId:lead.requestId,key:crypto.randomUUID()})});check(current);
      actionLabel('[data-stop]','End call');
      async function monitor(){
        try {
          check(current);const state=await api('state');check(current);
          if(state.call?.id===row.id){
            if(state.call.ended_at){
              if(surface && state.call.answered_at){answeredTime=utcTime(state.call.answered_at);const endedTime=utcTime(state.call.ended_at);if(Number.isFinite(answeredTime)&&Number.isFinite(endedTime))paintClock(endedTime);}
              const cause=String(state.call.hangup_cause || '').toLowerCase();
              const result=surface?(state.call.answered_at?'Call ended.':cause.includes('busy')?'The line was busy. Try again later.':cause.includes('no answer') || cause.includes('no_answer')?'No answer. You can try again later.':'The call ended before it was answered.'):'Call ended: '+(state.call.hangup_cause || state.call.status);
              if(!state.call.answered_at && config.scope==='auto')finishUnanswered(result);
              else await stop(result);
              return;
            }
            if(state.call.answered_at){quiet();startClock(state.call.answered_at);const seconds=Math.max(0,Math.floor((Date.now()-utcTime(state.call.answered_at))/1000));status(surface?'You are connected.':'Connected - '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'),'connected');}
            else status(state.call.status==='uncertain'?'Checking provider call status...':surface?'Waiting for an answer...':'Calling lead...',state.call.status==='ringing'?'ringing':'calling');
          }
          if(!audioUp || state.session?.ended_at){await stop('Audio disconnected.','error');return;}
        }catch(error){if(current!==generation)return;status(error.message+' Checking status...');}
        poll=setTimeout(monitor,1500);
      }
      settingUp=false;monitor();
    }catch(error){settingUp=false;if(current===generation)await stop(error.name==='NotAllowedError'?(surface?'Microphone blocked. Allow microphone access for IVR and try again.':'Microphone blocked. Allow it for CRM and try again.'):error.message,error.code==='AUTO_LEAD_SKIPPED'?'skipped':'error');else if(!sessionId)busy=false;}
  }
  panel.querySelector('[data-stop]').onclick=()=>stop('Call ended by you.',settingUp?'cancelled':'ended');
  const hideIdle=()=>{if(!busy){panel.hidden=true;if(surface){surface.hidden=true;window.dispatchEvent(new Event('hans:calling-closed'));}}};
  panel.querySelector('[data-close]').onclick=hideIdle;
  panel.querySelector('[data-mute]').onclick=()=>{if(!client || !audioUp)return;muted=!muted;if(muted)client.mute();else client.unmute();actionLabel('[data-mute]',muted?'Unmute':'Mute');panel.querySelector('[data-mute]').setAttribute('aria-pressed',String(muted));};
  const phone=value=>{let digits=String(value || '').replace(/\D/g,'');if(digits.length===10)digits='91'+digits;return digits.replace(/^00/,'');};
  function attach() {
    document.querySelectorAll('[data-hans-request]').forEach(button=>{
      if(!leads.some(l=>String(l.requestId)===button.dataset.hansRequest))button.remove();
    });
    document.querySelectorAll('tr .btnPickup, tr .add_next_followup').forEach(pick=>{
      const row=pick.closest('tr');if(!row || row.querySelector('[data-hans-request]'))return;
      const candidates=leads.filter(l=>String(l.leadId)===pick.id && (!pick.getAttribute('mobile') || phone(l.phone)===phone(pick.getAttribute('mobile'))));
      if(candidates.length)addButton(pick.parentElement,candidates[0]);
    });
    const types={requestedFbLeads:1,requestedWebLeads:0,requestedExhaustLeads:3,requestedHighIncomeLeads:6,requestedOldLeads:5};
    Object.entries(types).forEach(([id,type])=>document.querySelectorAll('#'+id+' tbody tr').forEach(row=>{
      if(row.querySelector('[data-hans-request]'))return;
      const lead=leads.find(l=>l.leadType===type && phone(l.phone)===phone(row.cells[0]?.textContent));
      if(lead && row.cells[0])addButton(row.cells[0],lead);
    }));
  }
  function addButton(parent,lead){
    const button=document.createElement('button');button.type='button';button.className='btn btn-sm btn-primary';button.style.marginLeft='6px';
    button.dataset.hansRequest=String(lead.requestId);button.textContent='Call';button.onclick=event=>{event.preventDefault();event.stopPropagation();call(lead);};parent.appendChild(button);
  }
  async function refresh(){
    if(refreshing || stopped)return;refreshing=true;
    try{const data=await api('leads');leads=data.leads || [];attach();if(data.enabled===false && !busy)hideIdle();if(notice)notice.textContent='';}
    catch(error){if(notice)notice.textContent=error.message;}
    finally{refreshing=false;}
  }
  let attachTimer;
  const observer=new MutationObserver(records=>{
    if(records.every(record=>panel.contains(record.target) || record.target===notice))return;
    clearTimeout(attachTimer);attachTimer=setTimeout(attach,50);
  });
  observer.observe(document.body,{childList:true,subtree:true});
  if(window.jQuery)window.jQuery(document).ajaxComplete((_event,_xhr,settings)=>{if(!String(settings.url).includes('/calling/'))refresh();});
  refresh();const refreshTimer=setInterval(refresh,15000);
  window.addEventListener('pagehide',()=>{
    if(surface)document.removeEventListener('visibilitychange',clockVisibility);
    quiet();stopped=true;generation++;clearInterval(refreshTimer);clearTimeout(poll);observer.disconnect();disconnect();
    if(surface)window.removeEventListener('message',acceptAudioPort);
    if(sessionId)api('stop',{sessionId,owner},true).catch(()=>{});
  });
  window.HansCalling={call,refresh,unlockAudio,acceptsNativeAudio:Boolean(surface),hideIdle,isBusy:()=>busy,stop:()=>stop('Calling stopped.','user')};
})();
