import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isolate } from "./isolate";

const stored = new Map<string, string>();
const reload = vi.fn();
const register = vi.fn(async (_script: URL) => ({}));

beforeEach(() => {
  stored.clear();
  vi.stubGlobal("crossOriginIsolated", false);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", { serviceWorker: { register, ready: Promise.resolve({}) } });
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  vi.stubGlobal("document", { baseURI: "https://example.org/box/?a=1#ice" });
  vi.stubGlobal("location", { reload });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("isolate", () => {
  it("installs the service worker next to the page and reloads once", async () => {
    expect(await isolate()).toBe(true);
    expect(String(register.mock.calls[0][0])).toBe("https://example.org/box/isolate.js");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(await isolate()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it("does nothing where the server sends the headers", async () => {
    vi.stubGlobal("crossOriginIsolated", true);
    expect(await isolate()).toBe(false);
    expect(register).not.toHaveBeenCalled();
  });
  it("goes on without threads, and says so, when service workers are not allowed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    register.mockRejectedValueOnce(new Error("The operation is insecure"));
    expect(await isolate()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
