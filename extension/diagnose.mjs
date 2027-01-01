// User-triggered probes only. No stored baseline, no direct-route comparison.
async function get(url,timeout=4500){
  const r=await fetch(url,{signal:AbortSignal.timeout(timeout),credentials:'omit',
    redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
  if(!r.ok) throw Error('offline');
  return (await r.text()).trim();
}
function ip(s){
  if(typeof s!=='string'||!s||s.length>45) return false;
  if(s.includes(':')){
    if(!/^[a-f\d:.]+$/i.test(s)) return false;
    try{return !!new URL('https://['+s+']/').hostname;}catch{return false;}
  }
  return s.split('.').length===4 && s.split('.').every(n=>/^\d{1,3}$/.test(n)&&+n<=255);
}
async function dns(){
  const id=await get('https://bash.ws/id');
  if(!/^[a-z0-9-]{1,50}$/i.test(id)) throw Error('id');
  // A random name forces resolution. TLS need not complete on the DNS-only hosts.
  await Promise.allSettled([1,2,3].map(n=>get('https://'+n+'.'+id+'.bash.ws/',2400)));
  await new Promise(resolve=>setTimeout(resolve,700));
  const rows=JSON.parse(await get('https://bash.ws/dnsleak/test/'+id+'?json=2'));
  const servers=rows.filter(r=>r.type==='dns'&&ip(r.ip)).map(r=>r.ip);
  return [...new Set(servers)].slice(0,6).join('、');
}
async function ipv6(){
  const value=await get('https://api6.ipify.org/');
  return ip(value)&&value.includes(':')?value:'';
}
async function rtc(){
  const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  let timer;
  try {
    const addresses=new Set();
    const done=new Promise(resolve=>{
      pc.onicecandidate=e=>{
        if(!e.candidate){resolve(true);return;}
        if(ip(e.candidate.address)) addresses.add(e.candidate.address);
      };
      timer=setTimeout(()=>resolve(false),5000);
    });
    pc.createDataChannel('check');
    await pc.setLocalDescription(await pc.createOffer());
    const complete=await done;
    return [...addresses].join('、')||(complete?'未观察到明文 IP（不代表无泄漏）':'');
  }finally{clearTimeout(timer);pc.close();}
}
export async function diagnose(){
  const items=await Promise.allSettled([dns(),ipv6(),rtc()]);
  return items.map((v,i)=>['DNS 解析器','IPv6 出口','WebRTC 地址'][i]+'　'+
    (v.value||'无结果，无法判断')).join('\n');
}
