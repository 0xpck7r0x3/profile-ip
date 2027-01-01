import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize,parseLine,displayHost} from '../extension/config.mjs';
test('import formats keep secrets intact',()=>{
  const cfg={host:'us.example',port:8080,username:'demo',password:'p:a@#%/+!',front:0};
  assert.deepEqual(parseLine('us.example:8080:demo:p:a@#%/+!'),cfg);
  assert.deepEqual(parseLine('demo:p:a@#%/+!@us.example:8080'),cfg);
  assert.deepEqual(parseLine('socks5://demo:p%3Aa%40%23%25%2F%2B!@us.example:8080'),cfg);
  assert.equal(parseLine('us.example:8080:demo:x ').password,'x ');
  assert.equal(parseLine('[2001:db8::1]:8080:demo:ok').host,'2001:db8::1');
  assert.equal(displayHost('::1',8080),'[::1]:8080');
});
test('validation rejects ambiguous host, control chars, wrong protocol and invalid ports',()=>{
  const cfg=parseLine('192.0.2.4:1234:demo:p');
  for(const host of ['google.com/?q=1','bad x','a\n.com','127.0.0.999','0.0.0.01','test@1','bad:ipv6']) {
    assert.throws(()=>normalize({...cfg,host}));
  }
  for(const port of [0,-1,65536,'1.5','0xff','1e3']) assert.throws(()=>normalize({...cfg,port}));
  assert.throws(()=>normalize({...cfg,password:'字'.repeat(86)}));
  assert.throws(()=>normalize({...cfg,front:'-1'}));
  assert.throws(()=>parseLine('socks5://u:p%0a@proxy.example:1234'));
  assert.throws(()=>parseLine('http://u:p@proxy.example:1234'));
  assert.throws(()=>parseLine('socks5://u:p@proxy.example:1234/path'));
});
