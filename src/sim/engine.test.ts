import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Command, defaultThreads, reason, tooManyThreads, unzip } from "./engine";
import { FIELD, freshFields } from "./protocol";

describe("defaultThreads", () => {
  it("takes four for a small box, and fewer where there are fewer cores", () => {
    expect([1, 2, 3, 4, 8, 14].map((cores) => defaultThreads(cores, true, 2816))).toEqual([1, 1, 2, 4, 4, 4]);
  });
  it("takes more for a large one, up to half of the cores", () => {
    expect([5917, 9709, 18_889, 90_000].map((atoms) => defaultThreads(16, true, atoms))).toEqual([4, 6, 8, 8]);
    expect([2, 4, 8, 14].map((cores) => defaultThreads(cores, true, 90_000))).toEqual([1, 4, 4, 7]);
  });
  it("is 0, the build without threads, without shared memory", () => expect(defaultThreads(14, false, 90_000)).toBe(0));
});

describe("unzip", () => {
  const text = new TextEncoder().encode("\0asm engine");
  const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  it("unpacks", async () => expect(new Uint8Array(await unzip(buffer(new Uint8Array(gzipSync(text)))))).toEqual(text));
  it("leaves alone what the server has unpacked already", async () => expect(new Uint8Array(await unzip(buffer(text)))).toEqual(text));
});

describe("reason", () => {
  it("finds what GROMACS says between its frames", () => {
    const output = `Reading file run.tpr, VERSION 2026.4 (single precision)

-------------------------------------------------------
Program:     gmx mdrun, version 2026.4
Source file: src/gromacs/domdec/domdec.cpp (line 2314)

Fatal error:
There is no domain decomposition for 4 ranks that is compatible with the given
box and a minimum cell size of 1.38 nm
Change the number of ranks or mdrun option -rdd or -dds

For more information and tips for troubleshooting, please check the GROMACS
website at https://manual.gromacs.org/current/user-guide/run-time-errors.html
-------------------------------------------------------`;
    expect(reason(output)).toBe("There is no domain decomposition for 4 ranks that is compatible with the given box and a minimum cell size of 1.38 nm Change the number of ranks or mdrun option -rdd or -dds");
    expect(tooManyThreads(output)).toBe(true);
  });
  it("knows the other kinds of errors", () => {
    const output = "-------\nFunction:    std::filesystem::path gmx::DataFileFinder::findFile()\n\nSystem I/O error:\nLibrary file 'residuetypes.dat' not found in current dir nor in your GMXLIB\npath nor in the default directories.\n\nFor more information and";
    expect(reason(output)).toBe("Library file 'residuetypes.dat' not found in current dir nor in your GMXLIB path nor in the default directories.");
    expect(reason("Range checking error (possible bug):\nVariable ci has value -9.")).toBe("Variable ci has value -9.");
  });
  it("says nothing when there was no error", () => {
    expect(reason("starting mdrun 'membrane'\n5000 steps, 100.0 ps.")).toBe("");
    expect(tooManyThreads("Fatal error:\nNo molecules were defined in the system")).toBe(false);
  });
});

describe("freshFields", () => {
  it("pulls nothing and leaves the temperature as it is", () => {
    const fields = freshFields(false);
    expect(fields[FIELD.pulledAtom]).toBe(-1);
    expect(new Float32Array(fields.buffer)[FIELD.temperature]).toBe(-1);
    expect(fields[FIELD.paused]).toBe(0);
  });
});

describe("Command", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("ends with the error of a page that cannot show the run", async () => {
    const terminate = vi.fn();
    class Worker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      terminate = terminate;
      postMessage() {
        queueMicrotask(() => this.onmessage!({ data: { type: "start", run: {} } }));
      }
    }
    const smallestModule = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
    vi.stubGlobal("Worker", Worker);
    vi.stubGlobal("document", { baseURI: "http://localhost/" });
    vi.stubGlobal("crossOriginIsolated", true);
    vi.stubGlobal("fetch", async () => new Response(smallestModule));
    const command = new Command(["mdrun"], {}, {
      events: {
        onStart() {
          throw new Error("this cannot be drawn");
        },
      },
    });
    await expect(command.done).rejects.toThrow("this cannot be drawn");
    expect(terminate).toHaveBeenCalledOnce();
  });
});
