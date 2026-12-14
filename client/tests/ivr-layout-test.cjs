const fs=require('node:fs'),path=require('node:path');
const express=require('../../server/node_modules/express');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const app=express();app.use(express.static(root+'/client/out'));const server=app.listen(0,'127.0.0.1');
const sizes=[[280,568],[320,480],[360,640],[393,852],[412,915],[568,260],[753,253],[960,600],[980,600],[1000,600],[1001,600],[1024,600],[1440,900]];
(async()=>{await new Promise(resolve=>server.listening?resolve():server.once('listening',resolve));const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true});const failures=[],checks=[],shots=process.env.UI_TEST_OUTPUT||root+'/.local/ivr-layout';fs.mkdirSync(shots,{recursive:true});
 try{
  for(const role of ['admin','rep'])for(const state of ['normal','long','empty','error','dates']){
   const page=await browser.newPage({viewport:{width:393,height:852}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
   const long=state==='long',name=long?'Customer'+('VeryLongName'.repeat(16)):'Test customer',agent=long?'Executive'+('LongName'.repeat(22)):'Test executive';
   const call={id:'test-call',queue:'manual',lead_name:name,phone:'+919888880001',tse_name:agent,status:'ended',created_at:'2026-12-14 07:00:00',answered_at:'2026-12-14 07:00:01',ended_at:'2026-12-14 07:01:01',bill_seconds:60,cost_usd:long?'1234567890.12':'0.01',recording_id:'test-recording',hangup_cause:long?'PROVIDER_'+('LONG_REASON_'.repeat(20)):'NORMAL_CLEARING'};
   await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!==base)return route.abort();if(!url.pathname.startsWith('/api/'))return route.continue();
    if(req.method()!=='GET')throw Error('Unexpected write in layout audit');let data;
    if(url.pathname==='/api/me')data={id:7,email:long?'executive'+('long'.repeat(45))+'@example.test':'test@example.test',role,storage:'crm'};
    else if(url.pathname==='/api/calling/leads')data={leads:[]};
    else if(url.pathname==='/api/crm-reports'){
     if(state==='error')return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'ConnectionError'+('LongUnbrokenServiceMessage'.repeat(20))})});
     data={calls:state==='empty'?[]:state==='dates'?[call,{...call,id:'iso-call',created_at:'2026-12-14T07:00:00.000Z'},{...call,id:'invalid-date-call',created_at:'0000-00-00 00:00:00'}]:[call],sessions:state==='empty'?[]:[{id:'s1',tse_name:agent,status:'ended',created_at:state==='dates'?'2026-12-14T07:00:00Z':call.created_at,ended_at:call.ended_at,cost_usd:call.cost_usd}],agents:[{id:7,name:agent,email:'agent@example.test'}],totals:{calls:long?1234567890:1,connected:long?1234567890:1,bill_seconds:long?123456789012:60,cost_usd:call.cost_usd},usdToInr:80};
    }else if(url.pathname==='/api/ivr/inbound')data={agents:[{id:7,name:agent}],whatsappEnabled:false,calls:state==='empty'?[]:[{call_uuid:'inbound-test',from_number:'+919888880001',to_number:'+918000000000',crm_user_id:7,tse_name:agent,status:'ended',created_at:call.created_at,answered_at:null,ended_at:call.ended_at,bill_seconds:0,callback_status:'open',whatsapp_status:'failed',error_code:long?'ERROR_'+('LongErrorCode'.repeat(24)):null,opted_in:0}]};
    else if(url.pathname==='/api/crm-recordings/test-call')return route.fulfill({contentType:'audio/wav',body:fs.readFileSync(root+'/server/public/beep.wav')});
    else return route.abort();await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   });
   await page.goto(base);await page.getByRole('navigation',{name:'Calling workspace'}).waitFor();
   const views=role==='admin'?['Overview','Call history','Audio sessions','Incoming & callbacks']:['Dialer','Call history','Overview','Audio sessions','Incoming & callbacks'];
   for(const [width,height] of sizes){
    for(const view of views){
     await page.setViewportSize({width,height:Math.max(height,480)});
     const nav=page.getByRole('navigation',{name:'Calling workspace'}).getByRole('button',{name:view,exact:true});
     if(!await nav.isVisible()){failures.push({role,state,width,height,view,issue:'navigation hidden'});continue;}
     await nav.click();await page.setViewportSize({width,height});await page.waitForTimeout(30);
     const compact=role==='rep'&&view==='Dialer'&&height<=440&&width<=1000;
     if(!compact&&(!await nav.isVisible()||!await page.getByRole('button',{name:'Refresh dashboard',exact:true}).isVisible()||!await page.getByRole('button',{name:'Log out',exact:true}).isVisible()))failures.push({role,state,width,height,view,issue:'essential navigation or account controls hidden'});
     if(view==='Call history'&&role==='rep'&&state!=='empty'&&state!=='error'){
      const details=page.getByRole('button',{name:'Call details for +919888880001',exact:true}).first();if(await details.count()&&await details.getAttribute('aria-expanded')==='false')await details.click();
     }
     const result=await page.evaluate(()=>{
      const width=innerWidth;const bounds=[...document.querySelectorAll('.ad-main,.crm-screen,.crm-error,.crm-filters,.crm-report-panel,.ph-history,.ph-detail,.ph-pagination')].flatMap(el=>{const r=el.getBoundingClientRect();if(!r.width||!r.height)return[];return r.left<-.5||r.right>width+.5?[{element:el.className,left:r.left,right:r.right}]:[];});
      return{pageOverflow:document.documentElement.scrollWidth>width+1,scrollWidth:document.documentElement.scrollWidth,containers:bounds};
     });
     const resultRecord={role,state,width,height,view,...result};checks.push(resultRecord);
     if(state==='dates'&&/Invalid Date|NaN/.test(await page.locator('body').innerText()))failures.push({role,state,width,height,view,issue:'invalid date output'});
     if(state==='empty'){
      for(const empty of await page.locator('.crm-empty').all()){
       const box=await empty.boundingBox();if(box&&(box.x<0||box.x+box.width>width+1))failures.push({role,state,width,height,view,issue:'empty state outside visible panel'});
      }
     }
     if(state==='long'&&view==='Incoming & callbacks'){
      const diagnostic=page.locator('.crm-diagnostic');await diagnostic.locator('summary').click();
      const bad=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);if(bad)failures.push({role,state,width,height,view,issue:'expanded error details overflow'});
      await diagnostic.locator('summary').click();
     }
     if(result.pageOverflow||result.containers.length){failures.push(resultRecord);if(failures.length<25)await page.screenshot({path:path.join(shots,[role,state,width,height,view.replace(/\W/g,'_')].join('-')+'.png'),fullPage:true});}
     if(view==='Call history'&&role==='admin'&&state!=='empty'&&state!=='error'){
      const recording=page.getByRole('link',{name:'Play recording for '+name,exact:true}).first();
      await recording.scrollIntoViewIfNeeded();
      const box=await recording.boundingBox();if(!box||box.x<0||box.x+box.width>width+1||await page.evaluate(()=>scrollX)!==0)failures.push({role,state,width,height,view,issue:'table recording action cannot be reached within its own scroll panel'});
     }
    }
   }
   if(errors.length)failures.push({role,state,errors});await page.close();
  }
  const login=await browser.newPage();
  await login.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!==base)return route.abort();if(!url.pathname.startsWith('/api/'))return route.continue();await route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'SignInFailed'+('LongUnbrokenError'.repeat(24))})});});
  await login.goto(base);await login.getByRole('textbox',{name:'Email',exact:true}).fill('test@example.invalid');await login.getByLabel('Password',{exact:true}).fill('local-test-only');await login.getByRole('button',{name:'Sign in',exact:true}).click();await login.locator('.login .err').waitFor();
  for(const [width,height] of sizes){await login.setViewportSize({width,height});const overflow=await login.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);checks.push({role:'login',width,height,pageOverflow:overflow});if(overflow)failures.push({role:'login',width,height,issue:'login/error overflow'});await login.getByRole('button',{name:'Sign in',exact:true}).scrollIntoViewIfNeeded();}
  await login.close();
  const result={checked:checks.length,failures,checks};fs.writeFileSync(path.join(shots,'validation.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({checked:checks.length,failureCount:failures.length,examples:failures.slice(0,15)}));if(failures.length)process.exitCode=1;
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e.message);process.exitCode=1;server.close();});
