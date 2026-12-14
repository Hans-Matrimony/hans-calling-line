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
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome',headless:true,
    args:['--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows']});
  try {
    for(const admin of [false,true]) {
      const page=await browser.newPage({viewport:admin?{width:1440,height:1000}:{width:393,height:852}});
      const errors=[];page.on('pageerror',error=>errors.push(error.message));
      page.on('console',message=>{if(message.type()==='error')console.error('Browser:',message.text());});
      let status='open',optedIn=0,assigned=admin?null:7;const writes=[];
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!==base)return route.abort();
        if(!url.pathname.startsWith('/api/'))return route.continue();
        const body=route.request().method()==='POST'?route.request().postDataJSON():null;
        if(body)writes.push({path:url.pathname,body});
        let data;
        if(url.pathname==='/api/me')data={id:7,email:'staff@example.test',name:'Test Staff',role:admin?'admin':'rep',storage:'crm'};
        else if(url.pathname==='/api/crm-reports')data={calls:[{id:'recorded-call-1',queue:'manual',lead_name:'Test customer',phone:'+919888880001',tse_name:'Test Staff',status:'ended',created_at:'2026-12-11 12:00:00',answered_at:'2026-12-11 12:00:01',ended_at:'2026-12-11 12:01:00',bill_seconds:59,cost_usd:'0.01',recording_id:'recording-1',hangup_cause:'NORMAL_CLEARING'}],sessions:[],agents:[],totals:{calls:1,connected:1,bill_seconds:59,cost_usd:'0.01'},usdToInr:80};
        else if(url.pathname==='/api/crm-recordings/recorded-call-1')return route.fulfill({contentType:'audio/wav',body:fs.readFileSync(path.join(__dirname,'../../server/public/beep.wav'))});
        else if(url.pathname==='/api/calling/leads')data={leads:[]};
        else if(url.pathname==='/api/ivr/inbound')data={agents:[{id:7,name:'Test Staff'}],whatsappEnabled:false,calls:[{
          call_uuid:'inbound-test-1',from_number:'+919888880001',to_number:'+918000000000',crm_user_id:assigned,tse_name:assigned?'Test Staff':null,
          status:'ended',created_at:'2026-12-11 12:00:00',answered_at:null,ended_at:'2026-12-11 12:01:00',bill_seconds:0,
          callback_status:status,whatsapp_status:'awaiting_consent',error_code:null,opted_in:optedIn,
        }]};
        else if(url.pathname.endsWith('/consent')){optedIn=body.optedIn?1:0;data={ok:true};}
        else if(url.pathname.endsWith('/resolve')){status='done';data={ok:true};}
        else if(url.pathname.endsWith('/assign')){assigned=body.userId;data={ok:true};}
        else throw new Error('Unmocked API '+url.pathname);
        return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
      });
      await page.goto(base);
      try {await page.getByRole('button',{name:'Incoming & callbacks',exact:true}).click({timeout:20000});}
      catch(error) {console.error('Rendered page:',await page.locator('body').innerText());console.error('Page errors:',errors);throw error;}
      await page.getByRole('cell',{name:/\+919888880001$/}).waitFor();
      assert.equal(await page.getByRole('navigation',{name:'Calling workspace'}).getByRole('button',{name:'Requested leads',exact:true}).count(),0,'Requested leads navigation stays temporarily hidden');
      assert.equal(await page.getByRole('cell',{name:/Missed$/}).count(),1);
      if(!admin) {
        await page.waitForFunction(()=>Boolean(window.HansCalling));
        await page.evaluate(()=>{window.HansCalling.call=lead=>{window.testCallback=lead;};});
        await page.getByRole('button',{name:'Call back',exact:true}).click();
        assert.equal(await page.evaluate(()=>window.testCallback.callbackId),'inbound-test-1');
        page.once('dialog',dialog=>dialog.accept('Customer IVR consent reference test-1'));
        await page.getByRole('button',{name:'Record consent',exact:true}).click();
        await page.getByRole('button',{name:'Record opt-out',exact:true}).waitFor();
        assert.ok(writes.some(write=>write.path.endsWith('/consent') && write.body.optedIn===true));
      } else {
        await page.getByRole('combobox',{name:'Assign callback for +919888880001'}).selectOption('7');
        await page.waitForFunction(()=>true);
        await page.getByRole('cell',{name:/Test Staff$/}).waitFor();
        assert.ok(writes.some(write=>write.path.endsWith('/assign') && write.body.userId===7));
        assert.equal(await page.getByRole('button',{name:'Call back',exact:true}).count(),0);
      }
      const shots=path.resolve(process.env.UI_TEST_OUTPUT || path.join(__dirname,'../../.local/ivr-ui'));
      fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:path.join(shots,admin?'ivr-desktop.png':'ivr-mobile.png'),fullPage:true});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page must fit viewport; tables scroll inside their panels');
      await page.getByRole('button',{name:'Mark done',exact:true}).click();
      await page.getByRole('cell',{name:/Completed$/}).waitFor();
      await page.getByRole('button',{name:'Call history',exact:true}).click();
      if(!admin){
        assert.equal(await page.getByRole('heading',{name:'Recents',exact:true}).isVisible(),true);
        assert.equal(await page.locator('body').innerText().then(text=>/cost|\u20b9|\busd\b/i.test(text)),false,'personal history must not show any call or audio costs');
        await page.getByRole('button',{name:'Call details for +919888880001',exact:true}).click();
      }
      await page.getByRole('link',{name:'Play recording for Test customer'}).click();
      assert.equal(await page.locator('audio').getAttribute('src'),'/api/crm-recordings/recorded-call-1');
      await page.getByRole('button',{name:'Close player'}).click();
      assert.equal(await page.locator('audio').count(),0);
      assert.deepEqual(errors,[]);await page.close();
    }
    console.log('PASS: built shared IVR UI at phone and desktop sizes, callback action, explicit consent, admin assignment, completion, no external calls and no page overflow.');
  } finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
