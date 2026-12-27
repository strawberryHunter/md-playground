/** A camera that turns around a point. Lengths in nm, angles in radians. */
import type { Vec3 } from "../lib/pick";

export type Quat = [number, number, number, number];

export function multiply(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function around(axis: Vec3, angle: number): Quat {
  const s = Math.sin(angle / 2) / (Math.hypot(...axis) || 1);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

export function rotate(q: Quat, v: ArrayLike<number>): Vec3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}

const inverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** Half the height of the picture is tan(FIELD/2) of the distance; a long lens keeps parallel things parallel. */
export const HALF_HEIGHT = Math.tan((24 * Math.PI) / 360);

export class Camera {
  /** the point it turns around */
  target: Vec3 = [0, 0, 0];
  /** from the world to the view: x to the right, y up, z towards the eye */
  turn: Quat = START;
  distance = 20;
  /** shift of the picture, nm in the plane of the target */
  shift: [number, number] = [0, 0];
  width = 1;
  height = 1;

  rotateBy(dx: number, dy: number): void {
    // A drag over the shorter side of the picture is half a turn
    const perPixel = Math.PI / Math.min(this.width, this.height);
    this.turn = normalize(multiply(around([dy, dx, 0], Math.hypot(dx, dy) * perPixel), this.turn));
  }

  zoomBy(factor: number, min: number, max: number): void {
    this.distance = Math.min(max, Math.max(min, this.distance * factor));
  }

  panBy(dx: number, dy: number): void {
    const perPixel = this.nmPerPixel(this.distance);
    this.shift = [this.shift[0] + dx * perPixel, this.shift[1] - dy * perPixel];
  }

  /** How many nm one pixel is at a distance from the eye. */
  nmPerPixel(distance: number): number {
    return (2 * HALF_HEIGHT * distance) / this.height;
  }

  /** How far away something is that fills the height of the picture, nm. */
  distanceFor(size: number): number {
    return size / (2 * HALF_HEIGHT);
  }

  toView(point: ArrayLike<number>): Vec3 {
    const p = rotate(this.turn, [point[0] - this.target[0], point[1] - this.target[1], point[2] - this.target[2]]);
    return [p[0] + this.shift[0], p[1] + this.shift[1], p[2] - this.distance];
  }

  toWorld(view: ArrayLike<number>): Vec3 {
    const p = rotate(inverse(this.turn), [view[0] - this.shift[0], view[1] - this.shift[1], view[2] + this.distance]);
    return [p[0] + this.target[0], p[1] + this.target[1], p[2] + this.target[2]];
  }

  /** Where a point is in the picture, in pixels from the upper left corner. */
  toPixel(point: ArrayLike<number>): [number, number] {
    const [x, y, z] = this.toView(point);
    const scale = this.height / (2 * HALF_HEIGHT * -z);
    return [this.width / 2 + x * scale, this.height / 2 - y * scale];
  }

  /** The point under a pixel that is as deep in the picture as another point. */
  under(px: number, py: number, asDeepAs: ArrayLike<number>): Vec3 {
    const z = this.toView(asDeepAs)[2];
    const perPixel = this.nmPerPixel(-z);
    return this.toWorld([(px - this.width / 2) * perPixel, (this.height / 2 - py) * perPixel, z]);
  }

  /** The ray through a pixel, in the world. */
  ray(px: number, py: number): { origin: Vec3; direction: Vec3 } {
    const perPixel = this.nmPerPixel(1);
    const d: Vec3 = [(px - this.width / 2) * perPixel, (this.height / 2 - py) * perPixel, -1];
    const length = Math.hypot(...d);
    return { origin: this.toWorld([0, 0, 0]), direction: rotate(inverse(this.turn), d.map((v) => v / length)) };
  }

  /** Column-major matrix from the world to the view. */
  viewMatrix(): Float32Array {
    const x = rotate(this.turn, [1, 0, 0]);
    const y = rotate(this.turn, [0, 1, 0]);
    const z = rotate(this.turn, [0, 0, 1]);
    const o = this.toView([0, 0, 0]);
    return new Float32Array([...x, 0, ...y, 0, ...z, 0, ...o, 1]);
  }

  /** Column-major perspective matrix. */
  projection(near: number, far: number): Float32Array {
    const f = 1 / HALF_HEIGHT;
    return new Float32Array([(f * this.height) / this.width, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
  }
}

const normalize = (q: Quat): Quat => {
  const length = Math.hypot(...q);
  return q.map((v) => v / length) as Quat;
};

/** z points up, seen from the front, a little from the side and from above. */
export const START: Quat = normalize(multiply(around([1, 0, 0], (-78 * Math.PI) / 180), around([0, 0, 1], (28 * Math.PI) / 180)));
