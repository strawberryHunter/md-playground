import { describe, expect, it } from "vitest";
import { Turns } from "./turns";

/** The share of the time that goes into pictures of so many ms, when the page asks every 16 ms. */
function share(picture: number): number {
  const turns = new Turns();
  let began = -Infinity;
  let pictures = 0;
  for (let now = 100; now < 60_100; now += 16)
    if (turns.isDue(now, now < began + picture)) {
      turns.begin(now);
      began = now;
      pictures++;
    }
  return (pictures * picture) / 60_000;
}

describe("Turns", () => {
  it("draws the first picture at once", () => {
    expect(new Turns().isDue(5000, false)).toBe(true);
  });
  it("leaves the engine two thirds of the time", () => {
    for (const picture of [16, 48, 144]) expect(share(picture)).toBeCloseTo(1 / 3, 1);
  });
  it("does not rest long after a very slow picture", () => {
    const turns = new Turns();
    turns.begin(1000);
    expect(turns.isDue(3000, false)).toBe(false);
    expect(turns.isDue(3300, false)).toBe(true);
  });
  it("does not begin a picture before the last one is finished", () => {
    const turns = new Turns();
    turns.begin(1000);
    expect(turns.isDue(9000, true)).toBe(false);
  });
});
