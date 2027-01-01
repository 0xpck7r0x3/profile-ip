import {normalize, messages, webProxy} from './config.mjs';

const HOST='local.soloip.bridge';
const SCOPE='regular_only';
const proxy=chrome.proxy.settings;
const rtc=chrome.privacy.network.webRTCIPHandlingPolicy;
const prediction=chrome.privacy.network.networkPredictionEnabled;
const guards=[[rtc,'disable_non_proxied_udp'],[prediction,false]];
const own='controlled_by_this_extension';
const control=s=>s.levelOfControl===own || s.levelOfControl==='controllable_by_this_extension';
const read=setting=>setting.get({incognito:false});
const set=(setting,value)=>setting.set({scope:SCOPE,value});
const clear=setting=>setting.clear({scope:SCOPE});
const fail=code=>{throw new Error(code);};
const codeOf=(e,def='BRIDGE')=>Object.hasOwn(messages,e?.message)?e.message:def;
let profile={enabled:false,server:null};
let live=null, lastFault=null, lastIP=null, installed=null;
let queue=Promise.resolve();
function serial(work){
  const task=queue.then(work);
  queue=task.catch(()=>{});
  return task;
}
function disconnect(link){
  if(!link) return;
  try {link.pipe.disconnect();} catch {}
  link.closed=true;
}
function changed(){
  // An open popup must not keep showing an old address after a relay failure.
  void chrome.runtime.sendMessage({event:'soloip-state-changed'}).catch(()=>{});
}
function validEndpoint(data){
  const oct=String(data.ip).split('.').map(Number);
  return data.version===2 && /^[A-Za-z0-9+/]{43}=$/.test(data.secret) && (data.ip==='127.0.0.1' ||
    (oct.length===4 && oct[0]===127 && oct[1]===77 && oct.every(v=>Number.isInteger(v)&&v>=0&&v<=255))) &&
    Number.isInteger(data.port) && data.port>=1 && data.port<=65535 &&
    typeof data.ticket==='string' && data.ticket.length>10;
}

function connectNative(payload){
  return new Promise((resolve,reject)=>{
    let pipe;
    try {pipe=chrome.runtime.connectNative(HOST);} catch {installed=false;reject(new Error('MISSING'));return;}
    const link={pipe,closed:false,ready:false,health:null};
    let done=false;
    const finish=(reason)=>{
      if(done) return;
      done=true;
      clearTimeout(timer);
      if(reason){disconnect(link);reject(new Error(reason));} else resolve(link);
    };
    const timer=setTimeout(()=>finish('UPSTREAM'),18000);
    pipe.onDisconnect.addListener(()=>{
      const error=chrome.runtime.lastError?.message || '';
      link.closed=true;
      if(!done){
        installed=false;
        finish(error?'MISSING':'BRIDGE');
      } else if(link.ready){
        void serial(async()=>{
          if(live!==link) return;
          // Keep the fixed proxy target on bridge loss. Never select DIRECT.
          live=null;lastIP=null;lastFault='LOST';installed=null;
          await badge();
          changed();
        });
      }
    });
    pipe.onMessage.addListener(result=>{
      if(done){
        if(result.status){
          link.health=result.status==='OK'?null:codeOf(new Error(result.status));
          if(live===link){
            if(link.health) lastIP=null;
            void serial(async()=>{await badge();changed();});
          }
        }
        return;
      }
      installed=true;
      if(!result.ok) {finish(codeOf(new Error(result.error)));return;}
      if(result.version!==2){finish("UPDATE");return;}
      if(!validEndpoint(result)){finish('BRIDGE');return;}
      link.ready=true;
      link.secret=result.secret;
      link.endpoint={scheme:'http',host:result.ip,port:result.port};
      link.server={scheme:'socks5',host:result.host,port:result.serverPort,front:result.front,ticket:result.ticket};
      finish();
    });
    try {pipe.postMessage(payload);} catch {finish('MISSING');}
  });
}
let pending=null;
// Respond only to our loopback proxy challenge, never to website logins.
chrome.webRequest.onAuthRequired.addListener((details,respond)=>{
  const addr=details.challenger;
  const match=[live,pending].find(l=>l?.secret && !l.closed &&
    l.endpoint.host===addr?.host && l.endpoint.port===addr?.port);
  if(!details.isProxy || !match || details.realm!=='ProfileIP' || details.scheme!=='basic'){
    respond({});return;
  }
  respond({authCredentials:{username:'profile',password:match.secret}});
},{urls:['<all_urls>']},['asyncBlocking']);
function fixed(link){
  return {mode:'fixed_servers',rules:{singleProxy:link.endpoint}};
}
function matches(setting,link){
  const s=setting?.value?.rules?.singleProxy;
  return setting.levelOfControl===own && setting.value?.mode==='fixed_servers' &&
    s && s.scheme===link?.endpoint.scheme && s.host.replace(/[\[\]]/g,"")===link?.endpoint.host && s.port===link?.endpoint.port;
}
async function guard(){
  for(const [pref,value] of guards){
    const current=await read(pref);
    if(control(current)) await set(pref,value);
    if((await read(pref)).value!==value) fail('PRIVACY');
  }
}
async function releasePrivacy(){
  for(const [pref] of guards) await clear(pref);
}
async function save(next){
  const disk=structuredClone(next);
  const prior=profile.server;
  if(disk.server?.temporary) delete disk.server.ticket;
  try{
    if(next.server?.temporary) await chrome.storage.session.set({sessionTicket:next.server.ticket});
    await chrome.storage.local.set({profile:disk});
    profile=next;
  }catch{
    if(prior?.temporary && prior.ticket) await chrome.storage.session.set({sessionTicket:prior.ticket});
    else await chrome.storage.session.remove('sessionTicket');
    fail('SAVE');
  }
  if(!next.server?.temporary) await chrome.storage.session.remove('sessionTicket').catch(()=>{});
}
async function activate(input, resume=false){
  if(!control(await read(proxy))) fail('CONTROL');
  if(!input && !profile.server) fail('INPUT');
  const old=live;
  const cfg=input||profile.server;
  let next;
  if(cfg.scheme==='http'||cfg.scheme==='https'){
    const server=webProxy(cfg);
    next={server,endpoint:{scheme:server.scheme,host:server.host,port:server.port},closed:false};
  }else{
    if(!input && !cfg.ticket) fail('EXPIRED');
    if(!await chrome.permissions.contains({origins:['<all_urls>']})) fail('ACCESS');
    const args=input?{op:'open',config:normalize(input)}:
      {op:resume?'resume':'open',ticket:profile.server.ticket};
    next=await connectNative(args);
    next.server.temporary=!!cfg.temporary;
  }
  pending=next;
  let wrote=false;
  try{
    try {await guard();} catch {fail('PRIVACY');}
    if(next.closed) fail('LOST');
    if(!control(await read(proxy))) fail('CONTROL');
    await set(proxy,fixed(next));
    wrote=true;
    if(!matches(await read(proxy),next)) fail('SET');
    if(next.closed) fail('LOST');
    if(!resume) await save({enabled:true,server:next.server});
    live=next;lastIP=null;lastFault=null;
    disconnect(old);
  }catch(error){
    disconnect(next);
    // Never tear down an already enabled profile to recover from a failed edit.
    if(profile.enabled){
      if(wrote && old && !old.closed) await set(proxy,fixed(old));
    }else{
      if(wrote) await clear(proxy);
      await releasePrivacy();
    }
    fail(codeOf(error,'SET'));
  }finally{pending=null;}
}
async function disable(forget=false){
  // Clear only this extension's regular-only override, preserving OS settings.
  const prior=profile;
  await save({enabled:false,server:forget || prior.server?.temporary?null:prior.server});
  try {await clear(proxy);}
  catch {await save(prior);fail('SET');}
  disconnect(live);live=null;lastIP=null;lastFault=null;
  try {await releasePrivacy();}catch{fail('PRIVACY');}
}
async function fault(){
  if(!profile.enabled) return null;
  const current=await read(proxy);
  if(lastFault) return lastFault;
  if(!control(current) || current.levelOfControl!==own) return 'CONTROL';
  if(!live || live.closed) return 'LOST';
  if(live.secret && !await chrome.permissions.contains({origins:['<all_urls>']})) return 'ACCESS';
  if(!matches(current,live)) return 'CONTROL';
  if((await read(rtc)).value!=='disable_non_proxied_udp') return 'PRIVACY';
  return live.health;
}
async function badge(){
  const problem=await fault();
  const enabled=profile.enabled;
  if(problem) lastIP=null;
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({color:problem?'#BA4829':'#04745A'}),
    chrome.action.setBadgeText({text:enabled?(problem?'!':'ON'):''}),
    chrome.action.setTitle({title:'Profile IP · '+(enabled?(problem?'请检查代理':'代理已开启'):'代理已关闭')})
  ]);
}
async function snapshot(check=false){
  
  const server=profile.server;
  const problem=await fault();
  if(problem) lastIP=null;
  return {enabled:profile.enabled,problem,installed,ip:lastIP,
    server:server?{scheme:server.scheme||'socks5',temporary:!!server.temporary,host:server.host,port:server.port,front:server.front}:null};
}

async function checkIP(){
  lastIP=null;
  if(!profile.enabled) fail('OFF');
  const blocked=await fault();
  if(blocked && !['AUTH','FRONT','UPSTREAM','METHOD'].includes(blocked)) fail(blocked);
  const link=live;
  try {
    const response=await fetch('https://www.cloudflare.com/cdn-cgi/trace',{
      credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
      redirect:'error',signal:AbortSignal.timeout(11000)
    });
    if(!response.ok) fail('CHECK');
    const trace=await response.text();
    const ip=trace.match(/^ip=(\S+)$/m)?.[1];
    const region=trace.match(/^loc=([A-Z]{2})$/m)?.[1];
    const country=region?new Intl.DisplayNames(['zh-CN'],{type:'region'}).of(region):'';
    if(typeof ip!=='string' || !/^[\da-f:.]{3,45}$/i.test(ip)) fail('CHECK');
    if(ip.includes(':')) new URL('http://['+ip+']/');
    else if(ip.split('.').length!==4 || ip.split('.').some(v=>!/^\d{1,3}$/.test(v)||+v>255)) fail('CHECK');
    if(!link || link.closed || link!==live || !(matches(await read(proxy),link))) fail('CHECK');
    lastIP={value:ip,country,at:Date.now()};
  } catch {fail(live?.health || 'CHECK');}
}
async function init(){
  await chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  const result=await chrome.storage.local.get('profile');
  if(result.profile) profile=result.profile;
  if(profile.server?.temporary){
    profile.server.ticket=(await chrome.storage.session.get('sessionTicket')).sessionTicket;
    if(!profile.server.ticket && !profile.enabled) profile.server=null;
  }
  if(profile.enabled){
    try {await activate(null,true);}
    catch(e) {lastFault=codeOf(e);}
  }
  await badge();
}
async function dispatch(request){
  let error=null;
  try{
    switch(request.op){
      case 'status':break;
      case 'enable':await activate(request.config);break;
      case 'disable':await disable();break;
      case 'forget':await disable(true);break;
      case 'check':await checkIP();break;
      default:fail('INPUT');
    }
  }catch(e){error=codeOf(e,'SET');}
  await badge();
  return {error,state:await snapshot(request.op==='status')};
}
chrome.runtime.onMessage.addListener((req,sender,respond)=>{
  if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('popup.html')) return false;
  serial(()=>dispatch(req)).then(respond,()=>respond({error:'SET'}));
  return true;
});
chrome.runtime.onStartup.addListener(()=>{void serial(badge);});
chrome.runtime.onInstalled.addListener(()=>{void serial(badge);});
const preferenceChanged=()=>{void serial(async()=>{await badge();changed();});};
proxy.onChange.addListener(preferenceChanged);
rtc.onChange.addListener(preferenceChanged);
// A worker is also started on resume/update without an onStartup event.
void serial(init);
