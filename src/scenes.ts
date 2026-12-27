/** The scenes that come with the page. Their input files and the script that builds them are in scenes/. */
import type { WaterLook } from "./lib/look";
import { anchorAtoms, clumping, entering, folding, iceLeft, insideTube, linedUp, together, wetTails, type Measure } from "./lib/measure";
import { backbones, type System } from "./lib/topology";

/** Marks on the thermometer, K. */
export type Mark = [number, string];

export interface SceneInfo {
  id: string;
  /** in the list */
  name: string;
  title: string;
  text: string;
  /** K, ends of the thermometer; without them they lie around the temperature of the run */
  range?: [number, number];
  marks: Mark[];
  water?: WaterLook;
  /** name of the molecules to look at; the others turn pale */
  guest?: string;
  measure(system: System): Measure;
  /** oxygens of water molecules to draw as real ones */
  focus?(system: System): (positions: Float32Array, box: ArrayLike<number>) => number[];
  /** how the camera looks at it first: turned about the upright axis, then tilted, degrees */
  view?: { turn: number; tilt: number };
  /** nm that should fill the height of the picture; without it the whole box does, and its edges are drawn */
  height?: number;
}

export const BEADS: SceneInfo[] = [
  {
    id: "membrane",
    name: "Membrane",
    title: "A membrane builds itself",
    text: "128 lipids start at random in water. Their oily tails hide from it, and in a minute or two they stand side by side.",
    range: [250, 450],
    marks: [[310, "body"], [373, "water boils"]],
    water: "mist",
    measure: (system) => together(linedUp(system), wetTails(system, "Tails touching water")),
  },
  {
    id: "oil",
    name: "Oil and water",
    title: "Oil leaves the water",
    text: "140 dodecane molecules start mixed into water. Droplets form, meet and merge until one is left.",
    range: [250, 450],
    marks: [[310, "body"], [373, "water boils"]],
    water: "mist",
    measure: (system) => together(clumping(system, "Droplets"), wetTails(system, "Oil touching water")),
  },
  {
    id: "enter",
    name: "Into a membrane",
    title: "Molecules slip into a membrane",
    text: "12 ethylnaphthalenes start in the water. Nothing pushes them; count how many find their way in.",
    range: [280, 450],
    marks: [[310, "body"], [373, "water boils"]],
    water: "mist",
    guest: "ENAPH",
    measure: (system) => entering(system, "ENAPH"),
  },
];

export const ATOMS: SceneInfo[] = [
  {
    id: "ice",
    name: "Ice",
    title: "Melt the ice",
    text: "576 water molecules, frozen at 240 K. Push the thermometer well past the melting point and watch the hexagons go.",
    range: [200, 450],
    marks: [[270, "ice melts"], [373, "water boils"]],
    water: "solid",
    measure: iceLeft,
    view: { turn: 0, tilt: 90 },
    height: 4.2,
  },
  {
    id: "nanotube",
    name: "Nanotube",
    title: "Water walks into a nanotube",
    text: "The carbon tube starts empty. About five water molecules find their way in and line up, one behind the other.",
    range: [250, 450],
    marks: [[273, "water freezes"], [310, "body"], [373, "water boils"]],
    water: "mist",
    measure: (system) => insideTube(system).measure,
    focus: (system) => insideTube(system).atoms,
    view: { turn: 20, tilt: 12 },
    height: 2.7,
  },
  {
    id: "protein",
    name: "Protein",
    title: "Pull a protein apart",
    text: "Trp-cage, 20 amino acids in salt water. Grab an end and unfold it, or heat it until it lets go.",
    range: [280, 600],
    marks: [[310, "body"], [373, "water boils"]],
    water: "mist",
    measure: folding,
    height: 3.4,
  },
];

/** Ends of the thermometer around the temperature of a run, K. */
export const rangeAround = (temperature: number): [number, number] => [Math.max(50, Math.min(250, Math.floor((temperature - 50) / 50) * 50)), Math.max(450, Math.ceil((temperature + 100) / 50) * 50)];

/** For files of your own: what can be counted depends on what is in them. */
export function anyMeasure(system: System): Measure {
  if (system.kinds.some((kind) => backbones(kind.type, system.coarse).length > 0 && !system.coarse)) return folding(system);
  const solute = system.kinds.filter((kind) => kind.role === "other").reduce((sum, kind) => sum + kind.count, 0);
  if (system.coarse && solute > 1 && anchorAtoms(system).length > 0) return together(clumping(system, "Clumps"), wetTails(system, "Oily beads touching water"));
  return () => [];
}

export const isBeads = (scene: SceneInfo): boolean => BEADS.includes(scene);
