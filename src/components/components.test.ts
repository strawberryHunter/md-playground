import { describe, expect, it } from "vitest";
import { placeOf, temperatureAt } from "./Thermometer";

describe("thermometer", () => {
  it("goes from a place to a temperature and back", () => {
    expect(temperatureAt(placeOf(325, [250, 450]), [250, 450])).toBe(325);
    expect(temperatureAt(0.503, [200, 400])).toBe(300);
  });
  it("stays within its ends", () => {
    expect(placeOf(900, [250, 450])).toBe(1);
    expect(temperatureAt(-2, [250, 450])).toBe(250);
    expect(temperatureAt(1.4, [250, 450])).toBe(450);
  });
});
