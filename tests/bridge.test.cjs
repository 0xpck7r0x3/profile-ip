'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once}=require('node:events');
const {connect}=require('node:net');
const {socks,front,readFrom,openNative}=require('./mock.cjs');

async function tunnel(r, addr, cmd=1, status=0) {
  const c=connect(r.port,r.ip);c.on('error',()=>{});await once(c,'connect');
  const read=readFrom(c);
  try{
    const target=addr[0]===3?Buffer.from(addr.slice(2)).toString():addr[0]===1?'192.0.2.5':'[::1]';
    const secret=Buffer.from('profile:'+r.secret).toString('base64');
    c.write('CONNECT '+target+':443 HTTP/1.1\r\n'+(cmd===1?'Proxy-Authorization: Basic '+secret+'\r\n':'')+'\r\n');
    let line='';
    while(!line.endsWith('\r\n\r\n')) line+=(await read(1)).toString();
    assert.equal(+line.split(' ')[1],cmd!==1?407:status?502:200);
    if(status===0){
      const msg=Buffer.from('hello, 浏览器!'); c.write(msg);assert.deepEqual(await read(msg.length),msg);
    }
  }finally{c.destroy();}
}
const name=s=>[3,s.length,...Buffer.from(s)];
test('Native pipe, SOCKS5, local hop, vault and lifecycle',{timeout:40000},async t=>{
  const s=await socks(),f=await front(s), anon=await socks('anonymous');
  const active=[];
  t.after(()=>{ for (const a of active) a.close(); f.stop();s.stop();anon.stop();});
  function call(data,origin){const n=openNative(data,origin);active.push(n);return n;}
  const open=config=>call({op:'open',config}).ready;
  await t.test('reject unrelated origin', async()=>await assert.rejects(call({op:'ping'},'chrome-extension://other/').ready));
  await t.test('native handshake',async()=>assert.equal((await call({op:'ping'}).ready).version,2));
  await t.test('bad password, downgrade, invalid host, length and front rejection',async()=>{
    assert.equal((await open({...s.config,password:'wrong'})).error,'AUTH');
    assert.equal((await open(anon.config)).error,'METHOD');
    assert.equal((await open({...s.config,host:'host\r\nx'})).error,'INPUT');
    assert.equal((await open({...s.config,username:'中'.repeat(86)})).error,'INPUT');
    assert.equal((await open({...s.config,port:1,front:f.port})).error,'FRONT');
  });
  const main=call({op:'open',config:s.config});
  const r=await main.ready;
  assert.equal(r.ok,true,JSON.stringify(r));
  await t.test('sealed credentials and loopback-only listener',async()=>{
    assert.match(r.ip,/^127\./);
    for (const a of [s.config.username,s.config.password]) {
      assert.equal(JSON.stringify(r).includes(a),false);
      assert.equal(Buffer.from(r.ticket,'base64').includes(Buffer.from(a)),false);
    }
  });
  await t.test('unrelated local process rejected before proxy login',async()=>{
    const before=s.auth.length;
    await tunnel(r,name('unauthorized.invalid'),3,7);
    await assert.rejects(tunnel({...r,secret:'wrong'},name('unauthorized.invalid')),/407/);
    assert.equal(s.auth.length,before);
  });
  await t.test('domain, IPv4 and IPv6 carried without target DNS resolution',async()=>{
    await Promise.all([tunnel(r,name('domain.invalid')),tunnel(r,[1,192,0,2,5]),tunnel(r,[4,...Array(15).fill(0),1])]);
    assert.deepEqual(s.logs.map(l=>l.type).sort(),[1,3,4]);
    assert.ok(s.logs.some(l=>l.dest==='domain.invalid' && l.port===443));
    await tunnel(r,name('refused.invalid'),1,5);
    await tunnel(r,name('udp.invalid'),3,7);
  });
  await t.test('encrypted restore on independent endpoint, tamper rejection',async()=>{
    const again=await call({op:'resume',ticket:r.ticket}).ready;
    assert.notEqual(again.ip+':'+again.port,r.ip+':'+r.port);
    await tunnel(again,name('again.invalid'));
    assert.equal((await call({op:'resume',ticket:'bad'+r.ticket}).ready).error,'VAULT');
  });
  await t.test('HTTP CONNECT hop routes only to the proxy, no credentials in headers',async()=>{
    const via=await open({...s.config,front:f.port});
    assert.equal(via.ok,true,JSON.stringify(via));
    await tunnel(via,name('via.invalid'));
    assert.ok(f.headers.at(-1).startsWith('CONNECT 127.0.0.1:'+s.port+' HTTP/1.1'));
    assert.ok(f.headers.every(h=> !/Authorization|fixture|D3mo/i.test(h)));
  });
  await t.test('revoked credentials fail closed, then recover',async()=>{
    s.deny(true);await tunnel(r,name('block.invalid'),1,1);s.deny(false);
    await tunnel(r,name('recover.invalid'));
    assert.equal(s.logs.find(l=>l.dest==='block.invalid'),undefined);
    assert.ok(main.events.some(m=>m.status==='AUTH'));
  });
  await t.test('no listening port after the browser disconnects',async()=>{
    const exit=once(main.proc,'exit');main.close();await exit;
    await assert.rejects(once(connect(r.port,r.ip),'connect'));
  });
});
