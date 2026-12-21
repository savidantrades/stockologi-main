// Small results that only change with the weekly refresh (sector ranks, directory counts), kept in the
// colo cache so a crawler walking 1,264 ticker pages does not recount the same sector on every one.
const TTL = 6 * 3600;

export async function cached({ env, waitUntil }, name, produce) {
  let cache, key;
  try {
    cache = caches.default;
    const v = String(env.CF_PAGES_COMMIT_SHA || 'dev').slice(0, 12);
    key = new Request(`https://stockologi.com/__q/${encodeURIComponent(name)}?v=${v}`);
    const hit = await cache.match(key);
    if (hit) return await hit.json();
  } catch { cache = null; }

  const data = await produce();
  if (cache) {
    waitUntil(cache.put(key, new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${TTL}` },
    })).catch(() => {}));
  }
  return data;
}
