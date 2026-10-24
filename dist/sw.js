// Generated from every production asset. Update only on explicit user request.
const PREFIX='cookd-assets:'+self.registration.scope+':';
const CACHE=PREFIX+"bcb83baabac6e28b";
const URLS=["assets/index-BRRPlBYp.js","assets/index-BqaOKEuS.css","icon.svg","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-512.png","icons/maskable-512.png","index.html","manifest.webmanifest"].map(p=>new URL(p,self.registration.scope).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(URLS);})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{await Promise.all((await caches.keys()).filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)));await self.clients.claim();})()));
self.addEventListener('message',event=>{
 if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting();
 if(event.data?.type==='CHECK_CACHE')event.waitUntil((async()=>{const cache=await caches.open(CACHE);const ready=(await Promise.all(URLS.map(url=>cache.match(url)))).every(Boolean);event.ports[0]?.postMessage({ready,version:"bcb83baabac6e28b"});})());
});
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET')return;
 const url=new URL(event.request.url);if(url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope))return;
 event.respondWith((async()=>{const cache=await caches.open(CACHE);if(event.request.mode==='navigate'){const shell=await cache.match(new URL('index.html',self.registration.scope).href);if(shell)return shell;}const cached=await cache.match(event.request,{ignoreSearch:true});return cached||fetch(event.request);})());
});
