const CACHE_NAME="taiwan-dark-chess-pwa-tactical-v1-20261210-peek-v1-20261211-rules-v4-20261221-coin-flat-v4-confirm-v1";
const V="tactical-v1-20261210";
const PEEK_V="peek-v1-20261211";
const GAME_V="rules-v4-20261221";
const APP_SHELL=["./","./index.html",`./style.css?v=${V}`,`./motion.css?v=${V}`,`./tactical-ai.js?v=${V}`,`./app.js?v=${V}`,`./ai-worker.js?v=${V}`,`./inspection.css?v=${PEEK_V}`,`./inspection.js?v=${PEEK_V}`,`./game-enhancements.js?v=${GAME_V}`,"./game-enhancements.css?v=confirm-v1-20261221","./manifest.webmanifest","./icon.svg","./apple-touch-icon.svg"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(APP_SHELL.map(path=>new Request(new URL(path,self.location.href),{cache:"reload"})))).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("taiwan-dark-chess-pwa-")&&k!==CACHE_NAME).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
  const req=event.request;if(req.method!=="GET"||new URL(req.url).origin!==self.location.origin)return;
  if(req.mode==="navigate"){
    // Versioned shell stays internally consistent; an updated service worker precaches the whole new version.
    event.respondWith(caches.open(CACHE_NAME).then(async cache=>(await cache.match("./index.html"))||fetch(req)));return;
  }
  event.respondWith(caches.open(CACHE_NAME).then(async cache=>{
    const hit=await cache.match(req);if(hit)return hit;
    const response=await fetch(req);if(response.ok&&APP_SHELL.some(p=>new URL(p,self.location.href).href===req.url))await cache.put(req,response.clone());return response;
  }));
});
