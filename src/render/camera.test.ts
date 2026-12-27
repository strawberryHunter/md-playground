import { describe, expect, it } from "vitest";
import { pick } from "../lib/pick";
import { Camera } from "./camera";

const camera = () => {
  const c = new Camera();
  Object.assign(c, { target: [3, 3, 3], distance: 15, width: 800, height: 600 });
  c.rotateBy(120, -45);
  c.panBy(30, -12);
  return c;
};

describe("Camera", () => {
  it("goes to the view and back", () => {
    const c = camera();
    const back = c.toWorld(c.toView([1.5, 2, 4]));
    [1.5, 2, 4].forEach((v, i) => expect(back[i]).toBeCloseTo(v, 6));
  });
  it("sends the ray of a pixel through the point drawn there", () => {
    const c = camera();
    const point = [2, 4.5, 3.3];
    const { origin, direction } = c.ray(...c.toPixel(point));
    const hit = pick(origin, direction, new Float32Array(point), new Float32Array([0.05]), 0);
    expect(hit?.atom).toBe(0);
    c.under(...c.toPixel(point), point).forEach((v, i) => expect(v).toBeCloseTo(point[i], 5));
  });
  it("has matrices that agree with it", () => {
    const c = camera();
    const p = [1, 2, 5, 1];
    const times = (m: Float32Array, v: number[]) => [0, 1, 2, 3].map((r) => v.reduce((sum, x, k) => sum + m[4 * k + r] * x, 0));
    const view = times(c.viewMatrix(), p);
    c.toView(p).forEach((v, i) => expect(view[i]).toBeCloseTo(v, 4));
    const clip = times(c.projection(1, 40), view);
    const [px, py] = c.toPixel(p);
    expect((clip[0] / clip[3] / 2 + 0.5) * c.width).toBeCloseTo(px, 2);
    expect((0.5 - clip[1] / clip[3] / 2) * c.height).toBeCloseTo(py, 2);
  });
  it("shows z upwards at the start", () => {
    const c = new Camera();
    expect(c.toView([0, 0, 1])[1]).toBeGreaterThan(c.toView([0, 0, 0])[1] + 0.9);
  });
  it("keeps the zoom within its limits", () => {
    const c = camera();
    c.zoomBy(100, 2, 50);
    expect(c.distance).toBe(50);
  });
});
