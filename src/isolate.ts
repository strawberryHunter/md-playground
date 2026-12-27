const KEY = "reloaded-for-threads";

/**
 * Threads need shared memory, which a page only gets when its server sends two headers. GitHub Pages cannot, so a
 * service worker (public/isolate.js) adds them; that takes one reload on the first visit.
 * Gives true when the page is about to reload. When it does not work, the engine without threads is still there.
 */
export async function isolate(): Promise<boolean> {
  if (globalThis.crossOriginIsolated || !globalThis.isSecureContext || !("serviceWorker" in navigator)) return false;
  try {
    // Once, not for ever
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 10_000) return false;
    await navigator.serviceWorker.register(new URL("isolate.js", document.baseURI));
    await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => setTimeout(() => reject(new Error("it did not start within 4 seconds")), 4000))]);
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch (error) {
    console.warn("There will be no threads, because the service worker does not work here:", error);
    return false;
  }
  location.reload();
  return true;
}
