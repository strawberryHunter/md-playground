/** Decides how every atom is drawn. */
import type { Look, Rgb } from "../render/renderer";
import { rgb, type Palette } from "../theme";
import { backbones, beadRadius, familyOf, vdwRadius, type Kind, type System } from "./topology";

export type WaterLook = "mist" | "solid" | "hidden";

export interface Figure {
  look: Look;
  /** points after the atoms: the tubes along the backbones */
  numPoints: number;
  /** computes those points from the atoms; `points` holds the atoms first */
  fillTubes(points: Float32Array): void;
}

/** Points of a tube between two backbone atoms. */
const SAMPLES = 6;

export function elementColor(element: number, palette: Palette): string {
  if (element === 1) return palette.hydrogen;
  if (element === 6) return palette.carbon;
  if (element === 7) return palette.nitrogen;
  if (element === 8) return palette.oxygen;
  if (element === 15) return palette.phosphorus;
  if (element === 16) return palette.sulfur;
  if ([9, 17, 35, 53].includes(element)) return palette.halogen;
  return palette.metal;
}

/** A color between those of a scale; `part` from 0 to 1. */
export function between(scale: Rgb[], part: number): Rgb {
  const place = Math.max(0, Math.min(1, part)) * (scale.length - 1);
  const i = Math.min(scale.length - 2, Math.floor(place));
  return [0, 1, 2].map((d) => scale[i][d] + (place - i) * (scale[i + 1][d] - scale[i][d])) as Rgb;
}

/** Whether there is anything to look at besides water. */
export const hasSolute = (system: System): boolean => system.kinds.some((kind) => kind.role !== "water");

interface AtomLook {
  color: Rgb;
  radius: number;
  /** drawn as a sphere */
  solid: boolean;
}

function lookOfKind(kind: Kind, system: System, palette: Palette, water: WaterLook): { atoms: AtomLook[]; bondRadius: number; chains: number[][] } {
  const { type } = kind;
  if (kind.role === "water" && water !== "solid") {
    // One soft disc per molecule: on the bead, or on the oxygen
    const middle = system.coarse ? 0 : type.atoms.findIndex(([, , , , mass]) => mass > 10);
    return { atoms: type.atoms.map((_, i) => ({ color: rgb(palette.water), radius: i === middle && water === "mist" ? (system.coarse ? 0.2 : 0.055) : 0, solid: false })), bondRadius: 0, chains: [] };
  }
  if (system.coarse) return { atoms: type.atoms.map(([, bead]) => ({ color: rgb(palette.families[familyOf(bead)]), radius: beadRadius(bead), solid: true })), bondRadius: 0.08, chains: [] };

  const chains = backbones(type, false);
  const chainColors = palette.chain.map(rgb);
  const elements = system.element.subarray(kind.first, kind.first + kind.size);
  const bonded = type.bonds.length > 0;
  const atoms = type.atoms.map(([, , residue], i): AtomLook => {
    const element = elements[i];
    const own = rgb(elementColor(element, palette));
    const color = chains.length > 0 && element === 6 ? between(chainColors, residue / Math.max(1, type.residues.length - 1)) : own;
    if (!bonded) return { color, radius: 0.45 * vdwRadius(element), solid: element > 0 };
    if (kind.role === "water") return { color, radius: element === 8 ? 0.06 : element === 1 ? 0.034 : 0, solid: element > 0 };
    return { color, radius: element === 1 ? 0.028 : 0.042, solid: element > 0 };
  });
  return { atoms, bondRadius: kind.role === "water" ? 0.022 : 0.042, chains };
}

/** `guest` names the molecules to look at: everything else that is not water turns pale. */
export function draw(system: System, palette: Palette, water: WaterLook, guest?: string): Figure {
  const n = system.numAtoms;
  const looks = system.kinds.map((kind) => lookOfKind(kind, system, palette, water));
  const pale = rgb(palette.pale);
  if (guest !== undefined) looks.forEach(({ atoms }, k) => system.kinds[k].role !== "water" && system.kinds[k].name !== guest && atoms.forEach((atom) => (atom.color = between([atom.color, pale], 0.72))));
  const tubes: { atoms: number[]; first: number; colors: Rgb[] }[] = [];
  let numPoints = n;
  system.kinds.forEach((kind, k) => {
    for (let m = 0; m < kind.count; m++)
      for (const chain of looks[k].chains) {
        const start = kind.first + m * kind.size;
        tubes.push({ atoms: chain.map((i) => start + i), first: numPoints, colors: chain.map((i) => between(palette.chain.map(rgb), kind.type.atoms[i][2] / Math.max(1, kind.type.residues.length - 1))) });
        numPoints += (chain.length - 1) * SAMPLES + 1;
      }
  });

  const colors = new Float32Array(3 * numPoints);
  const radii = new Float32Array(numPoints);
  const solid: number[] = [];
  const mist: number[] = [];
  const bonds: number[] = [];
  const bondRadii: number[] = [];
  system.kinds.forEach((kind, k) => {
    const { atoms, bondRadius } = looks[k];
    for (let m = 0; m < kind.count; m++) {
      const start = kind.first + m * kind.size;
      atoms.forEach((atom, i) => {
        colors.set(atom.color, 3 * (start + i));
        radii[start + i] = atom.radius;
        if (atom.radius > 0) (atom.solid ? solid : mist).push(start + i);
      });
      for (let b = 0; b < kind.type.bonds.length; b += 2) {
        const [i, j] = [kind.type.bonds[b], kind.type.bonds[b + 1]];
        if (!atoms[i].solid || !atoms[j].solid) continue;
        bonds.push(start + i, start + j);
        bondRadii.push(Math.min(bondRadius, atoms[i].radius, atoms[j].radius));
      }
    }
  });
  const TUBE = 0.11;
  for (const tube of tubes) {
    const count = (tube.atoms.length - 1) * SAMPLES + 1;
    for (let i = 0; i < count; i++) {
      const point = tube.first + i;
      colors.set(between(tube.colors, i / (count - 1)), 3 * point);
      radii[point] = TUBE;
      solid.push(point);
      if (i > 0) {
        bonds.push(point - 1, point);
        bondRadii.push(TUBE);
      }
    }
  }
  return {
    look: { colors, radii, solid: Int32Array.from(solid), mist: Int32Array.from(mist), mistStrength: system.coarse ? 0.16 : 0.42, bonds: Int32Array.from(bonds), bondRadii: Float32Array.from(bondRadii), reach: system.coarse ? [0.5, 2] : [0.22, 1] },
    numPoints,
    fillTubes(points) {
      for (const tube of tubes) smooth(points, tube.atoms, tube.first);
    },
  };
}

/** A smooth line (Catmull and Rom) through atoms, written after them. */
export function smooth(points: Float32Array, atoms: number[], first: number): void {
  const last = atoms.length - 1;
  for (let i = 0; i <= last; i++)
    for (let s = 0; s < (i < last ? SAMPLES : 1); s++) {
      const t = s / SAMPLES;
      const place = 3 * (first + i * SAMPLES + s);
      for (let d = 0; d < 3; d++) {
        const p0 = points[3 * atoms[Math.max(0, i - 1)] + d];
        const p1 = points[3 * atoms[i] + d];
        const p2 = points[3 * atoms[Math.min(last, i + 1)] + d];
        const p3 = points[3 * atoms[Math.min(last, i + 2)] + d];
        points[place + d] = 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
      }
    }
}

/** Draws some water molecules as real ones for now, given by their oxygens, and the others as before. */
export class WaterInFocus {
  private shown: number[] = [];

  constructor(
    private readonly system: System,
    private readonly figure: Figure,
    private readonly palette: Palette,
  ) {}

  /** The atoms and bonds to draw besides the look, or null when nothing has changed. */
  set(oxygens: number[]): { atoms: Int32Array; bonds: Int32Array; bondRadius: number } | null {
    if (oxygens.length === this.shown.length && oxygens.every((atom, i) => atom === this.shown[i])) return null;
    const { look } = this.figure;
    const { system, palette } = this;
    for (const oxygen of this.shown) this.paint(oxygen, palette.water, 0.055);
    this.shown = [...oxygens];
    const atoms: number[] = [];
    const bonds: number[] = [];
    for (const oxygen of oxygens) {
      this.paint(oxygen, palette.oxygen, 0.115);
      const molecule = system.moleculeOf[oxygen];
      for (let i = system.moleculeStart[molecule]; i < system.moleculeStart[molecule + 1]; i++) {
        if (i !== oxygen && system.element[i] !== 1) continue;
        if (i !== oxygen) {
          this.paint(i, palette.hydrogen, 0.07);
          bonds.push(oxygen, i);
        }
        atoms.push(i);
      }
    }
    return { atoms: Int32Array.from(atoms), bonds: Int32Array.from(bonds), bondRadius: look.reach[0] * 0.2 };
  }

  private paint(atom: number, color: string, radius: number): void {
    this.figure.look.colors.set(rgb(color), 3 * atom);
    this.figure.look.radii[atom] = radius;
  }
}
