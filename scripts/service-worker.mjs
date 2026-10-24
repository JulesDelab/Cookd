import { readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../dist/", import.meta.url));
async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((e) =>
        e.isDirectory()
          ? files(path.join(dir, e.name))
          : [path.join(dir, e.name)],
      ),
    )
  ).flat();
}
const assets = (await files(root)).filter((f) => !f.endsWith("sw.js")).sort();
const hash = createHash("sha256");
for (const file of assets) hash.update(await readFile(file));
const version = hash.digest("hex").slice(0, 16),
  urls = assets.map((f) => path.relative(root, f).replaceAll("\\", "/"));
await writeFile(
  path.join(root, "sw.js"),
  `// Generated from every production asset. Update only on explicit user request.
const PREFIX='cookd-assets:'+self.registration.scope+':';
const CACHE=PREFIX+${JSON.stringify(version)};
const URLS=${JSON.stringify(urls)}.map(p=>new URL(p,self.registration.scope).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(URLS);})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{await Promise.all((await caches.keys()).filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)));await self.clients.claim();})()));
self.addEventListener('message',event=>{
 if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting();
 if(event.data?.type==='CHECK_CACHE')event.waitUntil((async()=>{const cache=await caches.open(CACHE);const ready=(await Promise.all(URLS.map(url=>cache.match(url)))).every(Boolean);event.ports[0]?.postMessage({ready,version:${JSON.stringify(version)}});})());
});
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET')return;
 const url=new URL(event.request.url);if(url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope))return;
 event.respondWith((async()=>{const cache=await caches.open(CACHE);if(event.request.mode==='navigate'){const shell=await cache.match(new URL('index.html',self.registration.scope).href);if(shell)return shell;}const cached=await cache.match(event.request,{ignoreSearch:true});return cached||fetch(event.request);})());
});
`,
);
console.log(`Offline build ${version}: ${urls.length} assets precached.`);
