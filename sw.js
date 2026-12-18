// Project-scoped caches. Keep the self-contained homepage and the current
// campaign assets separate from the much larger collection of possible prints.
const base = self.registration.scope;
const prefix = base + 'drip-';
// Bump the media version (or change an asset URL) when replacing image bytes.
const home = prefix+'home-wish10', art = prefix+'art-1', prints = prefix+'prints-1';
const limits = { [art]:100, [prints]:120 };

self.addEventListener('install', e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', e=>e.waitUntil((async()=>{
  for(const key of await caches.keys()){
    if(key.startsWith(prefix) && ![home,art,prints].includes(key))await caches.delete(key);
  }
  await self.clients.claim();
})()));

function bucket(url){
  if(!url.startsWith(base))return;
  const path=url.slice(base.length).split(/[?#]/)[0];
  if(!path || path==='index.html')return home;
  if(/^assets\/(?:fusions\/|items\/|atelier\/thumbs\/[^/]+\+).*\.webp$/.test(path))return prints;
  if(/^assets\/(atelier\/.+\.webp|music\/\w+\.mp3)$/.test(path) ||
     /^data\/[\w-]+\.js$/.test(path))return art;
}
async function store(cache,group,url,response){
  if(response.status!==200 || response.type!=='basic')return;
  if(group===home){
    // Never replace a working offline page with an error page or partial build.
    const text=await response.clone().text();
    if(!text.trimEnd().endsWith('<!-- drip:complete -->\n</body>\n</html>'))return;
    await cache.put(base,response);
  } else {
    await cache.put(url,response);
    const keys=await cache.keys();
    for(let i=0;i<keys.length-limits[group];i++)await cache.delete(keys[i]);
  }
}
async function serve(event,group){
  const request=event.request, url=request.url;
  let cache,hit;
  try{
    cache=await caches.open(group);
    hit=await cache.match(group===home?base:url);
  }catch{ return fetch(request) }
  if(group!==home && hit)return hit;
  // A new ?v= link always obtains the published build. Ordinary visits
  // paint from disk and check for a fresh complete page in the background.
  const version=new URL(url).searchParams.get('v');
  const reuse=hit && request.cache!=='reload' &&
    (!version || (hit.url && new URL(hit.url).searchParams.get('v')===version));
  const update=fetch(request,group===home?{cache:'no-cache'}:{}).then(response=>{
    if(!response.ok && hit)return hit;
    const copy=reuse?response:response.clone();
    event.waitUntil(store(cache,group,url,copy).catch(()=>{}));
    return response;
  });
  if(reuse){
    event.waitUntil(update.catch(()=>{}));
    return hit;
  }
  return update.catch(error=>{if(hit)return hit;throw error});
}
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET' || req.headers.has('range'))return;
  const group=bucket(req.url);
  if(group && (group!==home || req.mode==='navigate'))event.respondWith(serve(event,group));
});

self.addEventListener('message',event=>{
  if(event.data?.type!=='import' || !event.source?.url?.startsWith(base))return;
  event.waitUntil(Promise.all([...new Set(event.data.urls)].map(async url=>{
    const group=bucket(url);
    if(!group)return;
    try{
      const cache=await caches.open(group);
      if(await cache.match(group===home?base:url))return;
      const res=await fetch(url,{mode:'same-origin',cache:'only-if-cached'});
      await store(cache,group,url,res);
    }catch{ /* If a resource was evicted, the next normal request fills it. */ }
  })));
});
