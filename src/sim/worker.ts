/// <reference lib="webworker" />
/** Runs one gmx command. mdrun can be watched and steered while it runs. */
import { reserveMemory } from "./memory";
import { Pace } from "./pace";
import { FIELD, PASSED_ON, type Files, type FromWorker, type RunDescription, type ToWorker } from "./protocol";

interface Engine {
  FS: {
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string): Uint8Array;
    mkdirTree(path: string): void;
    analyzePath(path: string): { exists: boolean };
    readdir(path: string): string[];
  };
  ENV: Record<string, string>;
  callMain(args: string[]): number | Promise<number>;
  wasmMemory: WebAssembly.Memory;
  _gmx_live_wishes(): number;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (message: FromWorker, transfer: Transferable[] = []) => scope.postMessage(message, transfer);
const fail = (error: unknown) => post({ type: "failed", message: error instanceof Error ? error.message : String(error), output: "" });
// Where nobody waits for it, a failure would leave the page waiting for ever
scope.addEventListener("unhandledrejection", (event) => fail(event.reason));

/** Lets waiting messages in; a timer would sleep for 4 ms each time. */
const { port1, port2 } = new MessageChannel();
let resumeTurn: (() => void) | null = null;
port1.onmessage = () => resumeTurn?.();
const nextTurn = () =>
  new Promise<void>((resolve) => {
    resumeTurn = resolve;
    port2.postMessage(0);
  });

let fields: Int32Array | null = null;
let wake: (() => void) | null = null;

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === "fields") {
    fields = message.fields;
    wake?.();
    return;
  }
  run(message).catch(fail);
};

async function run(job: Extract<ToWorker, { type: "run" }>): Promise<void> {
  const threaded = job.threads > 0;
  fields = job.fields;
  const lines: string[] = [];
  const print = (line: string) => {
    lines.push(line);
    if (lines.length > 4000) lines.splice(0, 2000);
  };
  const pace = new Pace();
  let engine: Engine;

  const passOn = () => {
    const from = fields!;
    const to = new Int32Array(engine.wasmMemory.buffer, engine._gmx_live_wishes(), from.length);
    for (const i of PASSED_ON) to[i] = from[i];
  };
  const waitWhilePaused = async () => {
    await nextTurn();
    while (fields![FIELD.paused] === 1 && fields![FIELD.stop] === 0) {
      pace.forget();
      await new Promise<void>((resolve) => (wake = resolve));
      wake = null;
    }
    passOn();
  };

  const live = {
    start(description: string) {
      post({ type: "start", run: JSON.parse(description) as RunDescription });
    },
    show(step: number, time: number, numAtoms: number, positionsAt: number, boxAt: number, valuesAt: number): void | Promise<void> {
      // The memory may have grown since the last picture, so the views are made anew
      const memory = engine.wasmMemory.buffer;
      const positions = new Float32Array(memory, positionsAt, 3 * numAtoms).slice();
      const box = new Float32Array(memory, boxAt, 9).slice();
      const [temperature, potential, , , , pullForce] = new Float32Array(memory, valuesAt, 6);
      post({ type: "frame", frame: { step, time, positions, box, temperature, potential, pullForce } }, [positions.buffer, box.buffer]);
      new Int32Array(memory, engine._gmx_live_wishes(), 16)[FIELD.pace] = pace.next(performance.now(), fields![FIELD.pace]);
      if (!threaded) return waitWhilePaused();
      while (Atomics.load(fields!, FIELD.paused) === 1 && Atomics.load(fields!, FIELD.stop) === 0) {
        pace.forget();
        Atomics.wait(fields!, FIELD.paused, 1, 250);
      }
      passOn();
    },
  };

  const script = `${job.base}${threaded ? "gmx-mt" : "gmx-st"}.mjs`;
  const { default: createGmx } = (await import(/* @vite-ignore */ script)) as { default: (options: object) => Promise<Engine> };
  engine = await createGmx({
    live,
    poolSize: job.threads,
    ...(threaded && { wasmMemory: reserveMemory() }),
    print,
    printErr: print,
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
      WebAssembly.instantiate(job.engine, imports).then(
        (instance) => done(instance, job.engine),
        (error: unknown) => post({ type: "failed", message: `The engine could not be started: ${String(error)}`, output: lines.join("\n") }),
      );
      return {};
    },
    preRun: [
      (module: Engine) => {
        Object.assign(module.ENV, { GMX_MAXBACKUP: "-1", GMXLIB: "/top" });
      },
    ],
  });
  const put = (root: string, files: Files) => {
    for (const [path, data] of Object.entries(files)) {
      const full = `${root}/${path}`;
      engine.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")) || "/");
      engine.FS.writeFile(full, data);
    }
  };
  put("", job.files);
  if (job.data) put("/top", job.data);
  if (fields) {
    const wishes = new Int32Array(engine.wasmMemory.buffer, engine._gmx_live_wishes(), 16);
    wishes[FIELD.paused] = 1; // here: a page is watching
    wishes[FIELD.pace] = 1;
    passOn();
  }

  let code: number;
  try {
    code = await engine.callMain(["-quiet", ...job.args]);
  } catch (error) {
    post({ type: "failed", message: `GROMACS stopped: ${error instanceof Error ? error.message : String(error)}`, output: lines.join("\n") });
    return;
  }
  const files: Files = {};
  for (const wanted of job.wanted) {
    const names = wanted.endsWith("*") ? engine.FS.readdir("/").filter((name) => name.startsWith(wanted.slice(0, -1))) : [wanted];
    for (const name of names) if (engine.FS.analyzePath(`/${name}`).exists) files[name] = engine.FS.readFile(`/${name}`);
  }
  post({ type: "done", code, output: lines.join("\n"), files });
}
