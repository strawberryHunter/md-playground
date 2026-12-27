/** Readings over time, thinned out so that a long run stays as light as a short one. */
export interface Track {
  label: string;
  /** time in ps, value, text as shown */
  points: [number, number, string][];
}

const MOST = 400;

export function remember(tracks: Track[], time: number, readings: { label: string; value: number; text: string }[]): Track[] {
  return readings.map(({ label, value, text }) => {
    const before = tracks.find((track) => track.label === label)?.points ?? [];
    // Time that went back means that the run has started over
    let points = before.length > 0 && before[before.length - 1][0] > time ? [] : before;
    if (points.length >= MOST) points = points.filter((_, i) => i % 2 === 0);
    return { label, points: [...points, [time, value, text]] };
  });
}

/** 830 ps, 7.14 ns, 1.25 µs */
export function timeText(ps: number): string {
  if (ps < 1000) return `${ps < 10 ? ps.toFixed(1) : Math.round(ps)} ps`;
  if (ps < 1e6) return `${(ps / 1000).toFixed(2)} ns`;
  return `${(ps / 1e6).toFixed(3)} µs`;
}

/** 17,100 ns/day */
export function speedText(nsPerDay: number): string {
  if (nsPerDay <= 0) return "";
  const digits = Math.max(0, Math.floor(Math.log10(nsPerDay)) - 1);
  const rounded = nsPerDay < 10 ? Number(nsPerDay.toFixed(1)) : Math.round(nsPerDay / 10 ** digits) * 10 ** digits;
  return `${rounded.toLocaleString("en-US")} ns/day`;
}
