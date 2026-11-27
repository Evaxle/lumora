const shell="lumora-shell-1e1678b4f66828"
const assets=["./.nojekyll","./assets/analyze.worker-DFw5fvcV.js","./assets/assistant-COkAJSdf.js","./assets/browser-DJSxuIRC.js","./assets/capture-enhance-BLllh66T.js","./assets/editor-g3RHKvOP.js","./assets/enhance-Dh7gEhvi.js","./assets/index-8-en-Qwg.js","./assets/index-ZmWY21lW.css","./assets/inference-D0JNngGf.js","./assets/jobs-BeRcBSyw.js","./assets/live.worker-kO9LX1_M.js","./assets/metadata-La-S03ng.js","./assets/models-CO5Jqn17.js","./assets/motion.worker-STFrduy9.js","./assets/night-BQu52Lrv.js","./assets/night.worker-BKiueWb6.js","./assets/packs-HpJKUc3J.js","./assets/project-ui-Cg2tkgDv.js","./assets/record-pfTdKyFq.js","./assets/sr.worker-UkA4zRKv.js","./assets/suggest-DFJYLdv9.js","./assets/timeline-render-DbH0W37Y.js","./assets/vision.worker-D5EvihEh.js","./assets/window-clean-CIgoj1Qm.js","./assets/window.worker-B43W5sia.js","./icon-180.png","./icon-192.png","./icon-512.png","./icon-maskable.png","./index.html","./licenses/Mediabunny.txt","./licenses/UpscalerJS.txt","./licenses/fflate.txt","./licenses/mediapipe.txt","./licenses/mp4-muxer.txt","./licenses/piexifjs.txt","./manifest.webmanifest"]
const models="lumora-vision-0.10.32"
self.addEventListener("install",event=>event.waitUntil(caches.open(shell).then(cache=>cache.addAll(assets))))
self.addEventListener("message",event=>{if(event.data==="activate")self.skipWaiting()
if(event.data==="offline-status"&&event.ports[0])event.waitUntil(caches.open(shell).then(async cache=>{
const available=new Set((await cache.keys()).map(request=>request.url))
const ready=assets.every(path=>available.has(new URL(path,self.registration.scope).href))
if(!ready)await cache.addAll(assets)
event.ports[0].postMessage({bytes:2451904,files:assets.length})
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
