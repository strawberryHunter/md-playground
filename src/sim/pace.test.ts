import { describe, expect, it } from "vitest";
import { Pace } from "./pace";

describe("Pace", () => {
  it("finds the number of steps that fills the wanted time", () => {
    const pace = new Pace();
    let now = 0;
    // 0.2 ms per step, a picture wanted every 16 ms: 80 steps
    for (let i = 0; i < 20; i++) now += 0.2 * pace.next(now, 16);
    expect(pace.steps).toBeGreaterThanOrEqual(76);
    expect(pace.steps).toBeLessThanOrEqual(84);
  });
  it("shows every step when a step is slow", () => {
    const pace = new Pace();
    let now = 0;
    for (let i = 0; i < 10; i++) now += 40 * pace.next(now, 16);
    expect(pace.steps).toBe(1);
  });
  it("does not take a pause for a slow step", () => {
    const pace = new Pace();
    let now = 0;
    for (let i = 0; i < 20; i++) now += 0.2 * pace.next(now, 16);
    const before = pace.steps;
    pace.forget();
    pace.next(now + 60_000, 16);
    expect(pace.steps).toBe(before);
  });
});
