const ASSET_CACHE_NAME = 'strike6-assets-v1';

const arrayBufferMemoryCache = new Map<string, Promise<ArrayBuffer>>();

/**
 * Fetches binary game assets (.glb, .mp3) once and caches them in both
 * memory (singleton promise) and the persistent browser Cache Storage API
 * so repeat visits, map switches, and rematches work instantly offline.
 */
export function fetchCachedAssetBuffer(url: string): Promise<ArrayBuffer> {
  const existing = arrayBufferMemoryCache.get(url);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<ArrayBuffer> => {
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(ASSET_CACHE_NAME);
        const cached = await cache.match(url);
        if (cached && cached.ok) {
          return await cached.arrayBuffer();
        }
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} loading ${url}`);
        }
        cache.put(url, response.clone()).catch(() => {
          // Ignore quota errors gracefully
        });
        return await response.arrayBuffer();
      } catch {
        // Fallback to standard fetch when Cache Storage is blocked
      }
    }

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} loading ${url}`);
    }
    return await response.arrayBuffer();
  })();

  promise.catch(() => {
    arrayBufferMemoryCache.delete(url);
  });
  arrayBufferMemoryCache.set(url, promise);
  return promise;
}
