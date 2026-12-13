const assert=require('node:assert/strict');
const path=require('node:path');
const express=require('../../server/node_modules/express');
const {chromium}=require('playwright');
const app=express();app.use(express.static(path.join(__dirname,'../out')));
const server=app.listen(0,'127.0.0.1');
(async()=>{
 await new Promise(resolve=>server.listening?resolve():server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:393,height:852}});
  const activityError=page.locator('.crm-error[role="alert"]');
  let requests=0,hold=false,held=null,fail=false,fresh=false;const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!==base)return route.abort();
   if(!url.pathname.startsWith('/api/'))return route.continue();
   let data;
   if(url.pathname==='/api/me')data={id:7,email:'staff@example.test',role:'rep',storage:'crm'};
   else if(url.pathname==='/api/calling/leads')data={leads:[]};
   else if(url.pathname==='/api/crm-reports'){
    requests++;
    if(hold){hold=false;held=route;return;}
    if(fail)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Calling reports temporarily unavailable.'})});
    data={calls:[{id:'saved-test-call',lead_name:fresh?'Fresh customer':'Saved customer',phone:'+919888880001',status:'ended',created_at:'2026-12-13 08:00:00',answered_at:'2026-12-13 08:00:01',ended_at:'2026-12-13 08:01:00',bill_seconds:59,cost_usd:'0.01',recording_id:null,hangup_cause:'Normal Hangup'}],sessions:[],agents:[],totals:{calls:1,connected:1,bill_seconds:59,cost_usd:'0.01'},usdToInr:80};
   }else throw Error('Unmocked API '+url.pathname);
   await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto(base);
  await page.getByRole('button',{name:'Call history',exact:true}).click();
  await page.getByRole('cell',{name:'Saved customer',exact:true}).waitFor();
  hold=true;await page.getByRole('button',{name:'Refresh dashboard',exact:true}).click();
  while(!held)await page.waitForTimeout(20);
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  const before=requests;await page.waitForTimeout(15500);
  assert.equal(requests,before,'hidden polling must not request reports');
  assert.equal(await activityError.count(),0,'aborting a paused WebView request must not show a dashboard error');
  await page.getByRole('cell',{name:'Saved customer',exact:true}).waitFor();
  await held.fulfill({contentType:'application/json',body:JSON.stringify({calls:[],sessions:[],agents:[],totals:{calls:0,connected:0,bill_seconds:0,cost_usd:'0'}})}).catch(()=>{});
  fresh=true;
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  await page.getByRole('cell',{name:'Fresh customer',exact:true}).waitFor();
  assert.equal(await activityError.count(),0,'foregrounding immediately refreshes and ignores stale responses');
  fail=true;await page.getByRole('button',{name:'Refresh dashboard',exact:true}).click();
  await activityError.getByText('Calling reports temporarily unavailable.',{exact:true}).waitFor();
  await page.getByRole('cell',{name:'Fresh customer',exact:true}).waitFor();
  fail=false;await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await activityError.waitFor({state:'detached'});
  await page.getByRole('cell',{name:'Fresh customer',exact:true}).waitFor();
  assert.deepEqual(errors,[]);await page.close();
  console.log('PASS: hidden polling paused, in-flight background request cancelled without false error, cached data preserved, immediate foreground/online refresh, stale response ignored, and genuine server failures remain visible and recover.');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
