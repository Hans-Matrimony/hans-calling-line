const assert=require('node:assert/strict');
const path=require('node:path');const fs=require('node:fs');
const express=require('../../server/node_modules/express');const {chromium}=require('playwright');
const app=express();app.use(express.static(path.join(__dirname,'../out')));const server=app.listen(0,'127.0.0.1');
(async()=>{
 await new Promise(resolve=>server.listening?resolve():server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome',headless:true});
 try{
  for(const admin of [false,true]){
   const page=await browser.newPage({viewport:admin?{width:1440,height:900}:{width:393,height:852}}),errors=[],writes=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(()=>{const RealDate=Date;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2026-12-14T07:00:00Z']));}static now(){return new RealDate('2026-12-14T07:00:00Z').getTime();}};});
   const calls=[
    {id:'answered',lead_name:'Test Customer',phone:'+919888880001',created_at:'2026-12-13 18:40:00',answered_at:'2026-12-13 18:40:01',ended_at:'2026-12-13 18:41:06',bill_seconds:65,status:'ended',recording_id:'recording-1',hangup_cause:'NORMAL_CLEARING',cost_usd:'999'},
    {id:'cancelled',lead_name:'Outgoing call',phone:'+919888880002',created_at:'2026-12-13 18:10:00',answered_at:null,ended_at:'2026-12-13 18:11:00',bill_seconds:0,status:'ended',recording_id:null,hangup_cause:'ORIGINATOR_CANCEL',cost_usd:'999'},
    {id:'unanswered',lead_name:'Earlier Customer',phone:'+919888880003',created_at:'2026-12-10 10:00:00',answered_at:null,ended_at:'2026-12-10 10:01:00',bill_seconds:0,status:'ended',recording_id:null,hangup_cause:'NO_ANSWER',cost_usd:'999'},
   ];
   await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!==base)return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(req.method()!=='GET'){writes.push(url.pathname);return route.abort();}
    let data;
    if(url.pathname==='/api/me')data={id:7,email:'test@example.test',role:admin?'admin':'rep',storage:'crm'};
    else if(url.pathname==='/api/calling/leads')data={leads:[]};
    else if(url.pathname==='/api/crm-reports')data={calls,sessions:[],agents:[],totals:{calls:3,connected:1,bill_seconds:65,cost_usd:'2997'},usdToInr:80};
    else if(url.pathname==='/api/crm-recordings/answered')return route.fulfill({contentType:'audio/wav',body:fs.readFileSync(path.join(__dirname,'../../server/public/beep.wav'))});
    else throw Error('Unmocked API '+url.pathname);
    return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   });
   await page.goto(base);await page.getByRole('button',{name:'Call history',exact:true}).click();
   const history=page.getByRole('region',{name:'Call history',exact:true});await history.waitFor();
   if(admin){assert.equal(await page.getByRole('columnheader',{name:'Cost',exact:true}).isVisible(),true);}
   else{
    await page.waitForFunction(()=>!!window.HansCalling);
    assert.equal(await page.locator('#history-filters').count(),0,'date filters do not crowd personal recents');
    await page.getByRole('button',{name:'Filter',exact:true}).click();
    await page.locator('#history-filters').waitFor();
    await page.getByRole('button',{name:'Filter',exact:true}).click();
    assert.equal(await page.locator('#history-filters').count(),0);
    await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
    assert.equal(await page.getByRole('heading',{name:'Yesterday',exact:true}).isVisible(),true,'group using IST rather than UTC');
    assert.equal(await history.getByText('Outgoing · 1m 5s',{exact:true}).isVisible(),true);
    assert.equal(await history.getByText('Cancelled',{exact:true}).isVisible(),true);
    assert.equal(await history.getByText('Not answered',{exact:true}).isVisible(),true);
    assert.equal(await history.locator('li').count(),3);
    assert.equal(/cost|\u20b9|\busd\b/i.test(await page.locator('body').innerText()),false);
    const shots=path.resolve(process.env.UI_TEST_OUTPUT||path.join(__dirname,'../../.local/ivr-history-ui'));fs.mkdirSync(shots,{recursive:true});
    for(const [width,height] of [[320,560],[393,852],[753,400],[1440,900]]){
     await page.setViewportSize({width,height});
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'history must fit '+width);
     await page.screenshot({path:path.join(shots,'history-'+width+'.png'),fullPage:true});
    }
    await page.getByRole('button',{name:'Call details for +919888880001',exact:true}).click();
    await history.getByRole('link',{name:'Play recording for Test Customer'}).click();
    assert.equal(await page.locator('audio').getAttribute('src'),'/api/crm-recordings/answered');
    await page.getByRole('button',{name:'Close player'}).click();
    await page.evaluate(()=>{window.HansCalling.call=lead=>window.historyRedial=lead;});
    await history.getByRole('button',{name:'Call +919888880001',exact:true}).click();
    const redial=await page.evaluate(()=>window.historyRedial);
    assert.equal(redial.manualPhone,'9888880001');assert.equal(redial.requestId,0);assert.ok(redial.manualDialKey);
    await page.getByRole('group',{name:'Phone keypad'}).waitFor();
    for(const view of ['Overview','Audio sessions']){
     await page.getByRole('button',{name:view,exact:true}).click();
     assert.equal(/cost|\u20b9|\busd\b/i.test(await page.locator('body').innerText()),false,'no costs in personal '+view);
    }
   }
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);await page.close();
  }
  console.log('PASS: phone recents grouped in IST, answered/cancelled/unanswered status, expandable recordings, redial identity, responsive layouts, user costs removed and admin reporting retained; no real writes.');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
