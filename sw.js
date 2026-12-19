const CACHE='fffjc-connect-v6';
const CORE=['/','/index.html','/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const key of await caches.keys()) if(key.startsWith('fffjc-connect-')&&key!==CACHE) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(e.request.method!=='GET'||url.origin!==self.location.origin)return;
  if(url.pathname==='/admin.html'){
    e.respondWith(fetch(e.request,{cache:'no-store'}));
    return;
  }
  // Only known public document navigations may receive an offline HTML shell.
  if(e.request.mode==='navigate'&&(url.pathname==='/'||url.pathname==='/index.html')){
    e.respondWith(fetch(e.request).catch(async()=>await caches.match('/index.html')||Response.error()));
  }
  // Let asset, API and unknown-route requests keep their original response type.
});
