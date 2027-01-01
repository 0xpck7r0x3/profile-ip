import test from 'node:test';
import assert from 'node:assert/strict';
import {webProxy} from '../extension/config.mjs';
import {diagnose} from '../extension/diagnose.mjs';

test('browser-native proxy accepts only host and port',()=>{
  for(const scheme of ['http','https']){
    assert.deepEqual(webProxy({scheme,host:'Proxy.example',port:'8080',username:'example',password:'example'}),
      {scheme,host:'proxy.example',port:8080,front:0});
    assert.throws(()=>webProxy({scheme,host:'user:pass@proxy.example',port:80}));
  }
  assert.throws(()=>webProxy({scheme:'direct',host:'example.org',port:80}));
});
test('user probes report observations, never a pass on missing evidence',async t=>{
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;delete globalThis.RTCPeerConnection;});
  globalThis.fetch=async()=>{throw Error('offline');};
  assert.equal((await diagnose()).split('无法判断').length,4);
  globalThis.fetch=async (url,options)=>{
    assert.equal(options.credentials,'omit');
    if(url.endsWith('/id'))return new Response('1234');
    if(url.includes('json=2'))return Response.json([{type:'dns',ip:'192.0.2.44'}]);
    if(url.includes('ipify'))return new Response('2001:db8::20');
    return new Response('');
  };
  globalThis.RTCPeerConnection=class {
    createDataChannel(){} async createOffer(){} close(){}
    async setLocalDescription(){this.onicecandidate({candidate:{address:'203.0.113.7'}});this.onicecandidate({});}
  };
  const r=await diagnose();
  for(const v of ['192.0.2.44','2001:db8::20','203.0.113.7'])assert(r.includes(v));
});
