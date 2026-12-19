import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
const code=readFileSync(new URL('../sw.js',import.meta.url),'utf-8');
function harness({offline=false,cached=true}={}){
 let handler;const requests=[];
 const origin='https://ffjc-test.invalid';
 vm.runInNewContext(code,{
  URL,Response,
  self:{location:{origin},addEventListener(name,cb){if(name==='fetch')handler=cb;}},
  fetch(request,options){requests.push({request,options});return offline?Promise.reject(new Error('offline')):Promise.resolve(new Response('network'));},
  caches:{match:async path=>cached&&path==='/index.html'?new Response('offline shell'):undefined}
 });
 return {requests, request(path,mode='navigate',method='GET'){
  let promise;handler({request:{url:new URL(path,origin),mode,method},respondWith(p){promise=p;}});
  return promise;
 }};
}
test('offline shell is restricted to the public navigation entry points',async()=>{
 const h=harness({offline:true});
 assert.equal(await (await h.request('/')).text(),'offline shell');
 assert.equal(await (await h.request('/index.html?open=true')).text(),'offline shell');
 assert.equal(h.request('/assets/branding.png','no-cors'),undefined);
 assert.equal(h.request('/assets/admin-csv.mjs','cors'),undefined);
 assert.equal(h.request('/does-not-exist'),undefined);
 assert.equal(h.request('/','navigate','POST'),undefined);
 assert.equal(h.request('https://example.invalid/'),undefined);
});
test('administration remains network-only and is never served the shell',async()=>{
 const h=harness({offline:true});
 await assert.rejects(h.request('/admin.html'),/offline/);
 assert.equal(h.requests[0].options.cache,'no-store');
});
test('public online responses still prefer network',async()=>{
 const h=harness();
 assert.equal(await (await h.request('/')).text(),'network');
 assert.equal((await harness({offline:true,cached:false}).request('/')).type,'error');
});
