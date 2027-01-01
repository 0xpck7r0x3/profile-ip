// Parse only local form input. Errors must never echo a pasted secret.
export const messages = Object.freeze({
  ACCESS:'SOCKS5 需要网站授权才能响应本机代理认证。请重连并允许，或使用 HTTP / HTTPS。',
  UPDATE:'请关闭旧版代理，并重新运行新版 Install.cmd。',
  EXPIRED:'会话已结束。请编辑并重新输入密码，或关闭代理恢复原网络。',

  INPUT:'请检查服务器地址、端口、用户名和密码。',
  FORMAT:'格式不正确。可填 主机:端口:用户名:密码，或 socks5://用户:密码@主机:端口。',
  HOST:'地址只填 IP 或域名，不含协议和端口。IPv6 可以带方括号。',
  PORT:'端口应为 1 到 65535 之间的整数。',
  LENGTH:'用户名和密码各需 1 至 255 个 UTF-8 字节，不能含换行符。',
  FRONT_PORT:'请填写本机 HTTP 或混合端口，范围为 1 到 65535。',
  FRONT:'本机前置连接失败。请核对 Clash 的 HTTP 或混合端口和路由。',
  UPSTREAM:'无法连接 SOCKS5。请核对地址、端口和网络，必要时启用本机前置。',
  AUTH:'SOCKS5 认证失败，请核对用户名、密码和代理有效期。',
  METHOD:'服务器未接受 SOCKS5 用户名密码认证，请确认协议与端口。',
  VAULT:'无法读写本机加密配置。请在原 Windows 用户下重试或重新填写。',
  MISSING:'未连接到本地转接程序。请在解压目录运行 Install.cmd，然后重试。',
  BRIDGE:'本地转接未就绪，请检查安装目录或重新运行 Install.cmd。',
  LOST:'本机转接中断，已保留代理设置。请重连或关闭代理。',
  CONTROL:'代理被其他扩展或浏览器策略控制。请检查 chrome://extensions 和浏览器策略。',
  PRIVACY:'无法应用 WebRTC 限制。请检查是否有其他扩展或策略控制隐私设置。',
  SET:'未能应用代理设置，请检查其他代理扩展和浏览器策略。',
  CHECK:'出口检测失败。请重试，或检查服务商是否允许访问 www.cloudflare.com。',
  SAVE:'无法保存到当前个人资料，请检查 Chrome 存储空间。',
  BUSY:'操作暂未完成。请稍后关闭并重新打开面板。',
  OFF:'请先开启本资料的代理。'
});
export function message(code) {
  return Object.hasOwn(messages,code) ? messages[code] : '操作失败，请重新打开扩展面板。';
}
function bad(code) {throw new Error(code);}
function checkedPort(s,code) {
  const t=String(s??'').trim();
  if(!/^\d{1,5}$/.test(t) || +t<1 || +t>65535) bad(code);
  return +t;
}
function hostname(name) {
  const raw=String(name??'').trim();
  if(raw.includes(':')) {
    const ip=raw.replace(/^\[([^\]]+)\]$/,'$1');
    if(!/^[a-f0-9:.]+$/i.test(ip)) bad('HOST');
    try{return new URL('http://['+ip+']/').hostname.slice(1,-1);}
    catch{bad('HOST');}
  }
  if(!raw || raw.length>253 || !raw.split('.').every(part=>/^[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?$/i.test(part))) bad('HOST');
  if(/^[0-9.]+$/.test(raw) && (raw.split('.').length!==4 || raw.split('.').some(n=> +n>255 || (n.length>1 && n[0]==='0')))) bad('HOST');
  return raw.toLowerCase();
}
export function normalize(input) {
  const host=hostname(input.host);
  const port=checkedPort(input.port,'PORT');
  const username=input.username,password=input.password;
  for(const text of [username,password]){
    if(typeof text!=='string' || !text || /[\r\n\0]/.test(text) || new TextEncoder().encode(text).length>255) bad('LENGTH');
  }
  let front=0;
  if(input.front!==0 && input.front!=='' && input.front!=null) front=checkedPort(input.front,'FRONT_PORT');
  return {host,port,username,password,front};
}
export function parseLine(line) {
  const raw=String(line).replace(/[\r\n]+$/,'').trimStart();
  if(!raw || /[\r\n\0]/.test(raw)) bad('FORMAT');
  const scheme=/^socks5:\/\//i.test(raw);
  if(!scheme && /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) bad('FORMAT');
  const data=raw.replace(/^socks5:\/\//i,'');
  const colon=/^(\[[^\]]+\]|[^:@\s]+):(\d+):([^:]+):(.+)$/.exec(data);
  const at=/^([^:]+):(.+)@(\[[^\]]+\]|[^:@\s]+):(\d+)\/?$/.exec(data);
  if(!scheme && colon) return normalize({host:colon[1],port:colon[2],username:colon[3],password:colon[4]});
  if(!at) bad('FORMAT');
  let [,username,password,host,port]=at;
  if(scheme) {
    try {username=decodeURIComponent(username);password=decodeURIComponent(password);}
    catch{bad('FORMAT');}
  }
  return normalize({host,port,username,password});
}
export function displayHost(host,port) {
  return (host.includes(':')?'['+host+']':host)+':'+port;
}

export function webProxy(input){
  if(!['http','https'].includes(input.scheme)) bad('INPUT');
  return {scheme:input.scheme,host:hostname(input.host),port:checkedPort(input.port,'PORT'),front:0};
}
