/** Loads the engine and runs gmx commands, watched or not. */
import { FIELD, freshFields, type Files, type Frame, type FromWorker, type RunDescription, type ToWorker } from "./protocol";
import { atomsIn } from "./tpr";

const BASE = () => new URL("engine/", document.baseURI).href;

/** Threads need shared memory, which a page only gets when it is isolated from other sites. */
export const canShareMemory = (): boolean => globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";
/** Without threads the engine has to pause in the middle of a step to hear the page: JavaScript Promise Integration. */
export const canSuspend = (): boolean => typeof WebAssembly === "object" && "Suspending" in WebAssembly;

/**
 * Four threads were the fastest for 3,000 to 6,000 atoms, where more only wait for each other; six for 10,000 and eight
 * for 19,000. But no more than half of the cores: the other half is slower ones, or not real ones, and the threads on
 * those hold up all others.
 */
export function defaultThreads(cores: number, shared: boolean, atoms: number): number {
  if (!shared) return 0;
  if (cores < 4) return Math.max(1, cores - 1);
  return Math.max(4, Math.min(2 * Math.round(atoms / 3200), 8, Math.floor(cores / 2)));
}

/** The engine is stored gzipped, because not every server compresses WebAssembly. */
export async function unzip(data: ArrayBuffer): Promise<ArrayBuffer> {
  const start = new Uint8Array(data, 0, Math.min(2, data.byteLength));
  // A server may have unpacked it on the way
  if (start[0] !== 0x1f || start[1] !== 0x8b) return data;
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

export async function download(url: string, onProgress?: (fraction: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} could not be loaded (${response.status})`);
  const total = Number(response.headers.get("content-length"));
  if (!onProgress || !response.body || !total) return response.arrayBuffer();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (const reader = response.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    onProgress(Math.min(1, size / total));
  }
  return new Blob(parts).arrayBuffer();
}

const modules = new Map<string, Promise<WebAssembly.Module>>();

export function loadEngine(threaded: boolean, onProgress?: (fraction: number) => void): Promise<WebAssembly.Module> {
  const name = threaded ? "gmx-mt" : "gmx-st";
  let module = modules.get(name);
  if (!module) {
    module = download(`${BASE()}${name}.wasm.gz`, onProgress)
      .then(unzip)
      .then((bytes) => WebAssembly.compile(bytes));
    // A failed download must not be remembered
    module.catch(() => modules.delete(name));
    modules.set(name, module);
  }
  return module;
}

/** The last thing GROMACS said about why it stopped, without the frame around it. */
export function reason(output: string): string {
  const lines = output.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    // The kinds of errors in errorcodes.cpp of GROMACS
    if (!/^(Fatal error|Out of memory|File not found|System I\/O error|Error in user input|Inconsistency in user input|Requested tolerance cannot be achieved|Simulation instability detected|Feature not implemented|Invalid value|Invalid call|Internal error|API error|Range checking error|Communication|Modular simulator error|MD module setup error|Unknown error)[^:]*:\s*$/.test(lines[i])) continue;
    const text: string[] = [];
    for (const line of lines.slice(i + 1)) {
      if (/^For more information|^-{10,}|^\s*$/.test(line)) {
        if (text.length > 0) break;
        continue;
      }
      text.push(line.trim());
    }
    return text.join(" ");
  }
  return "";
}

/** Whether the box is too small to be shared out among so many threads. */
export const tooManyThreads = (output: string): boolean => /no domain decomposition for|too small to split|number of ranks you selected|is smaller than the minimum cell size/i.test(output);

export interface Events {
  onStart?(run: RunDescription): void;
  onFrame?(frame: Frame): void;
}

export interface Outcome {
  output: string;
  files: Files;
  threads: number;
}

/** A gmx command under way. */
export class Command {
  readonly done: Promise<Outcome>;
  /** in use at the moment; 0: the engine without threads */
  threads = 0;
  private worker: Worker | null = null;
  private readonly shared = canShareMemory();
  private readonly fields: Int32Array;
  private readonly floats: Float32Array;
  private abandon: (error: Error) => void = () => {};

  constructor(
    private readonly args: string[],
    private readonly files: Files,
    private readonly options: { wanted?: string[]; events?: Events; threads?: number; data?: Files } = {},
  ) {
    this.fields = freshFields(this.shared);
    this.floats = new Float32Array(this.fields.buffer);
    this.done = this.runWithFewerAndFewerThreads();
    // Whoever started it handles the failure; an ended page must not see it as unhandled
    this.done.catch(() => {});
  }

  private async runWithFewerAndFewerThreads(): Promise<Outcome> {
    if (!this.shared && !canSuspend()) throw new Error("This browser can run neither of the two engines: it gives the page no shared memory and has no JavaScript Promise Integration. Chrome, Edge, Firefox and Safari in a normal window work.");
    const engine = await loadEngine(this.shared);
    const isMdrun = this.args[0] === "mdrun";
    const [, tpr] = Object.entries(this.files).find(([name]) => name.endsWith(".tpr")) ?? [];
    for (let threads = this.options.threads ?? defaultThreads(navigator.hardwareConcurrency || 2, this.shared, isMdrun && tpr ? atomsIn(tpr) : 0); ; threads--) {
      this.threads = isMdrun ? threads : this.shared ? 1 : 0;
      const { code, output, files } = await this.attempt(engine, this.threads);
      // mdrun ends with 2 when it was asked to stop
      if (code === 0 || (code === 2 && this.fields[FIELD.stop] === 1)) return { output, files, threads };
      if (isMdrun && threads > 1 && tooManyThreads(output)) continue;
      throw new CommandError(reason(output) || `gmx ${this.args[0]} ended with code ${code}`, output);
    }
  }

  private attempt(engine: WebAssembly.Module, threads: number): Promise<{ code: number; output: string; files: Files }> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      const end = () => {
        worker.terminate();
        if (this.worker === worker) this.worker = null;
      };
      this.abandon = (error) => {
        end();
        reject(error);
      };
      // A script that cannot be loaded is reported without words, and one of a thread as "[object Event]"
      worker.onerror = (event) => this.abandon(new Error(`The engine worker failed: ${!event.message || event.message.includes("[object") ? "a part of it could not be loaded" : event.message}`));
      worker.onmessage = (event: MessageEvent<FromWorker>) => {
        const message = event.data;
        try {
          if (message.type === "frame") this.options.events?.onFrame?.(message.frame);
          else if (message.type === "start") this.options.events?.onStart?.(message.run);
          else if (message.type === "failed") this.abandon(new CommandError(reason(message.output) || message.message, message.output));
          else {
            end();
            resolve(message);
          }
        } catch (error) {
          // The page cannot show this run
          this.abandon(error instanceof Error ? error : new Error(String(error)));
        }
      };
      const isMdrun = this.args[0] === "mdrun";
      const job: ToWorker = {
        type: "run",
        args: isMdrun && this.shared ? [...this.args, "-ntmpi", String(threads)] : this.args,
        files: this.files,
        wanted: this.options.wanted ?? [],
        engine,
        base: BASE(),
        threads,
        fields: this.options.events ? this.fields : null,
        data: this.options.data,
      };
      worker.postMessage(job);
    });
  }

  private changed(): void {
    if (this.shared) Atomics.notify(this.fields, FIELD.paused);
    else this.worker?.postMessage({ type: "fields", fields: this.fields } satisfies ToWorker);
  }

  /** K; null: as the run input file says */
  setTemperature(temperature: number | null): void {
    this.floats[FIELD.temperature] = temperature ?? -1;
    this.changed();
  }

  /** Ties a spring to an atom; its far end moves to a point (nm), not faster than the speed (nm/ps). */
  pull(atom: number, to: ArrayLike<number>, spring: Spring): void {
    this.floats.set([to[0], to[1], to[2], spring.forceConstant, spring.maxForce, spring.speed], FIELD.pullTo);
    this.fields[FIELD.pulledAtom] = atom;
    this.changed();
  }

  release(): void {
    this.fields[FIELD.pulledAtom] = -1;
    this.changed();
  }

  setPaused(paused: boolean): void {
    if (this.shared) Atomics.store(this.fields, FIELD.paused, paused ? 1 : 0);
    else this.fields[FIELD.paused] = paused ? 1 : 0;
    this.changed();
  }

  /** Ends the run properly, so that it can be continued from its checkpoint. */
  stop(): Promise<Outcome> {
    if (this.shared) Atomics.store(this.fields, FIELD.stop, 1);
    else this.fields[FIELD.stop] = 1;
    this.changed();
    return this.done;
  }

  /** Ends it at once; nothing is kept. */
  kill(): void {
    this.abandon(new Killed());
  }
}

export interface Spring {
  /** kJ/mol/nm^2 */
  forceConstant: number;
  /** kJ/mol/nm */
  maxForce: number;
  /** nm/ps */
  speed: number;
}

/** GROMACS refused or stopped; `output` is everything it said. */
export class CommandError extends Error {
  constructor(
    message: string,
    readonly output: string,
  ) {
    super(message);
    this.name = "CommandError";
  }
}

/** The page has ended the command itself. */
export class Killed extends Error {
  constructor() {
    super("ended by the page");
    this.name = "Killed";
  }
}
