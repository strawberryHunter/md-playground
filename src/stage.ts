/** Brings a running simulation, the camera and the pointer together. Knows nothing about the rest of the page. */
import { writeGro } from "./lib/gro";
import { draw, hasSolute, WaterInFocus, type Figure, type WaterLook } from "./lib/look";
import { anchorAtoms, type Measure, type Reading } from "./lib/measure";
import { pick, type Vec3 } from "./lib/pick";
import { expand, locate, type System } from "./lib/topology";
import { boxMiddle, follow, makeWhole, recentre } from "./lib/whole";
import { around, Camera, multiply, type Quat } from "./render/camera";
import { Renderer, type Colors } from "./render/renderer";
import { Turns } from "./render/turns";
import { Command, CommandError, Killed, type Spring } from "./sim/engine";
import type { Files, Frame, RunDescription } from "./sim/protocol";
import { rgb, type Palette } from "./theme";

/** One kJ/mol/nm in piconewtons. */
export const PICONEWTON = 1.66054;

/** Strong enough to pull a molecule out, and slow enough not to shoot it through its neighbours. */
const SPRINGS: Record<"beads" | "atoms", Spring> = {
  beads: { forceConstant: 1000, maxForce: 1500, speed: 0.15 },
  atoms: { forceConstant: 2000, maxForce: 2500, speed: 1 },
};

const FROM_CHECKPOINT = ["-s", "run.tpr", "-cpi", "run.cpt", "-noappend", "-deffnm", "run"];

export interface Show {
  tpr: Uint8Array;
  /** where to go on from, instead of the start */
  checkpoint?: Uint8Array | null;
  /** topology and settings it was made from, to be saved along with it */
  sources?: Files;
  measure: (system: System) => Measure;
  water?: WaterLook;
  guest?: string;
  focus?: (system: System) => (positions: Float32Array, box: ArrayLike<number>) => number[];
  view?: { turn: number; tilt: number };
  /** nm that should fill the height of the picture; without it the whole box does, or a molecule of atoms and its surroundings */
  height?: number;
}

export interface Status {
  /** ps */
  time: number;
  /** how fast it runs; 0 while it is paused */
  nsPerDay: number;
  /** K, measured; smoothed over about a second */
  temperature: number;
  readings: Reading[];
  /** atoms or beads */
  size: number;
  coarse: boolean;
  threads: number;
}

export interface Listener {
  /** the engine has told what is in the box */
  onOpen(run: RunDescription, system: System): void;
  onStatus(status: Status): void;
  /** what is under the pointer or on the spring; force in pN */
  onHeld(held: { name: string; force: number | null; x: number; y: number } | null): void;
  onFirstPull(): void;
  /** the graphics card has been away for a while, or is back */
  onBlind(isBlind: boolean): void;
  onFailed(message: string, output: string): void;
}

interface Pull {
  atom: number;
  /** the point that is dragged stays as deep in the picture as the atom was */
  depth: Vec3;
  x: number;
  y: number;
}

export class Stage {
  readonly camera = new Camera();
  /** pixels at the edges of the picture that other things cover */
  insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private readonly renderer: Renderer;
  private readonly turns = new Turns();
  private command: Command | null = null;
  private show: Show | null = null;
  /** what earlier parts of this run have written */
  private written: Files = {};
  private system: System | null = null;
  private figure: Figure | null = null;
  private anchor: Int32Array = new Int32Array(0);
  private measure: Measure | null = null;
  private focus: { find: (positions: Float32Array, box: ArrayLike<number>) => number[]; look: WaterInFocus } | null = null;
  private frame: Frame | null = null;
  private box: Float32Array | null = null;
  /** positions as they came, whole and in the middle; and as they are shown, following softly */
  private whole = new Float32Array(0);
  private shown = new Float32Array(0);
  private offset: Vec3 = [0, 0, 0];
  private water: WaterLook | null = null;
  private colors: Colors;
  private temperature: number | null = null;
  private paused = false;
  private hidden: ReturnType<typeof setTimeout> | null = null;
  private held: { atom: number; from: number; to: number } | null = null;
  private pulling: Pull | null = null;
  /** kJ/mol/nm; the mean of the last pictures, because the spring trembles with the atom it holds */
  private smoothForce = 0;
  private turning = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  private speed = { time: 0, at: 0, nsPerDay: 0 };
  private smoothT = 0;
  private lastStatus = 0;
  private lastForce = 0;
  private animation = 0;
  private sharpness = 1;
  private slowFrames = 0;
  private lastDraw = 0;
  /** since when there has been no graphics card; 0: there is one */
  private lostAt = 0;
  private isBlind = false;
  private readonly stopListening = new AbortController();
  /** called after every picture; for recording */
  afterDraw: (() => void) | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private palette: Palette,
    private readonly listener: Listener,
  ) {
    this.renderer = new Renderer(canvas);
    this.colors = colorsOf(palette);
    this.listen();
    const loop = (now: number) => {
      this.animation = requestAnimationFrame(loop);
      this.draw(now);
    };
    this.animation = requestAnimationFrame(loop);
  }

  // ---- running

  open(show: Show): void {
    this.show = show;
    this.water = null;
    this.temperature = null;
    this.offset = [0, 0, 0];
    this.shown = new Float32Array(0);
    // Without it nothing is drawn, so the camera is not set up for the box of the scene before
    this.box = null;
    this.written = {};
    this.measure = null;
    if (show.checkpoint) this.start(FROM_CHECKPOINT, { "run.tpr": show.tpr, "run.cpt": show.checkpoint });
    else this.start(["-s", "run.tpr", "-deffnm", "run"], { "run.tpr": show.tpr });
    const view = show.view ?? { turn: 28, tilt: 12 };
    const upright = multiply(around([1, 0, 0], ((view.tilt - 90) * Math.PI) / 180), around([0, 0, 1], (view.turn * Math.PI) / 180));
    this.camera.turn = upright;
    this.camera.shift = [0, 0];
    this.fitted = false;
    this.turning = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  private fitted = false;
  /** nm of the picture's height when it shows only a part of the box */
  private closeUp: number | null = null;

  restart(): void {
    if (this.show) {
      const { temperature } = this;
      this.open(this.show);
      this.temperature = temperature;
      if (temperature !== null) this.command?.setTemperature(temperature);
    }
  }

  private start(args: string[], files: Files): void {
    this.command?.kill();
    this.frame = null;
    this.pulling = null;
    this.hold(null);
    this.speed = { time: 0, at: 0, nsPerDay: 0 };
    this.paused = false;
    const command: Command = new Command(["mdrun", ...args, "-nsteps", "-1"], files, {
      wanted: ["run*"],
      events: {
        onStart: (run) => this.command === command && this.begin(run),
        onFrame: (frame) => this.command === command && this.take(frame),
      },
    });
    this.command = command;
    command.done.catch((error: unknown) => {
      if (this.command !== command || error instanceof Killed) return;
      this.command = null;
      this.listener.onFailed(error instanceof Error ? error.message : String(error), error instanceof CommandError ? error.output : "");
    });
  }

  private begin(run: RunDescription): void {
    const system = expand(run);
    const isSame = this.system?.numAtoms === system.numAtoms && this.shown.length > 0;
    this.system = system;
    this.anchor = anchorAtoms(system);
    // Some measures remember how it was at the start
    if (!isSame || !this.measure) this.measure = this.show!.measure(system);
    this.water ??= this.show!.water ?? (hasSolute(system) ? "mist" : "solid");
    this.redraw();
    this.whole = new Float32Array(3 * this.figure!.numPoints);
    if (!isSame) this.shown = new Float32Array(0);
    this.listener.onOpen(run, system);
  }

  private redraw(): void {
    if (!this.system || !this.water) return;
    this.figure = draw(this.system, this.palette, this.water, this.show?.guest);
    this.renderer.setLook(this.figure.look);
    this.focus = this.show?.focus ? { find: this.show.focus(this.system), look: new WaterInFocus(this.system, this.figure, this.palette) } : null;
  }

  private take(frame: Frame): void {
    if (!this.system) return;
    if (!Number.isFinite(frame.positions[0])) {
      this.command?.kill();
      this.command = null;
      this.listener.onFailed("The atoms flew apart: a force became too large for the time step.", "");
      return;
    }
    const now = performance.now();
    this.frame = frame;
    this.box = frame.box;
    this.smoothT = this.smoothT === 0 ? frame.temperature : this.smoothT + 0.06 * (frame.temperature - this.smoothT);
    if (this.speed.at === 0) this.speed = { time: frame.time, at: now, nsPerDay: 0 };
    else if (now - this.speed.at > 700) {
      const nsPerDay = ((frame.time - this.speed.time) / (now - this.speed.at)) * 86_400;
      this.speed = { time: frame.time, at: now, nsPerDay: this.speed.nsPerDay === 0 ? nsPerDay : 0.5 * (nsPerDay + this.speed.nsPerDay) };
    }
    if (!this.pulling) this.offset = recentre(frame.positions, this.anchor, frame.box, this.offset, this.shown.length === 0 ? 1 : 0.02);
    makeWhole(frame.positions, frame.box, this.system, this.offset, this.whole);
    if (this.shown.length !== this.whole.length) this.shown = this.whole.slice();
    if (this.pulling) {
      this.smoothForce += 0.2 * (frame.pullForce - this.smoothForce);
      if (now - this.lastForce > 100) {
        this.lastForce = now;
        this.tellPull();
      }
    }
    if (now - this.lastStatus > 250) {
      this.lastStatus = now;
      this.tell();
    }
  }

  private tell(): void {
    const { frame, system, measure, command } = this;
    if (!frame || !system || !measure || !command) return;
    this.listener.onStatus({
      time: frame.time,
      nsPerDay: this.paused ? 0 : this.speed.nsPerDay,
      temperature: this.smoothT,
      readings: measure(this.whole, frame.box),
      size: system.numAtoms,
      coarse: system.coarse,
      threads: command.threads,
    });
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.command?.setPaused(paused);
    this.speed = { time: 0, at: 0, nsPerDay: paused ? 0 : this.speed.nsPerDay };
    this.tell();
  }

  setTemperature(temperature: number): void {
    this.temperature = temperature;
    this.command?.setTemperature(temperature);
  }

  setPalette(palette: Palette): void {
    this.palette = palette;
    this.colors = colorsOf(palette);
    this.redraw();
  }

  setWater(water: WaterLook): void {
    this.water = water;
    this.redraw();
  }

  /** Ends the run and shows nothing until the next one is opened. */
  close(): void {
    this.command?.kill();
    this.command = null;
    this.figure = null;
    this.pulling = null;
    this.hold(null);
    this.renderer.clear(this.colors);
  }

  /** Ends the run, hands over its files, and goes on from the checkpoint. */
  async collect(): Promise<Files> {
    const { command, show, temperature, paused } = this;
    if (!command || !show) throw new Error("Nothing is running.");
    const { files } = await command.stop();
    // Not the checkpoint before the last one, and no trajectory without a single picture
    for (const [name, data] of Object.entries(files)) if (data.length > 0 && !name.endsWith("_prev.cpt")) this.written[name] = data;
    const all: Files = { ...show.sources, "run.tpr": show.tpr, ...this.written };
    // A run without an end never gets to write its last positions
    if (this.frame && this.system) all["run.gro"] = new TextEncoder().encode(writeGro(`t= ${this.frame.time.toFixed(3)} ps`, this.system, this.whole, this.frame.box));
    if (this.command === command) {
      if (!files["run.cpt"]) throw new Error("GROMACS wrote no checkpoint");
      this.start(FROM_CHECKPOINT, { "run.tpr": show.tpr, "run.cpt": files["run.cpt"] });
      if (temperature !== null) this.command.setTemperature(temperature);
      if (paused) this.setPaused(true);
    }
    return all;
  }

  // ---- drawing

  private draw(now: number): void {
    // A card that was reset is usually back at once
    this.lostAt = this.renderer.isLost ? this.lostAt || now : 0;
    const isBlind = this.lostAt > 0 && now - this.lostAt > 3000;
    if (isBlind !== this.isBlind) this.listener.onBlind((this.isBlind = isBlind));
    const { canvas, camera, figure, box } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!figure || !box || width === 0 || height === 0 || this.whole.length === 0) return;
    if (this.renderer.isSoftware) {
      if (!this.turns.isDue(now, this.renderer.isDrawing)) return;
      this.turns.begin(now);
    }
    // A slow graphics card gets fewer pixels rather than fewer pictures
    const lasted = now - this.lastDraw;
    this.lastDraw = now;
    this.slowFrames = lasted > 40 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.25);
    if (this.slowFrames > 20 && this.sharpness > 0.5) {
      this.sharpness *= 0.75;
      this.slowFrames = 0;
    }
    const density = Math.min(2, Math.max(1.5, devicePixelRatio)) * (this.renderer.isSoftware ? 0.5 : this.sharpness);
    this.renderer.resize(width * density, height * density);
    camera.width = width;
    camera.height = height;
    camera.target = boxMiddle(box);
    if (!this.fitted) {
      this.fitted = true;
      const { top, right, bottom, left } = this.insets;
      this.closeUp = this.show?.height ?? this.sizeOfSolute(box);
      const size = this.closeUp ?? 1.12 * Math.hypot(Math.max(box[0], box[4]), box[8]);
      // On a narrow screen the width decides
      const free = Math.max(80, Math.min(height - top - bottom, 1.05 * (width - left - right)));
      camera.distance = (camera.distanceFor(size) * height) / free;
      const perPixel = camera.nmPerPixel(camera.distance);
      camera.shift = [((left - right) / 2) * perPixel, ((bottom - top) / 2) * perPixel];
    }
    if (this.turning && !this.paused) camera.turn = multiply(camera.turn, around([0, 0, 1], -0.0016 * Math.min(3, lasted / 16.7)) as Quat);

    // As soft as 0.4 is at 60 pictures per second, however many there are
    follow(this.shown, this.whole, box, 1 - 0.6 ** (lasted / 16.7));
    figure.fillTubes(this.shown);
    if (this.focus) {
      const extra = this.focus.look.set(this.focus.find(this.shown, box));
      if (extra) this.renderer.setExtra(extra.atoms, extra.bonds, extra.bondRadius);
    }
    let spring: { from: Vec3; to: Vec3 } | null = null;
    if (this.pulling) {
      const from = this.shownAt(this.pulling.atom);
      const to = camera.under(this.pulling.x, this.pulling.y, this.pulling.depth);
      spring = { from, to };
      this.pullTowards(this.pulling.atom, to);
    }
    this.renderer.setPositions(this.shown);
    const { closeUp } = this;
    this.renderer.draw({
      camera,
      colors: this.colors,
      box,
      hasFrame: closeUp === null && box[3] === 0 && box[6] === 0 && box[7] === 0,
      cloud: closeUp === null ? null : [0.36 * closeUp, 0.68 * closeUp],
      held: this.held ? [this.held.from, this.held.to] : null,
      spring,
    });
    this.afterDraw?.();
  }

  /** The height of a picture of what is dissolved, nm; null when that is as large as the box, or made of beads. */
  private sizeOfSolute(box: ArrayLike<number>): number | null {
    if (!this.system || this.system.coarse || this.anchor.length === 0) return null;
    const middle = boxMiddle(box);
    let reach = 0;
    for (const i of this.anchor) reach = Math.max(reach, Math.hypot(this.shown[3 * i] - middle[0], this.shown[3 * i + 1] - middle[1], this.shown[3 * i + 2] - middle[2]));
    const size = 2.1 * reach + 0.5;
    return size < 0.9 * Math.min(box[0], box[4], box[8]) * Math.SQRT2 ? size : null;
  }

  private shownAt = (atom: number): Vec3 => [this.shown[3 * atom], this.shown[3 * atom + 1], this.shown[3 * atom + 2]];

  // ---- pulling

  private pullTowards(atom: number, to: Vec3): void {
    const { box, system, command } = this;
    if (!box || !system || !command) return;
    const from: Vec3 = [this.whole[3 * atom], this.whole[3 * atom + 1], this.whole[3 * atom + 2]];
    const way = to.map((v, d) => v - from[d]);
    // Beyond half a box the nearest image would be on the other side
    const longest = 0.4 * Math.min(box[0], box[4], box[8]);
    const part = Math.min(1, longest / (Math.hypot(...way) || 1));
    command.pull(atom, way.map((v, d) => from[d] + v * part - this.offset[d]), SPRINGS[system.coarse ? "beads" : "atoms"]);
  }

  private hold(atom: number | null): void {
    if (atom === (this.held?.atom ?? null)) return;
    if (atom === null || !this.system) {
      this.held = null;
      return;
    }
    const { kind, index, molecule } = locate(this.system, atom);
    const start = this.system.moleculeStart[molecule];
    let from = start;
    let to = this.system.moleculeStart[molecule + 1];
    // Of a chain only the residue
    if (kind.type.residues.length > 1) {
      const residue = kind.type.atoms[index][2];
      from = start + kind.type.atoms.findIndex((a) => a[2] === residue);
      to = from + kind.type.atoms.filter((a) => a[2] === residue).length;
    }
    this.held = { atom, from, to };
  }

  /** What the pointer is over, in words. */
  private nameOf(atom: number): string {
    const { kind, index } = locate(this.system!, atom);
    const [residue, number] = kind.type.residues[kind.type.atoms[index][2]];
    if (kind.type.residues.length > 1) return `${residue[0]}${residue.slice(1).toLowerCase()} ${number}`;
    if (kind.role === "water") return "water";
    return kind.name;
  }

  private find(x: number, y: number, slackPixels: number): number | null {
    if (!this.figure || this.shown.length === 0) return null;
    const { origin, direction } = this.camera.ray(x, y);
    const { look } = this.figure;
    const hit = pick(origin, direction, this.shown.subarray(0, 3 * this.system!.numAtoms), this.solidRadii(look.radii), slackPixels * this.camera.nmPerPixel(1));
    return hit?.atom ?? null;
  }
  private radiiCache: { of: Float32Array; solid: Float32Array } | null = null;
  /** Radii of the atoms that can be grabbed: soft water cannot. */
  private solidRadii(radii: Float32Array): Float32Array {
    if (this.radiiCache?.of !== radii) {
      const solid = new Float32Array(this.system!.numAtoms);
      // Thin sticks are hard to hit: they count as a little thicker
      for (const atom of this.figure!.look.solid) if (atom < solid.length) solid[atom] = Math.max(radii[atom], this.system!.coarse ? 0 : 0.06);
      this.radiiCache = { of: radii, solid };
    }
    return this.radiiCache.solid;
  }

  private listen(): void {
    const { canvas, camera } = this;
    const options = { signal: this.stopListening.signal };
    const pointers = new Map<number, { x: number; y: number }>();
    let mode: "turn" | "shift" | "pull" | null = null;
    const at = (event: PointerEvent | WheelEvent): [number, number] => {
      const place = canvas.getBoundingClientRect();
      return [event.clientX - place.left, event.clientY - place.top];
    };
    const limits = () => (this.box ? [0.15 * camera.distanceFor(1), camera.distanceFor(4 * this.box[8])] : [1, 200]);

    canvas.addEventListener("pointerdown", (event) => {
      const [x, y] = at(event);
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x, y });
      this.turning = false;
      if (pointers.size === 2) {
        this.letGo();
        mode = "shift";
        return;
      }
      if (pointers.size > 2) return;
      const atom = event.button === 0 && !event.shiftKey ? this.find(x, y, event.pointerType === "touch" ? 16 : 5) : null;
      if (atom !== null) {
        mode = "pull";
        this.hold(atom);
        this.pulling = { atom, depth: this.shownAt(atom), x, y };
        this.smoothForce = 0;
        this.listener.onFirstPull();
        canvas.style.cursor = "grabbing";
      } else mode = event.button === 0 && !event.shiftKey ? "turn" : "shift";
    }, options);

    canvas.addEventListener("pointermove", (event) => {
      const [x, y] = at(event);
      const before = pointers.get(event.pointerId);
      if (!before) {
        if (event.pointerType === "touch") return;
        const atom = this.find(x, y, 4);
        this.hold(atom);
        canvas.style.cursor = atom === null ? "" : "grab";
        this.listener.onHeld(atom === null ? null : { name: this.nameOf(atom), force: null, x, y });
        return;
      }
      if (pointers.size === 2) {
        const [other] = [...pointers].filter(([id]) => id !== event.pointerId).map(([, p]) => p);
        const wide = (p: { x: number; y: number }) => Math.hypot(p.x - other.x, p.y - other.y);
        const [near, far] = limits();
        camera.zoomBy(wide(before) / Math.max(1, wide({ x, y })), near, far);
        camera.panBy((x - before.x) / 2, (y - before.y) / 2);
      } else if (mode === "turn") camera.rotateBy(x - before.x, y - before.y);
      else if (mode === "shift") camera.panBy(x - before.x, y - before.y);
      else if (mode === "pull" && this.pulling) {
        this.pulling.x = x;
        this.pulling.y = y;
        this.tellPull();
      }
      pointers.set(event.pointerId, { x, y });
    }, options);

    const up = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      if (mode === "pull") this.letGo();
      mode = pointers.size > 0 ? "turn" : null;
    };
    canvas.addEventListener("pointerup", up, options);
    canvas.addEventListener("pointercancel", up, options);
    canvas.addEventListener("pointerleave", () => {
      if (pointers.size > 0) return;
      this.hold(null);
      this.listener.onHeld(null);
    }, options);
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      const [near, far] = limits();
      camera.zoomBy(Math.exp(Math.max(-60, Math.min(60, event.deltaY)) * (event.ctrlKey ? 0.012 : 0.0028)), near, far);
    }, { ...options, passive: false });
    canvas.addEventListener("contextmenu", (event) => event.preventDefault(), options);
    canvas.addEventListener("keydown", (event) => {
      const [near, far] = limits();
      const step = 24;
      if (event.key === "ArrowLeft") camera.rotateBy(-step, 0);
      else if (event.key === "ArrowRight") camera.rotateBy(step, 0);
      else if (event.key === "ArrowUp") camera.rotateBy(0, -step);
      else if (event.key === "ArrowDown") camera.rotateBy(0, step);
      else if (event.key === "+" || event.key === "=") camera.zoomBy(0.88, near, far);
      else if (event.key === "-") camera.zoomBy(1.14, near, far);
      else return;
      this.turning = false;
      event.preventDefault();
    }, options);
    // A page left in the background goes on for a while, then stops heating the room
    document.addEventListener("visibilitychange", () => {
      if (this.hidden) clearTimeout(this.hidden);
      this.hidden = null;
      if (document.hidden) this.hidden = setTimeout(() => this.command?.setPaused(true), 10 * 60_000);
      else if (!this.paused) this.command?.setPaused(false);
    }, options);
  }

  private tellPull(): void {
    const { pulling } = this;
    if (pulling) this.listener.onHeld({ name: this.nameOf(pulling.atom), force: this.smoothForce * PICONEWTON, x: pulling.x, y: pulling.y });
  }

  private letGo(): void {
    if (!this.pulling) return;
    this.pulling = null;
    this.command?.release();
    this.hold(null);
    this.canvas.style.cursor = "";
    this.listener.onHeld(null);
  }

  destroy(): void {
    cancelAnimationFrame(this.animation);
    if (this.hidden) clearTimeout(this.hidden);
    this.stopListening.abort();
    this.command?.kill();
    this.command = null;
    this.renderer.dispose();
  }
}

function colorsOf(palette: Palette): Colors {
  return { background: rgb(palette.background), ink: rgb(palette.ink), accent: rgb(palette.accent), frame: rgb(palette.frame), dark: palette.dark };
}
