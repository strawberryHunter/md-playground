import { describe, expect, it } from "vitest";
import { remember, speedText, timeText, type Track } from "./history";

const reading = (value: number) => [{ label: "Clumps", value, text: String(value) }];

describe("remember", () => {
  it("keeps the first and the newest point however long it runs", () => {
    let tracks: Track[] = [];
    for (let i = 0; i <= 5000; i++) tracks = remember(tracks, i, reading(i));
    expect(tracks[0].points.length).toBeLessThanOrEqual(400);
    expect(tracks[0].points[0][0]).toBe(0);
    expect(tracks[0].points.at(-1)![0]).toBe(5000);
  });
  it("starts anew when the time goes back", () => {
    const tracks = remember(remember([], 50, reading(9)), 1, reading(3));
    expect(tracks[0].points).toEqual([[1, 3, "3"]]);
  });
});

describe("numbers for people", () => {
  it("writes times in the unit that fits", () => expect([0.04, 12.3, 830.4, 7140, 1.25e6].map(timeText)).toEqual(["0.0 ps", "12 ps", "830 ps", "7.14 ns", "1.250 µs"]));
  it("rounds speeds to what can be trusted", () => expect([0, 4.27, 59.3, 178.4, 17083].map(speedText)).toEqual(["", "4.3 ns/day", "59 ns/day", "180 ns/day", "17,000 ns/day"]));
});
