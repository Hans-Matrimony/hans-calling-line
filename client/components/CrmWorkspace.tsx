'use client';
import { useEffect, useState } from 'react';
import { API, api } from '../lib/api';
import type { Me } from '../lib/useDialer';
import { Grid, Phone, List, Activity, LogOut, Refresh, Play, Keypad } from './icons';
import InboundCalls from './InboundCalls';
import PhoneDialer from './PhoneDialer';
import PhoneCallHistory from './PhoneCallHistory';
import type { HistoryCall } from './PhoneCallHistory';
import { formatCrmDate } from '../lib/crmDates';

type Call = { queue?:'requested'|'auto'|'manual'|'bucket'|'direct'|'callback';outcome?:string|null;disposition?:string|null;id:string;lead_name:string;phone:string;tse_name:string;status:string;created_at:string;answered_at:string|null;ended_at:string|null;bill_seconds:number|null;cost_usd:string|null;recording_id:string|null;hangup_cause:string|null };
type Session = { id:string;tse_name:string;status:string;created_at:string;ended_at:string|null;cost_usd:string|null };
type Lead = {requestId:number;name:string;phone:string;leadType:number;callbackId?:string;manualPhone?:string;manualDialKey?:string};
type Report = {calls:Call[];sessions:Session[];agents:{id:number;name:string;email:string}[];totals:{calls:number;connected:number;bill_seconds:number;cost_usd:string};usdToInr:number};
declare global {interface Window {HansCallingConfig?:{base:string;sdk:string;csrf?:string;surfaceId?:string};HansCalling?:{call:(lead:Lead)=>void;refresh:()=>void;hideIdle?:()=>void};}}
const date=(value:string)=>formatCrmDate(value,{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
function MetricValue({value,full,prefix='',unit}:{value:number;full:string;prefix?:string;unit?:string}) {
  const compact=Math.abs(value)>=(prefix?1000:10000);
  const label=compact?prefix+new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1}).format(value):full;
  return <><strong className="v" title={full} aria-label={full+(unit?' '+unit:'')}>{label}{unit&&<small>{unit}</small>}</strong>{compact&&<span className="crm-metric-exact">{full}{unit?' '+unit:''}</span>}</>;
}
type View = 'dialer' | 'overview' | 'calls' | 'sessions' | 'leads' | 'inbound';
const titles: Record<View,string> = {dialer:'Dialer',overview:'Overview',calls:'Call history',sessions:'Audio sessions',leads:'Requested leads',inbound:'Incoming & callbacks'};
function Status({value}:{value:string}) {
  const color=['ready','live'].includes(value)?'green':['starting','ringing'].includes(value)?'amber':['failed','uncertain'].includes(value)?'coral':'grey';
  const label:Record<string,string>={ready:'Audio ready',live:'Connected',starting:'Connecting',ringing:'Ringing',ended:'Ended',failed:'Failed',uncertain:'Checking status'};
  return <span className={'ad-pill '+color}><span className={'lamp '+color}/>{label[value] || value}</span>;
}
export default function CrmWorkspace({me,onLogout}:{me:Me;onLogout:()=>void}) {
  const [report,setReport]=useState<Report|null>(null),[leads,setLeads]=useState<Lead[]>([]),[error,setError]=useState('');
  const [from,setFrom]=useState(''),[to,setTo]=useState(''),[userId,setUserId]=useState(''),[page,setPage]=useState(0);
  const [widgetReady,setWidgetReady]=useState(false);
  const [manualPhone,setManualPhone]=useState('');
  const [callActive,setCallActive]=useState(false);
  const [callVisible,setCallVisible]=useState(false);
  const [historyFilters,setHistoryFilters]=useState(false);
  const [recording,setRecording]=useState<string|null>(null);
  const [view,setView]=useState<View>(me.role==='admin'?'overview':'dialer');
  const [refresh,setRefresh]=useState(0),[loading,setLoading]=useState(true),[updated,setUpdated]=useState('');
  useEffect(()=>{
    if(me.role==='admin')return;
    window.HansCallingConfig={base:API+'/api/calling',sdk:API+'/calling/plivo.js',surfaceId:'hans-call-surface'};
    const onCallState=(event:Event)=>{setCallActive((event as CustomEvent<{active:boolean}>).detail.active);setCallVisible(true);};
    const onCallClosed=()=>setCallVisible(false);
    window.addEventListener('hans:calling-state',onCallState);
    window.addEventListener('hans:calling-closed',onCallClosed);
    const script=document.createElement('script');script.src=API+'/calling/widget.js';
    script.onload=()=>setWidgetReady(true);script.onerror=()=>setError('Could not load calling controls. Refresh this page.');document.body.appendChild(script);
    // Reload on logout to fully dispose the shared native widget and its SDK listeners.
    return ()=>{window.removeEventListener('hans:calling-state',onCallState);window.removeEventListener('hans:calling-closed',onCallClosed);};
  },[me.role]);
  useEffect(()=>{
    let live=true;
    let request:AbortController|null=null;
    const foreground=()=>document.visibilityState!=='hidden';
    const load=async()=>{
      if(!foreground())return;
      request?.abort();
      const current=new AbortController();request=current;
      setLoading(true);
      try {
        const params=new URLSearchParams({from,to,userId,page:String(page)});
        const [data,pending]=await Promise.all([
          api<Report>('/api/crm-reports?'+params,{signal:current.signal}),
          me.role==='admin'?Promise.resolve(null):api<{leads:Lead[]}>('/api/calling/leads',{signal:current.signal}),
        ]);
        if(live && request===current && !current.signal.aborted){setReport(data);if(pending)setLeads(pending.leads);setError('');setUpdated(new Date().toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}));}
      }catch(e){if(live && request===current && !current.signal.aborted && foreground())setError(e instanceof TypeError?'Connection interrupted. Your latest loaded data is still available. Please retry.':(e as Error).message);}
      finally{if(live && request===current)setLoading(false);}
    };
    const visible=()=>{if(document.visibilityState==='hidden'){request?.abort();setLoading(false);}else load();};
    const online=()=>load();
    document.addEventListener('visibilitychange',visible);window.addEventListener('online',online);
    load();const timer=setInterval(load,15000);
    return()=>{live=false;request?.abort();clearInterval(timer);document.removeEventListener('visibilitychange',visible);window.removeEventListener('online',online);};
  },[from,to,userId,page,me.role,refresh]);
  const money=(value:string|null)=>value===null?'Pending':'\u20b9'+(Number(value)*(report?.usdToInr || 80)).toFixed(2);
  const admin=me.role==='admin';
  const phoneScreen=!admin&&(view==='dialer'||view==='calls'||callActive);
  const connected=Number(report?.totals.connected || 0),count=Number(report?.totals.calls || 0);
  const nav=[...(!admin?[{id:'dialer' as View,icon:Keypad}]:[]),{id:'calls' as View,icon:Phone},{id:'inbound' as View,icon:Phone},
    // Requested leads is temporarily hidden. Uncomment this entry to restore the existing section.
    // ...(!admin?[{id:'leads' as View,icon:List}]:[]),
    {id:'overview' as View,icon:Grid},{id:'sessions' as View,icon:Activity}];
  const dial=()=>{
    if(callActive || !widgetReady)return;
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
    window.HansCalling?.call({requestId:0,name:'Outgoing call',phone:manualPhone.length===10?'+91 '+manualPhone.slice(0,5)+' '+manualPhone.slice(5):manualPhone,leadType:-1,manualPhone,manualDialKey:crypto.randomUUID()});
  };
  const redial=(call:HistoryCall,mobile:string)=>{
    if(callActive||!widgetReady)return;
    setManualPhone(mobile);setView('dialer');
    window.HansCalling?.call({requestId:0,name:call.lead_name||'Outgoing call',phone:call.phone,leadType:-1,manualPhone:mobile,manualDialKey:crypto.randomUUID()});
  };
  const callTable=(preview=false)=>!admin?<PhoneCallHistory calls={report?.calls||[]} total={count} loading={loading} ready={widgetReady} callActive={callActive} preview={preview} page={page} onPage={setPage} onViewAll={()=>setView('calls')} onRedial={redial} onRecording={call=>setRecording(call.id)} onFilter={()=>setHistoryFilters(value=>!value)} filtersOpen={historyFilters}/>:<section className="panel crm-report-panel" aria-label="Call history">
    <div className="panel-head"><div><h2 className="crm-panel-title">{preview?'Recent calls':'Call history'}</h2><p className="crm-caption">Customer calls for the selected period. Times shown in IST.</p></div>
      {preview?<button className="btn btn-mini" onClick={()=>setView('calls')}>View all calls</button>:<span className="ad-pill blue">{count.toLocaleString('en-IN')} calls</span>}</div>
    {!!report?.calls.length&&<div className="ad-scroll"><table className="ad-tbl crm-table"><thead><tr><th>Date (IST)</th>{admin&&<th>TSE</th>}<th>Lead</th><th>Phone</th><th>Queue / outcome</th><th>Status</th><th>Hangup reason</th><th className="num">Seconds</th><th className="num">Cost</th><th>Recording</th></tr></thead><tbody>
      {(preview?report?.calls.slice(0,6):report?.calls)?.map(call=><tr key={call.id}><td className="crm-date">{date(call.created_at)}</td>{admin&&<td><span className="crm-table-text" title={call.tse_name}>{call.tse_name || 'TSE'}</span></td>}<td className="name"><span className="crm-table-text" title={call.lead_name}>{call.lead_name || 'Requested lead'}</span></td><td className="mono crm-phone">{call.phone}</td><td>{{auto:'Auto Calling',requested:'Request Leads',manual:'Manual Dial',bucket:'Bucket Assigned Leads',direct:'Direct Sheet',callback:'Callback'}[call.queue || 'requested']}{call.queue==='auto'&&<div className="crm-caption">{call.outcome?.replaceAll('_',' ') || (call.ended_at?'Outcome pending':'In progress')}</div>}</td><td><Status value={call.status}/></td><td className="crm-cause"><span className="crm-table-text" title={call.hangup_cause||undefined}>{call.hangup_cause?.replaceAll('_',' ').toLowerCase() || '\u2014'}</span></td><td className="num">{call.bill_seconds ?? '\u2014'}</td><td className="num">{money(call.cost_usd)}</td><td>{call.recording_id?<a className="btn btn-mini crm-recording" href={API+'/api/crm-recordings/'+call.id} onClick={event=>{event.preventDefault();setRecording(call.id);}} aria-label={'Play recording for '+(call.lead_name || call.phone)}><Play/>Play</a>:<span className="muted">{call.ended_at?'Unavailable':'Pending'}</span>}</td></tr>)}
    </tbody></table></div>}
    {!report?.calls.length&&<div className="crm-empty"><Phone/><strong>{loading?'Loading calls...':'No calls in this period'}</strong><span>{loading?'Getting your latest calling activity.':'Calls placed through CRM will appear here. Try a different date or TSE filter.'}</span></div>}
    {!preview&&<div className="ad-tfoot"><span>Page {page+1} <span className="muted">/ up to 100 calls per page</span></span><div className="crm-actions"><button className="btn btn-mini" disabled={page===0 || loading} onClick={()=>setPage(page-1)}>Previous</button><button className="btn btn-mini" disabled={!report || report.calls.length<100 || loading} onClick={()=>setPage(page+1)}>Next</button></div></div>}
  </section>;
  const sessions=<section className="panel crm-report-panel" aria-label="Recent audio sessions">
    <div className="panel-head"><div><h2 className="crm-panel-title">Recent audio sessions</h2><p className="crm-caption">Latest 100 browser audio connections, independent of the call-history filters.</p></div><span className="ad-pill">Audio</span></div>
    {!!report?.sessions.length&&<div className="ad-scroll"><table className="ad-tbl crm-table"><thead><tr><th>Date (IST)</th><th>TSE</th><th>Status</th>{admin&&<th className="num">Audio cost</th>}</tr></thead><tbody>{(view==='overview'?report?.sessions.slice(0,5):report?.sessions)?.map(session=><tr key={session.id}><td className="crm-date">{date(session.created_at)}</td><td className="name"><span className="crm-table-text" title={session.tse_name}>{session.tse_name || 'TSE'}</span></td><td><Status value={session.ended_at?'ended':session.status}/></td>{admin&&<td className="num">{money(session.cost_usd)}</td>}</tr>)}</tbody></table></div>}
    {!report?.sessions.length&&<div className="crm-empty"><Activity/><strong>{loading?'Loading audio sessions...':'No audio sessions yet'}</strong><span>Audio connects when a TSE starts a call.</span></div>}
    {admin&&<p className="crm-caption crm-cost-note">Audio charges are separate from customer call charges. Pending costs update after provider processing.</p>}
  </section>;
  return <div className="ad-shell crm-workspace" data-admin={admin} data-call-active={callActive} data-phone-screen={phoneScreen} data-compact-call={!admin&&(view==='dialer'||callActive||callVisible)}>
    <aside className="side"><div className="brand"><span className="brand-name">Hans</span><span className="brand-sub">{admin?'Admin':'Calling'}</span></div>
      <nav aria-label="Calling workspace">{nav.map(item=><button key={item.id} className={'nav'+(view===item.id?' on':'')} onClick={()=>{if(!callActive){window.HansCalling?.hideIdle?.();setCallVisible(false);}setView(item.id);setPage(0);}} aria-current={view===item.id?'page':undefined}><item.icon/>{titles[item.id]}</button>)}</nav>
      <div className="ad-foot"><span className="ad-pill blue">CRM workspace</span><p>Reporting days use India Standard Time.</p></div>
    </aside>
    <main className="ad-main">
      <header className={'topbar'+(phoneScreen?' crm-phone-header':'')}>{!phoneScreen&&<div><span className="crm-eyebrow">Hans Calling</span><h1>{titles[view]}</h1></div>}<div className="crm-account"><span className="ad-pill blue">{admin?'Admin':'Executive'}</span><span className="crm-email" title={me.email}>{me.email}</span><button className="btn btn-ghost crm-icon-button" aria-label="Refresh dashboard" title="Refresh" disabled={loading} onClick={()=>setRefresh(value=>value+1)}><Refresh/></button><button className="btn btn-ghost crm-icon-button" onClick={onLogout} disabled={callActive} aria-label="Log out" title="Log out"><LogOut/></button></div></header>
      {(view==='overview' || (view==='calls'&&(admin||historyFilters)))&&<div className="ad-filters crm-filters" id="history-filters">
        {(view==='overview' || view==='calls')&&<><label><span className="ad-lbl">From (IST)</span><input type="date" value={from} max={to || undefined} onChange={e=>{setFrom(e.target.value);setPage(0);}}/></label><label><span className="ad-lbl">Through (IST)</span><input type="date" value={to} min={from || undefined} onChange={e=>{setTo(e.target.value);setPage(0);}}/></label>
          {admin&&<label><span className="ad-lbl">TSE</span><select value={userId} onChange={e=>{setUserId(e.target.value);setPage(0);}}><option value="">All TSEs</option>{report?.agents.map(agent=><option key={agent.id} value={agent.id}>{agent.name || agent.email}</option>)}</select></label>}
          {(from || to || userId)&&<button className="btn btn-mini" onClick={()=>{setFrom('');setTo('');setUserId('');setPage(0);}}>Clear filters</button>}</>}
        <div className="crm-refresh"><span className="crm-caption">{loading?'Updating...':updated?'Updated '+updated+' IST':''}</span></div>
      </div>}
      <div className="ad-screen crm-screen" aria-busy={loading}>
        {recording&&<section className="panel crm-report-panel" aria-label="Call recording"><div className="panel-head"><h2 className="crm-panel-title">Call recording</h2><button className="btn btn-mini" onClick={()=>setRecording(null)}>Close player</button></div><audio key={recording} controls autoPlay preload="none" src={API+'/api/crm-recordings/'+recording} style={{width:'100%'}}>Your device does not support audio playback.</audio></section>}
        {error&&<div className="crm-error" role="alert"><strong>Could not refresh calling activity</strong><p>{error}</p><button className="btn btn-mini" onClick={()=>setRefresh(value=>value+1)}>Try again</button></div>}
        {!admin&&<div id="hans-call-surface" tabIndex={-1}/>}
        {view==='dialer'&&!admin&&!callActive&&!callVisible&&<PhoneDialer value={manualPhone} onChange={setManualPhone} onDial={dial} ready={widgetReady}/>}
        {(view==='overview' || (admin&&view==='calls'))&&<div className="ad-kpis crm-kpis">
          <div className="ad-kpi hero"><span className="l">Connection rate</span><strong className="v">{report?(count?Math.round(connected/count*100):0)+'%':'\u2014'}</strong><span className="d">{connected.toLocaleString('en-IN')} connected of {count.toLocaleString('en-IN')} calls</span></div>
          <div className="ad-kpi"><span className="l">Total calls</span><MetricValue value={count} full={report?count.toLocaleString('en-IN'):'\u2014'}/><span className="d">Selected period</span></div>
          <div className="ad-kpi"><span className="l">{admin?'Billed duration':'Call duration'}</span><MetricValue value={Math.floor(Number(report?.totals.bill_seconds||0)/60)} full={report?Math.floor(Number(report.totals.bill_seconds)/60).toLocaleString('en-IN'):'\u2014'} unit="min"/><span className="d">Customer call duration</span></div>
          {admin&&<div className="ad-kpi"><span className="l">Customer call cost</span><MetricValue value={Number(report?.totals.cost_usd||0)*(report?.usdToInr||80)} full={report?money(report.totals.cost_usd):'\u2014'} prefix="₹"/><span className="d">Excludes browser audio</span></div>}
        </div>}
        {view==='overview'&&<>{callTable(true)}{sessions}</>}
        {view==='calls'&&callTable()}
        {view==='sessions'&&sessions}
        {view==='inbound'&&<InboundCalls admin={admin} ready={widgetReady}/>}
        {view==='leads'&&!admin&&<section className="panel crm-report-panel"><div className="panel-head"><div><h2 className="crm-panel-title">Ready to call</h2><p className="crm-caption">Your currently requested leads. Previously called leads can be called again.</p></div><span className="ad-pill blue">{leads.length} leads</span></div><div id="hans-calling-notice" role="status"/>
          <div className="ad-scroll"><table className="ad-tbl crm-table"><thead><tr><th>Name</th><th>Phone</th><th>Action</th></tr></thead><tbody>{leads.map(lead=><tr key={lead.requestId}><td className="name">{lead.name || 'Requested lead'}</td><td className="mono">{lead.phone}</td><td><button className="btn btn-blue" disabled={!widgetReady || callActive} onClick={()=>window.HansCalling?.call(lead)}><Phone/>Call</button></td></tr>)}
          {!leads.length&&<tr><td colSpan={3}><div className="crm-empty"><List/><strong>{loading?'Loading requested leads...':'No eligible requested leads'}</strong><span>Request leads in CRM to make them available here.</span></div></td></tr>}
          </tbody></table></div></section>}
        {view!=='dialer'&&<footer className="crm-footer"><span>Hans Calling</span>{admin&&<span>Costs shown in INR at the configured conversion rate.</span>}</footer>}
      </div>
    </main>
  </div>;
}
