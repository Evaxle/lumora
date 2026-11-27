import { readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const paths = (await readdir('docs', { recursive: true, withFileTypes: true }))
  .filter((e) => e.isFile() && e.name !== 'sw.js')
  .map((e) => './' + (e.parentPath + '/' + e.name).split('docs/').at(-1))
  .sort()
const hash = createHash('sha256')
for (const path of paths) hash.update(await readFile('docs/' + path.slice(2)))
const totalBytes = (
  await Promise.all(paths.map((path) => readFile('docs/' + path.slice(2))))
).reduce((size, bytes) => size + bytes.length, 0)
const version = hash.digest('hex').slice(0, 14)
await writeFile(
  'docs/sw.js',
  `const shell="lumora-shell-${version}"
const assets=${JSON.stringify(paths)}
const models="lumora-vision-0.10.32"
self.addEventListener("install",event=>event.waitUntil(caches.open(shell).then(cache=>cache.addAll(assets))))
self.addEventListener("message",event=>{if(event.data==="activate")self.skipWaiting()
if(event.data==="offline-status"&&event.ports[0])event.waitUntil(caches.open(shell).then(async cache=>{
const available=new Set((await cache.keys()).map(request=>request.url))
const ready=assets.every(path=>available.has(new URL(path,self.registration.scope).href))
if(!ready)await cache.addAll(assets)
event.ports[0].postMessage({bytes:${totalBytes},files:assets.length})
}).catch(error=>event.ports[0].postMessage({error:error.message})))})
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>(key.startsWith("lumora-shell-")||key==="lumora-v1")&&key!==shell).map(key=>caches.delete(key)))).then(()=>self.clients.claim())))
self.addEventListener("fetch",event=>{
const req=event.request,u=new URL(req.url)
if(req.method!=="GET")return
if(u.origin==="https://cdn.jsdelivr.net"&&u.pathname.startsWith("/npm/@mediapipe/tasks-vision@0.10.32/wasm/")||u.origin==="https://storage.googleapis.com"&&u.pathname.startsWith("/mediapipe-models/")){
event.respondWith(caches.open(models).then(async cache=>{const hit=await cache.match(req);if(hit)return hit;const response=await fetch(req);if(response.ok||response.type==="opaque")await cache.put(req,response.clone());return response}));return}
if(!req.url.startsWith(self.registration.scope))return
event.respondWith(caches.open(shell).then(async cache=>await cache.match(req.mode==="navigate"?new URL("./index.html",self.registration.scope).href:req)||fetch(req)))
})
`,
)
