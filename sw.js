// Keeps Eevie's games working with no internet.
// If you ever change the icons or manifest, bump this version so devices refresh them.
const CACHE = "eevie-v2-christmas";

const CORE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];
const FONT_CSS = "https://fonts.googleapis.com/css2?family=Grandstander:wght@600;800;900&display=swap";

// Grab the font stylesheet and its font files during install, so even the very first offline launch looks right.
async function cacheFonts(cache){
  try{
    const res = await fetch(FONT_CSS);
    if (!res.ok) return;
    await cache.put(FONT_CSS, res.clone());
    const css = await res.text();
    const urls = [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com[^)]+)\)/g)].map(m => m[1]);
    await Promise.all(urls.map(u => fetch(u, { mode: "cors" }).then(r => r.ok ? cache.put(u, r) : null).catch(() => null)));
  }catch(e){ /* no font offline just means the fallback rounded font is used */ }
}

// Daddy's voice recordings are optional: save whichever ones exist, skip the rest.
async function warmVoice(bases, exts){
  const cache = await caches.open(CACHE);
  for (const base of bases || []){
    for (const ext of exts || []){
      const url = new URL(base + ext, self.registration.scope).href;
      try{
        const res = await fetch(url, { cache: "no-cache" });
        if (res.ok){ await cache.put(url, res); break; }
        if (res.status === 404) await cache.delete(url);
      }catch(e){ return; } // offline: try again next launch
    }
  }
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // "reload" skips the browser's HTTP cache so the new version is what gets saved.
    await cache.addAll(CORE.map(u => new Request(u, { cache: "reload" })));
    await cacheFonts(cache);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith("eevie-") && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  const d = event.data || {};
  if (d.type === "warm-voice") event.waitUntil(warmVoice(d.bases, d.exts));
});

function withTimeout(ms, promise){
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // The page itself: try the network briefly so your edits show up, otherwise use the saved copy.
  if (req.mode === "navigate"){
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try{
        const res = await withTimeout(3000, fetch(req));
        if (res.ok) cache.put("./index.html", res.clone());
        return res;
      }catch(e){
        return (await cache.match("./index.html")) || (await cache.match("./")) || Response.error();
      }
    })());
    return;
  }

  // Voice recordings: play the saved copy right away, and check for a newer one in the background.
  if (url.origin === self.location.origin && url.pathname.includes("/voice/")){
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(url.href);
      const network = fetch(req).then(res => {
        if (res.ok) cache.put(url.href, res.clone());
        else if (res.status === 404) cache.delete(url.href);
        return res;
      }).catch(() => null);
      if (hit){ event.waitUntil(network); return hit; }
      return (await network) || new Response("", { status: 504 });
    })());
    return;
  }

  // Icons, manifest and other files from the site: saved copy first, network as backup.
  if (url.origin === self.location.origin){
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  // Google Fonts: saved copy first, refresh in the background when online.
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com"){
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req, { ignoreVary: true });
      const network = fetch(req).then(res => { if (res.ok || res.type === "opaque") cache.put(req, res.clone()); return res; }).catch(() => null);
      if (hit){ event.waitUntil(network); return hit; }
      return (await network) || Response.error();
    })());
  }
});
