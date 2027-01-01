import {normalize,parseLine,displayHost,message} from './config.mjs';

const $=id=>document.getElementById(id);
const text=(id,value)=>{$(id).textContent=value;};
const show=(id,yes)=>{$(id).hidden=!yes;};
let state=null,editing=false,busy=false;
const saved=()=>!!state?.server;
const editable=()=>!saved() || editing;
const bulk=()=>!$('bulk').hidden;
function warn(code){
  show('notice',!!code);
  text('notice',code?message(code):'');
}
function updateFront(){
  const use=$('via').checked;
  show('frontBox',use);show('frontHint',!use);
  $('front').disabled=!use;
}
function conceal(){
  for(const button of document.querySelectorAll('.see')){
    const field=button.previousElementSibling;
    field.type='password';
    button.setAttribute('aria-pressed','false');
    button.setAttribute('aria-label',field.id==='line'?'显示整行':'显示密码');
  }
}
function mode(useLine){
  show('bulk',useLine);$('bulk').disabled=!useLine;
  show('manual',!useLine);$('manual').disabled=useLine;
  $('import').querySelector('span').textContent=useLine?'分栏填写':'整行导入';
  conceal();
}
function populate(cfg){
  $('host').value=cfg?.host || '';
  $('port').value=cfg?.port || '';
  $('username').value=cfg?.username || '';
  $('password').value=cfg?.password || '';
}
function reset(){
  $('editor').reset();mode(!editing);
  if(editing && saved()){
    populate(state.server);
    $('via').checked=Boolean(state.server.front);
    $('front').value=state.server.front||'';
  }
  updateFront();
}
function render(error=null){
  if(!state){warn(error);return;}
  const {enabled,server,problem,ip,installed}=state;
  const healthy=enabled&&!problem;
  const doing=editable();
  $('hero').dataset.mode=problem?'error':healthy?'on':'off';
  text('label',problem?'代理异常':enabled?'代理已开启':'代理已关闭');
  const address=healthy && ip?.value;
  text('headline',problem?(problem==='CONTROL'?'设置已被接管':'连接需检查'):address|| (enabled?'尚未检测':'使用原网络'));
  $('headline').className=address?(address.length>15?'ip long':'ip'):'';
  text('hint',address && ip.country ? ip.country : '');
  show('hint',!!address && !!ip.country);show('check',healthy);
  show('power',!!server);
  show('label',!!server);
  $('check').querySelector('span').textContent=address?
    new Date(ip.at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})+' 检测 · 重新检测':'检测出口 IP';
  $('power').setAttribute('aria-pressed',String(enabled));
  $('power').title=enabled?'关闭代理，恢复原网络':saved()?'开启已保存的代理':'保存并开启代理';
  $('power').setAttribute('aria-label',$('power').title);
  $('power').disabled=false;
  show('editor',doing);show('summary',!doing);
  show('cancel',editing && saved());show('confirm',false);show('erase',true);
  $('save').querySelector('span').textContent=editing && enabled?'验证并切换':'保存并开启';
  $('username').placeholder=editing?'重新输入用户名':'代理用户名';
  $('password').placeholder=editing?'重新输入密码':'代理密码';
  if(server){
    text('endpoint',displayHost(server.host,server.port));
    text('hop',server.front?'127.0.0.1:'+server.front:'未使用');
    show('retry',!!problem);
  }
  $('local').className=installed && problem!=='LOST'?'ok':'missing';
  $('local').querySelector('span').textContent=!installed?'本机组件未连接':problem==='LOST'?'本机转接已停止':'本机组件可用';
  warn(error || problem || (!installed?'MISSING':null));
}
async function request(op,config){
  if(busy) return;
  busy=true;
  const buttons=[...document.querySelectorAll('#panel button')];
  buttons.forEach(b=>b.disabled=true);
  $('panel').inert=true;
  if(op==='check') $('check').querySelector('span').textContent='检测中…';
  if(op==='enable'){
    $('save').querySelector('span').textContent='正在验证代理…';
    text('label','正在连接');
  }
  let result;
  try{result=await chrome.runtime.sendMessage({op,config});}
  catch{result={error:'BUSY'};}
  finally{
    buttons.forEach(b=>b.disabled=false);
    $('panel').inert=false;
    busy=false;
  }
  if(result?.state) state=result.state;
  if(!result?.error && ['enable','disable','forget'].includes(op)){
    editing=false;reset();
  }
  render(result?.error || (result?.state?null:'BUSY'));
}
$('editor').addEventListener('submit',event=>{
  event.preventDefault();
  if(busy) return;
  try{
    const source=bulk()?parseLine($('line').value):{
      host:$('host').value,port:$('port').value,
      username:$('username').value,password:$('password').value
    };
    const front=$('via').checked?$('front').value.trim():0;
    if($('via').checked&&!front) throw new Error('FRONT_PORT');
    const cfg=normalize({...source,front});
    conceal();
    void request('enable',cfg);
  }catch(e){warn(e.message);}
});
$('via').onchange=()=>{updateFront();if($('via').checked) $('front').focus();};
$('power').onclick=()=>{
  if(state?.enabled) void request('disable');
  else if(editable()) $('editor').requestSubmit();
  else void request('enable');
};
$('import').onclick=()=>{
  const useLine=!bulk();
  if(!useLine && $('line').value){
    try {populate(parseLine($('line').value));$('line').value='';}
    catch(e){warn(e.message);$('line').value='';}
  }
  mode(useLine);
  $(useLine?'line':'host').focus();
};
$('host').addEventListener('paste',event=>{
  const line=event.clipboardData?.getData('text/plain')||'';
  if(!line.includes('@') && !line.includes('://') && !/^(\[[^\]]+\]|[^:\s]+):\d+:/.test(line)) return;
  event.preventDefault();
  try {populate(parseLine(line));conceal();$('save').focus();}
  catch(e){warn(e.message);}
});
for (const button of document.querySelectorAll('.see')){
  button.onclick=()=>{
    const field=button.previousElementSibling;
    const reveal=field.type==='password';
    field.type=reveal?'text':'password';
    button.setAttribute('aria-pressed',String(reveal));
    button.setAttribute('aria-label',(reveal?'隐藏':'显示')+(field.id==='line'?'整行':'密码'));
  };
}
$('edit').onclick=()=>{editing=true;reset();render();$('host').focus();};
$('cancel').onclick=()=>{editing=false;reset();render();};
$('retry').onclick=()=>void request('enable');
$('check').onclick=()=>void request('check');
$('erase').onclick=()=>{show('confirm',true);show('erase',false);$('keep').focus();};
$('keep').onclick=()=>{show('confirm',false);show('erase',true);};
$('remove').onclick=()=>void request('forget');
function guide(open){
  conceal();show('guide',open);show('panel',!open);
  $('help').setAttribute('aria-expanded',String(open));
  $('help').setAttribute('aria-label',open?'关闭说明':'使用说明');
  $('helpIcon').setAttribute('href',open?'#i-close':'#i-help');
  window.scrollTo(0,0);
}
$('help').onclick=()=>guide($('guide').hidden);
$('back').onclick=()=>guide(false);
chrome.runtime.onMessage.addListener((event,sender)=>{
  if(sender.id===chrome.runtime.id && event.event==='soloip-state-changed' && !busy && state?.enabled){
    void request('status');
  }
});
void request('status');
