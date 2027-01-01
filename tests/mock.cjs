'use strict';
// Isolated, loopback-only SOCKS5 and HTTP CONNECT fixtures. No real credentials or internet.
const net = require('node:net');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const origin = 'chrome-extension://pmfbddanohikmndidpeomgbeamhhlidm/';
function readFrom(socket) {
  let buf = Buffer.alloc(0);
  const iter = socket.iterator({destroyOnReturn:false});
  return async function read(n) {
    while (buf.length < n) {
      const part = await iter.next();
      if (part.done) throw Error('EOF');
      buf = Buffer.concat([buf,part.value]);
    }
    const result = buf.subarray(0,n);
    buf = buf.subarray(n); return result;
  };
}
async function fixture(handler) {
  const sockets = new Set();
  const server = net.createServer(c => {
    sockets.add(c); c.on('error',()=>{}); c.once('close',()=>sockets.delete(c));
    handler(c, readFrom(c)).catch(()=>c.destroy());
  });
  server.listen(0, '127.0.0.1'); await once(server,'listening');
  return {port:server.address().port, sockets,
          stop(){for (const s of sockets) s.destroy(); server.close();}};
}
const credentials = {username:'fixture-城',password:'D3mo:%/@字!'};
async function socks(mode='normal') {
  const logs = [], auth = [];
  let stopped = false;
  const server = await fixture(async (c,read)=>{
    if ((await read(3)).toString('hex')!=='050102') return c.end();
    if (mode === 'anonymous') return c.end(Buffer.from([5,0]));
    c.write(Buffer.from([5])); c.write(Buffer.from([2]));
    if ((await read(1))[0]!==1) return c.end();
    const u = (await read((await read(1))[0])).toString();
    const p = (await read((await read(1))[0])).toString();
    const ok = u===credentials.username && p===credentials.password && !stopped;
    auth.push(ok);
    if (!ok) return c.end(Buffer.from([1,1]));
    c.write(Buffer.from([1,0]));
    const h = await read(4);
    if(h[0]!==5||h[1]!==1||h[2]!==0) return c.end();
    const type=h[3];
    const bytes=await read(type===3?(await read(1))[0]:type===1?4:16);
    const dest=type===3?bytes.toString():bytes.toString('hex');
    const port=(await read(2)).readUInt16BE();
    logs.push({dest,port,type});
    c.write(Buffer.from([5,dest==='refused.invalid'?5:0,0,1,127,0,0,1,0,0]));
    if(mode==='web'){
      if(dest==='solo.test' && port===80) {
        let header = '';
        while(!header.endsWith('\r\n\r\n') && header.length < 8192) header += (await read(1)).toString();
        return c.end('HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nContent-Length: 14\r\n\r\nSOLOIP THROUGH');
      }
      return c.end();
    }
    for(;;) c.write(await read(1));
  });
  return {...server,logs,auth,deny(v){stopped=v},
    config:{host:'127.0.0.1',port:server.port,...credentials,front:0}};
}
async function front(s) {
  const headers=[];
  const server=await fixture(async(c,read)=>{
    let r='';while(!r.endsWith('\r\n\r\n') && r.length<8192) r+=(await read(1)).toString();
    headers.push(r);
    if(!r.startsWith('CONNECT 127.0.0.1:'+s.port+' HTTP/1.1\r\n')) return c.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const upstream=net.connect(s.port,'127.0.0.1');
    upstream.on('error',()=>c.destroy()); c.on('close',()=>upstream.destroy());
    await once(upstream,'connect');
    c.write('HTTP/1.1 200 OK\r\n\r\n');
    upstream.pipe(c);
    for(;;) upstream.write(await read(1));
  });
  return {...server,headers};
}
function openNative(data, allowed=origin) {
  const proc = spawn(join(__dirname,'..','bridge','SoloBridge.exe'), [allowed], {windowsHide:true});
  const events = [], encoded=Buffer.from(JSON.stringify(data));
  const packet=Buffer.alloc(4); packet.writeUInt32LE(encoded.length);
  const ready = new Promise((resolve,reject)=>{
    let b=Buffer.alloc(0);
    proc.once('error',reject);
    proc.once('exit',code=>reject(Error('bridge exited '+code)));
    proc.stdout.on('data',chunk=>{
      b=Buffer.concat([b,chunk]);
      while(b.length>=4 && b.length>=4+b.readUInt32LE()){
        const size=b.readUInt32LE();
        const msg=JSON.parse(b.subarray(4,size+4));
        b=b.subarray(4+size);
        events.push(msg); resolve(msg);
      }
    });
    proc.stdin.on('error',()=>{});
    proc.stdin.write(Buffer.concat([packet,encoded]));
  });
  return {proc,ready,events,close:()=>proc.stdin.end()};
}
module.exports={readFrom,fixture,socks,front,openNative,origin};
