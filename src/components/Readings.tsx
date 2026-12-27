import { useState } from "react";
import { timeText, type Track } from "../lib/history";

const HEIGHT = 34;

/** One number that matters, and how it got there. */
function Reading({ track, width }: { track: Track; width: number }) {
  const [pointed, setPointed] = useState<number | null>(null);
  const { points } = track;
  const last = points[points.length - 1];
  const from = points[0][0];
  const span = Math.max(1e-6, last[0] - from);
  const top = Math.max(1e-6, ...points.map((p) => p[1]));
  const x = (time: number) => 2 + ((time - from) / span) * (width - 6);
  const y = (value: number) => HEIGHT - 3 - (value / top) * (HEIGHT - 7);
  const path = points.map(([time, value], i) => `${i === 0 ? "M" : "L"}${x(time).toFixed(1)} ${y(value).toFixed(1)}`).join("");
  const shown = pointed === null ? last : points[Math.min(pointed, points.length - 1)];
  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const place = event.currentTarget.getBoundingClientRect();
    const time = from + ((event.clientX - place.left) / place.width) * span;
    let nearest = 0;
    points.forEach(([t], i) => {
      if (Math.abs(t - time) < Math.abs(points[nearest][0] - time)) nearest = i;
    });
    setPointed(nearest);
  };
  return (
    <div style={{ width }}>
      <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
        <span className="text-[13px] text-muted">{track.label}</span>
        <span className="nums text-[17px] font-semibold text-ink">{shown[2]}</span>
      </div>
      <svg width={width} height={HEIGHT} className="pointer-events-auto mt-0.5 block touch-none" role="img" aria-label={`${track.label}: ${points[0][2]} at the start, ${last[2]} now`} onPointerMove={onMove} onPointerLeave={() => setPointed(null)}>
        <line x1={0} x2={width} y1={HEIGHT - 2.5} y2={HEIGHT - 2.5} className="stroke-line" strokeWidth={1} />
        <path d={path} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {pointed !== null && <line x1={x(shown[0])} x2={x(shown[0])} y1={0} y2={HEIGHT - 3} className="stroke-muted" strokeWidth={1} />}
        <circle cx={x(shown[0])} cy={y(shown[1])} r={3.2} className="fill-accent stroke-side" strokeWidth={1.5} />
      </svg>
      {pointed !== null && <div className="nums -mb-4 text-[11.5px] text-muted">at {timeText(shown[0])}</div>}
    </div>
  );
}

export function Readings({ tracks, compact = false }: { tracks: Track[]; compact?: boolean }) {
  const width = compact ? 164 : 236;
  return (
    <div className={compact ? "flex gap-5" : "grid w-[236px] gap-3"}>
      {tracks.filter((track) => track.points.length > 0).map((track) => (
        <Reading key={track.label} track={track} width={width} />
      ))}
    </div>
  );
}
