import { describe, expect, it } from "vitest";
import { MOST, reserveMemory } from "./memory";

describe("reserveMemory", () => {
  /** A browser that sets aside no more than so many pages. */
  const browser = (limit: number) => {
    const asked: number[] = [];
    const make = (maximum: number) => {
      asked.push(maximum);
      if (maximum > limit) throw new RangeError("Out of memory");
      return new WebAssembly.Memory({ initial: 1, maximum });
    };
    return { asked, make };
  };

  it("takes 4 GB where it can have them", () => {
    const { asked, make } = browser(MOST);
    expect(reserveMemory(make)).toBeInstanceOf(WebAssembly.Memory);
    expect(asked).toEqual([65536]);
  });

  it("asks for half as much after each refusal", () => {
    const { asked, make } = browser(16384);
    reserveMemory(make);
    expect(asked).toEqual([65536, 32768, 16384]);
  });

  it("gives up below 256 MB and says why", () => {
    const { asked, make } = browser(100);
    expect(() => reserveMemory(make)).toThrow("The browser does not even give the engine 256 MB of memory: RangeError: Out of memory");
    expect(asked).toEqual([65536, 32768, 16384, 8192, 4096]);
  });

  it("makes shared memory that starts with what the engine was linked with", () => {
    const memory = reserveMemory();
    expect(memory.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(memory.buffer.byteLength).toBe(64 * 2 ** 20);
  });
});
