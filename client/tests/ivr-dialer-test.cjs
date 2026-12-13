const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const express=require('../../server/node_modules/express');
const {chromium}=require('playwright');
const app=express();app.use(express.static(path.join(__dirname,'../out')));
const server=app.listen(0,'127.0.0.1');
(async()=>{
  await new Promise(resolve=>server.listening?resolve():server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome',headless:true});
  const shots=path.resolve(process.env.UI_TEST_OUTPUT||path.join(__dirname,'../../.local/ivr-dialer-ui'));
  fs.mkdirSync(shots,{recursive:true});
  try {
    const page=await browser.newPage({viewport:{width:360,height:640}});
    const errors=[],writes=[];let state={session:null,call:null},audioReady=false;
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.micCount=0;window.denyMic=false;
      Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{window.micCount++;if(window.denyMic)throw new DOMException('Permission denied','NotAllowedError');return{getTracks:()=>[{stop(){}}]};}}});
      window.Plivo=class {
        constructor(){const handlers={};this.client={on:(name,fn)=>handlers[name]=fn,removeAllListeners(){},setRingTone(){},setConnectTone(){},
          loginWithAccessToken:()=>{setTimeout(()=>handlers.onLogin(),5);return true;},answer:id=>{setTimeout(()=>handlers.onCallAnswered({callUUID:id}),5);return true;},reject(){},hangup(){},logout(){},mute(){},unmute(){}};
          window.incoming=()=>handlers.onIncomingCall('caller',{}, {callUUID:'mock-browser-leg'});
        }
      };
    });
    await page.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==base)return route.abort();
      if(!url.pathname.startsWith('/api/'))return route.continue();
      const body=request.method()==='POST'?request.postDataJSON():null;
      if(body)writes.push({path:url.pathname,body});
      let data;
      if(url.pathname==='/api/me')data={id:7,email:'staff@example.test',role:'rep',storage:'crm'};
      else if(url.pathname==='/api/crm-reports')data={calls:[],sessions:[],agents:[],totals:{calls:0,connected:0,bill_seconds:0,cost_usd:'0'},usdToInr:80};
      else if(url.pathname==='/api/calling/leads')data={leads:[]};
      else if(url.pathname.endsWith('/credentials'))data={token:'mock-only'};
      else if(url.pathname.endsWith('/audio')){state.session={id:'mock-session',owner_token:body.owner,status:'starting',ended_at:null};data={...state.session};await page.evaluate(()=>window.incoming());}
      else if(url.pathname.endsWith('/state')){if(state.session)state.session.status=audioReady?'ready':'starting';data=state;}
      else if(url.pathname.endsWith('/call')){assert.ok(audioReady);state.call={id:'mock-call',status:'ringing',answered_at:null,ended_at:null};data=state.call;}
      else if(url.pathname.endsWith('/stop')){if(state.session)state.session.ended_at='2026-12-13 08:00:00';if(state.call)state.call.ended_at='2026-12-13 08:00:00';data={ok:true};}
      else throw Error('Unmocked API '+url.pathname);
      await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
    });
    await page.goto(base);await page.waitForFunction(()=>!!window.HansCalling);
    const field=page.getByLabel('Customer mobile',{exact:true});
    const dial=page.getByRole('button',{name:'Call',exact:true});
    assert.equal(await page.evaluate(()=>window.micCount),0);
    assert.equal(await dial.isDisabled(),true);
    await field.fill('+91 98888 80001');
    assert.equal(await field.inputValue(),'9888880001','pasted country code is normalized without duplicating the prefix');
    assert.equal(await dial.isEnabled(),true);
    const fits=async locator=>{const b=await locator.boundingBox();assert.ok(b&&b.x>=0&&b.y>=0&&b.x+b.width<=page.viewportSize().width+1&&b.y+b.height<=page.viewportSize().height+1,'control must fit visible viewport: '+JSON.stringify(b));};
    await fits(field);await fits(dial);
    await page.screenshot({path:path.join(shots,'dialer-mobile.png'),fullPage:true});
    await page.setViewportSize({width:320,height:560});await fits(field);await fits(dial);
    await field.focus();await page.setViewportSize({width:360,height:260});
    await fits(field);await fits(dial);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:path.join(shots,'dialer-keyboard-size.png'),fullPage:true});
    await page.setViewportSize({width:360,height:640});
    await dial.click();
    const card=page.getByRole('region',{name:'Current call'});
    await card.waitFor();await page.getByText('Connecting audio',{exact:true}).waitFor();
    assert.equal(await field.count(),0,'idle dialer is replaced while calling');
    assert.equal(writes.filter(w=>w.path.endsWith('/call')).length,0,'audio must connect before dialing');
    audioReady=true;
    await page.getByText('Ringing',{exact:true}).waitFor();
    assert.equal(writes.filter(w=>w.path.endsWith('/call')).length,1);
    assert.equal(writes.find(w=>w.path.endsWith('/call')).body.manualPhone,'9888880001');
    assert.equal(await card.locator('[data-phone]').innerText(),'+91 98888 80001');
    await fits(card.getByRole('button',{name:'End call',exact:true}));
    await page.screenshot({path:path.join(shots,'call-ringing-mobile.png'),fullPage:true});
    state.call.answered_at=new Date(Date.now()-7000).toISOString().replace('T',' ').slice(0,23);
    await page.getByText('Connected',{exact:true}).waitFor();
    assert.match(await card.locator('[data-timer]').innerText(),/^00:\d{2}$/);
    assert.notEqual(await card.locator('[data-timer]').innerText(),'00:00');
    await card.getByRole('button',{name:'Mute',exact:true}).click();
    assert.equal(await card.getByRole('button',{name:'Unmute',exact:true}).getAttribute('aria-pressed'),'true');
    await page.screenshot({path:path.join(shots,'call-connected-mobile.png'),fullPage:true});
    await page.setViewportSize({width:753,height:260});await card.scrollIntoViewIfNeeded();
    await fits(card.getByRole('button',{name:'End call',exact:true}));
    await page.screenshot({path:path.join(shots,'call-connected-landscape.png'),fullPage:true});
    await page.setViewportSize({width:1440,height:900});await card.scrollIntoViewIfNeeded();
    await fits(card.getByRole('button',{name:'End call',exact:true}));
    assert.ok((await card.boundingBox()).width<=620,'desktop call card retains a readable width');
    await page.screenshot({path:path.join(shots,'call-connected-desktop.png'),fullPage:true});
    await page.setViewportSize({width:360,height:640});
    await card.getByRole('button',{name:'End call',exact:true}).click();
    await page.getByText('Call ended',{exact:true}).waitFor();
    await field.waitFor();
    assert.equal(await card.getByRole('button',{name:'End call',exact:true}).count(),0,'ended card must not offer a stale hangup action');
    await card.getByRole('button',{name:'Close',exact:true}).click();
    await page.evaluate(()=>window.denyMic=true);
    const callCount=writes.filter(w=>w.path.endsWith('/call')).length;
    await dial.click();
    await page.getByText('Call unsuccessful',{exact:true}).waitFor();
    await page.getByText('Microphone blocked. Allow it for CRM and try again.',{exact:true}).waitFor();
    assert.equal(writes.filter(w=>w.path.endsWith('/call')).length,callCount);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS: default mobile dialer, number entry and Call above a keyboard-sized viewport, inline connecting/ringing/connected/ended/error states, timer, mute, hangup, landscape controls and no external calls.');
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
