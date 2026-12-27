import { describe, expect, it } from "vitest";
import { middlePart, sizeFor } from "./record";

describe("video size", () => {
  it("keeps small pictures as they are, with even sides", () => expect(sizeFor(1281, 721)).toEqual([1280, 720]));
  it("shrinks large ones to what the level allows and keeps their shape", () => {
    const [width, height] = sizeFor(3456, 1984);
    expect(width * height).toBeLessThanOrEqual(1920 * 1080);
    expect(width * height).toBeGreaterThan(0.99 * 1920 * 1080);
    expect(width / height).toBeCloseTo(3456 / 1984, 2);
    expect([width % 2, height % 2]).toEqual([0, 0]);
  });
});

describe("the part that is filmed", () => {
  it("has its middle where the picture's middle was moved to", () => {
    const part = middlePart(1000, 800, { top: 0, right: 200, bottom: 100, left: 0 });
    expect(part).toEqual({ x: 0, y: 0, width: 0.8, height: 0.875 });
    const other = middlePart(1000, 800, { top: 0, right: 0, bottom: 0, left: 300 });
    expect(other.x + other.width / 2).toBeCloseTo(0.65, 10);
    expect(other.x + other.width).toBeCloseTo(1, 10);
  });
});
