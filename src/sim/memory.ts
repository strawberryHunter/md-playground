const PAGE = 65536; // bytes
export const MOST = 65536; // pages: 4 GB, all that WebAssembly can address
const LEAST = 4096; // pages: 256 MB
const AT_THE_START = 1024; // pages: 64 MB, as the engine was linked

const shared = (maximum: number) => new WebAssembly.Memory({ initial: AT_THE_START, maximum, shared: true });

/**
 * Memory for the engine with threads. Shared memory has to be given its largest size at once,
 * and a phone may refuse to set aside 4 GB, so after each refusal half as much is asked for.
 */
export function reserveMemory(make: (maximum: number) => WebAssembly.Memory = shared): WebAssembly.Memory {
  for (let maximum = MOST; ; maximum /= 2) {
    try {
      return make(maximum);
    } catch (error) {
      if (maximum <= LEAST) throw new Error(`The browser does not even give the engine ${(maximum * PAGE) / 2 ** 20} MB of memory: ${String(error)}`);
    }
  }
}
