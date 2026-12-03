// Lưu giao diện để mở được app khi mất mạng. Không lưu phản hồi API.
const CACHE = "ventix-staff";
const PAGE = "/staff/";

/** Lưu trang mới nhất cùng các file nó cần, bỏ bản cũ. */
async function update() {
  const page = await fetch(PAGE, { cache: "no-cache" });
  if (!page.ok) throw new Error(`HTTP ${page.status}`);
  const html = await page.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/staff\/[^"]+)"/g)].map((match) => match[1]);
  const cache = await caches.open(CACHE);
  await cache.addAll(files);
  await cache.put(PAGE, page);
  const keep = new Set([PAGE, ...files]);
  for (const request of await cache.keys()) {
    if (!keep.has(new URL(request.url).pathname)) await cache.delete(request);
  }
}

self.addEventListener("install", (event) => event.waitUntil(update()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.mode === "navigate") {
    // Có mạng thì lấy bản mới và cập nhật bản lưu; mất mạng thì mở bản đã lưu.
    event.respondWith(fetch(request).catch(() => caches.match(PAGE)));
    event.waitUntil(update().catch(() => undefined));
  } else if (request.url.startsWith(`${self.location.origin}${PAGE}`)) {
    event.respondWith(caches.match(request).then((saved) => saved ?? fetch(request)));
  }
});
