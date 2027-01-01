'use strict';
// Isolated test runner. Use node 22+, playwright-core and Chrome for Testing.
// The real extension is loaded first. The second test uses an isolated copy
// with only the Windows registration / native port transport replaced by
// a harness that relays the same messages to the actual .NET executable.
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {socks,fixture,openNative,origin}=require('./mock.cjs');
const assert=require('node:assert/strict');
const work=fs.mkdtempSync(path.join(process.env.TEMP||process.cwd(),'soloip-'));
const src=path.join(__dirname,'..','extension');
const dst=path.join(work,'extension');
const capture=process.env.SOLOIP_TEST_IMAGES;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ctx,ui,sw,fake,direct,latest,disconnected=0;
let directRequests=0;
const openPipes=new Map();
const adapter=String.raw`
const mailbox = new Map();
let sequence = 0;
globalThis.testResponse = (id, msg) => mailbox.get(id)?.(msg);
const testQueue=[];
let ready=false;
function deliver(id, obj){
  if(ready) console.info('solo-native-test '+JSON.stringify({id,obj}));
  else testQueue.push([id,obj]);
}
globalThis.startTestPipe=()=>{ready=true;for(const [id,obj] of testQueue) deliver(id,obj);};
const shim = {
  sendNativeMessage: (name,obj)=>new Promise(resolve=>{
    const id=++sequence;
    mailbox.set(id,v=>{mailbox.delete(id);resolve(v);});
    deliver(id,obj);
  }),
  connectNative(name) {
    const id=++sequence;
    let onMessage,onDisconnect;
    mailbox.set(id,v=>{
      if(v===null) {mailbox.delete(id);onDisconnect?.();}
      else onMessage?.(v);
    });
    return {
      onDisconnect:{addListener:f=>onDisconnect=f},
      onMessage:{addListener:f=>onMessage=f},
      postMessage:obj=>deliver(id,obj),
      disconnect:()=>{mailbox.delete(id);deliver(id,{op:'close'});}
    };
  }
};
`;
async function relayMessage(id,obj) {
  if(obj.op==='close'){openPipes.get(id)?.close();return;}
  const w=sw;
  const post=m=>w.evaluate(([id,m])=>globalThis.testResponse(id,m),[id,m]).catch(()=>{});
  const native=openNative(obj);
  if(obj.op!=='ping') openPipes.set(id,native);
  native.proc.on('exit',()=>{openPipes.delete(id);disconnected++;void post(null);});
  try{
    const reply=await native.ready;
    if(reply?.ticket) latest=native;
    await post(reply);
  }catch{await post(null);}
}
async function launch(ext,profile,shim=false) {
  ctx=await chromium.launchPersistentContext(path.join(work,profile),{
    channel:'chromium',headless:true,viewport:{width:332,height:600},deviceScaleFactor:1,
    args:['--disable-background-networking','--no-first-run','--disable-default-apps',
      '--disable-extensions-except='+ext,'--load-extension='+ext,
      '--host-resolver-rules=MAP solo.test 127.0.0.1:'+direct.port+', EXCLUDE 127.0.0.1, EXCLUDE 127.77.*, MAP * ~NOTFOUND']
  });
  ctx.setDefaultTimeout(6000);
  // Only the test copy has a shim. Keep it offline and use mock credentials.
  ctx.on('console',msg=>{
    const text=msg.text();
    if(shim && text.startsWith('solo-native-test ')){
      const {id,obj}=JSON.parse(text.slice(17));
      void relayMessage(id,obj);
    }else if(msg.type()==='error')console.warn('Chrome:',text.slice(0,140));
  });
  ctx.on('weberror',e=>console.error('JS',e.error().message));
  sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:10000});
  console.log('worker',sw.url());
  assert.equal(sw.url(),origin+'worker.js');
  if(shim) await sw.evaluate(()=>globalThis.startTestPipe());
  ui=await ctx.newPage();await reopen();
}
async function reopen(){
  await ui.goto(origin+'popup.html');
  await ui.locator('#panel:not([inert])').waitFor();
  console.log('state:',await ui.locator('#label').textContent(),await ui.locator('#notice').textContent());
}
async function screenshot(name) {
  const size=await ui.evaluate(()=>({w:document.body.scrollWidth,h:document.body.getBoundingClientRect().height}));
  console.log(name,size);
  assert.equal(size.w,332);
  if(capture) await ui.screenshot({path:path.join(capture,name+'.png'),clip:{x:0,y:0,width:size.w,height:Math.ceil(size.h)}});
}
async function close(){
  await ctx?.close();
  ctx=null;
  for(const proc of openPipes.values()) proc.close();
  openPipes.clear();
}
async function flow(){
  direct=await fixture(async c=>{directRequests++;c.end('HTTP/1.1 200 OK\r\nContent-Length: 6\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nDIRECT');});
  fake=await socks('web');
  await launch(src,'original');
  await screenshot('unregistered');
  await ui.selectOption('#scheme','http');
  await ui.fill('#host','127.0.0.1');await ui.fill('#port',String(direct.port));
  await ui.click('#save');await ui.locator('#summary').waitFor();
  assert.equal((await sw.evaluate(()=>chrome.proxy.settings.get({}))).value.rules.singleProxy.scheme,'http');
  await ui.click('#power');await ui.locator('#panel:not([inert])').waitFor();
  await ui.click('#edit');await ui.selectOption('#scheme','https');await ui.click('#save');
  await ui.locator('#summary').waitFor();
  assert.equal((await sw.evaluate(()=>chrome.proxy.settings.get({}))).value.rules.singleProxy.scheme,'https');
  console.log('HTTP and HTTPS modes without native host passed');
  await close();
  fs.cpSync(src,dst,{recursive:true});
  const file=path.join(dst,'manifest.json');
  const manifest=JSON.parse(fs.readFileSync(file));
  manifest.host_permissions=['<all_urls>'];delete manifest.optional_host_permissions;
  fs.writeFileSync(file,JSON.stringify(manifest));
  const code=path.join(dst,'worker.js');
  fs.writeFileSync(code,adapter+fs.readFileSync(code,'utf8')
      .replaceAll('chrome.runtime.connectNative','shim.connectNative')
      .replaceAll('chrome.runtime.sendNativeMessage','shim.sendNativeMessage'));
  await launch(dst,'integration',true);
  await screenshot('setup');
  await ctx.addCookies([{name:'login_test',value:'fictional_session',url:'http://solo.test/',expires:Date.now()/1000+3600}]);
  await ui.uncheck('#temporary');
  const auth=fake.config;
  const fill=pass=>ui.locator('#line').fill([auth.host,auth.port,auth.username,pass].join(':'));
  const submit=async()=>{await ui.locator('#save').click();await ui.locator('#panel:not([inert])').waitFor();};
  await fill('wrong');await submit();
  assert.match(await ui.locator('#notice').textContent(),/认证失败/);
  await fill(auth.password);await submit();
  const settings=await sw.evaluate(async()=>({
    proxy:await chrome.proxy.settings.get({incognito:false}),
    rtc:await chrome.privacy.network.webRTCIPHandlingPolicy.get({incognito:false}),
    prediction:await chrome.privacy.network.networkPredictionEnabled.get({incognito:false})}));
  console.log('settings',settings,await ui.locator('#notice').textContent());
  await screenshot('enabled');
  assert.equal(settings.proxy.levelOfControl,'controlled_by_this_extension');
  assert.equal(settings.rtc.value,'disable_non_proxied_udp');
  assert.equal(settings.prediction.value,false);
  assert.equal(await ui.locator('#notice').isVisible(),false);
  const raw=JSON.stringify(await sw.evaluate(()=>chrome.storage.local.get(null)));
  assert(!raw.includes(auth.password) && !raw.includes(auth.username));
  let tab=await ctx.newPage();
  await tab.goto('http://solo.test/one');
  assert.equal(await tab.locator('body').innerText(),'SOLOIP THROUGH');
  assert(fake.logs.some(x=>x.dest==='solo.test' && x.port===80));
  assert.equal(directRequests,0);
  console.log('Chrome forwarded the web request');
  const originalNetwork=async (c)=>{
    const other=await c.newPage();
    await other.goto('http://solo.test/direct');
    assert.equal(await other.locator('body').innerText(),'DIRECT');
    await other.close();
  };
  const otherProfile=await chromium.launchPersistentContext(path.join(work,'other-profile'),{
    channel:'chromium',headless:true,
    args:['--disable-background-networking','--no-first-run','--disable-extensions-except='+src,'--load-extension='+src,
      '--host-resolver-rules=MAP solo.test 127.0.0.1:'+direct.port+', EXCLUDE 127.0.0.1, MAP * ~NOTFOUND']
  });
  try{
    await originalNetwork(otherProfile);
    await tab.goto('http://solo.test/still-proxied');
    assert.equal(await tab.locator('body').innerText(),'SOLOIP THROUGH');
    assert.equal((await otherProfile.cookies('http://solo.test/')).length,0);
    console.log('Other profile with the same extension remains on its original network.');
  }finally{await otherProfile.close();}
  const privateWindow=await ctx.browser().newContext();
  try{await originalNetwork(privateWindow);console.log('Separate incognito context remained direct.');}
  finally{await privateWindow.close();}
  directRequests=0;
  await ui.locator('#check').click();
  await ui.locator('#panel:not([inert])').waitFor({timeout:15000});
  assert(fake.logs.some(x=>x.dest==='www.cloudflare.com' && x.port===443));
  assert.match(await ui.locator('#notice').textContent(),/出口检测失败/);
  console.log('IP check attempted HTTPS through SOCKS5. Offline endpoint correctly rejected.');
  await sw.evaluate(()=>{
    const original=globalThis.fetch;
    globalThis.fetch=async()=>{globalThis.fetch=original;return new Response('ip=203.0.113.64\nloc=US\n');};
  });
  await ui.locator('#check').click();await ui.locator('#panel:not([inert])').waitFor();
  assert.equal(await ui.locator('#headline').textContent(),'203.0.113.64');
  await screenshot('checked-mock');
  await close();
  await launch(dst,'integration',true);
  assert.equal(await ui.locator('#label').textContent(),'代理已开启');
  tab=await ctx.newPage();await tab.goto('http://solo.test/restarted');
  assert.equal(await tab.locator('body').innerText(),'SOLOIP THROUGH');
  assert.equal((await ctx.cookies('http://solo.test/')).find(x=>x.name==='login_test')?.value,'fictional_session');
  console.log('Successful restart with stored configuration and test cookie');
  await ui.locator('#edit').click();await ui.locator('#import').click();await fill('wrong');await submit();
  assert.match(await ui.locator('#notice').textContent(),/认证失败/);
  await tab.goto('http://solo.test/two');
  assert.equal(await tab.locator('body').innerText(),'SOLOIP THROUGH');
  await ui.locator('#cancel').click();
  const current=latest;
  const ended=once(current.proc,'exit');current.close();await ended;await sleep(130);
  await ui.getByText('代理异常',{exact:true}).waitFor();await screenshot('dropped');
  assert.equal(await ui.locator('#label').textContent(),'代理异常');
  await assert.rejects(tab.goto('http://solo.test/offline',{timeout:5000}));
  assert.equal(directRequests,0);
  console.log('Blocked on bridge failure');
  await ui.locator('#retry').click();await ui.locator('#panel:not([inert])').waitFor();
  await tab.goto('http://solo.test/three');
  assert.equal(await tab.locator('body').innerText(),'SOLOIP THROUGH');
  await ui.locator('#power').click();await ui.locator('#panel:not([inert])').waitFor();
  assert.notEqual((await sw.evaluate(()=>chrome.proxy.settings.get({}))).levelOfControl,'controlled_by_this_extension');
  assert.notEqual((await sw.evaluate(()=>chrome.privacy.network.webRTCIPHandlingPolicy.get({}))).levelOfControl,'controlled_by_this_extension');
  await tab.goto('http://solo.test/restored');assert.equal(await tab.locator('body').innerText(),'DIRECT');
  assert.equal((await ctx.cookies('http://solo.test/')).find(x=>x.name==='login_test')?.value,'fictional_session');
  await ui.locator('#erase').click();await ui.locator('#remove').click();
  await ui.locator('#editor').waitFor();
  assert.equal((await sw.evaluate(()=>chrome.storage.local.get('profile'))).profile.server,null);
  await ui.check('#temporary');await fill(auth.password);await submit();
  const disk=await sw.evaluate(()=>chrome.storage.local.get(null));
  assert(disk.profile.server.temporary);
  assert(!('ticket' in disk.profile.server));
  assert((await sw.evaluate(()=>chrome.storage.session.get(null))).sessionTicket);
  await ui.click('#power');await ui.locator('#editor').waitFor();
  assert(!(await sw.evaluate(()=>chrome.storage.session.get(null))).sessionTicket);
  console.log('Session-only mode and logout cleanup passed. PASS.');
}
flow().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{
  await close();fake?.stop();direct?.stop();
  if(work.startsWith(path.resolve(process.env.TEMP||process.cwd())+path.sep+'soloip-'))
    fs.rmSync(work,{recursive:true,force:true,maxRetries:3,retryDelay:100});
});
