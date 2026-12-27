import { useRef } from "react";
import type { Mark } from "../scenes";
import { cx, FOCUS } from "./ui";

/** Where a temperature is on the tube: 0 at the lower end, 1 at the upper one. */
export function placeOf(temperature: number, [low, high]: [number, number]): number {
  return Math.min(1, Math.max(0, (temperature - low) / (high - low)));
}

/** The temperature at a place on the tube, in steps of 5 K. */
export function temperatureAt(place: number, [low, high]: [number, number]): number {
  return Math.min(high, Math.max(low, Math.round((low + place * (high - low)) / 5) * 5));
}

/**
 * The handle is the temperature that is asked for. The mercury is the one that is measured, so it climbs after the handle
 * as the molecules get faster.
 */
export function Thermometer({ range, marks, wanted, measured, onChange }: { range: [number, number]; marks: Mark[]; wanted: number; measured: number | null; onChange: (temperature: number) => void }) {
  const tube = useRef<HTMLDivElement>(null);
  const [low, high] = range;
  const set = (event: React.PointerEvent) => {
    const place = tube.current!.getBoundingClientRect();
    onChange(temperatureAt((place.bottom - event.clientY) / place.height, range));
  };
  const step = (by: number) => onChange(Math.min(high, Math.max(low, wanted + by)));
  const keys: Record<string, () => void> = {
    ArrowUp: () => step(5), ArrowRight: () => step(5), ArrowDown: () => step(-5), ArrowLeft: () => step(-5),
    PageUp: () => step(25), PageDown: () => step(-25), Home: () => onChange(low), End: () => onChange(high),
  };
  const ticks: number[] = [];
  for (let t = Math.ceil(low / 50) * 50; t <= high; t += 50) ticks.push(t);
  const at = (temperature: number) => `${100 * placeOf(temperature, range)}%`;
  return (
    <div className="flex h-full select-none flex-col items-center">
      <div
        ref={tube}
        role="slider"
        tabIndex={0}
        aria-label="Temperature"
        aria-orientation="vertical"
        aria-valuemin={low}
        aria-valuemax={high}
        aria-valuenow={wanted}
        aria-valuetext={`${wanted} kelvin${measured === null ? "" : `, measured ${Math.round(measured)}`}`}
        className={cx("group pointer-events-auto relative min-h-0 w-4 flex-1 cursor-ns-resize touch-none rounded-full", FOCUS)}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          set(event);
        }}
        onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && set(event)}
        onKeyDown={(event) => {
          if (!keys[event.key]) return;
          event.preventDefault();
          keys[event.key]();
        }}
      >
        {/* A finger needs more room than the tube has */}
        <div className="absolute -inset-x-4 -inset-y-2" />
        <div className="absolute inset-x-[3px] -bottom-3 top-0 rounded-t-full border border-b-0 border-line bg-paper" />
        <div className="absolute inset-x-[5px] -bottom-3 rounded-t-full bg-mercury transition-[height] duration-300 ease-out" style={{ height: `calc(${at(measured ?? low)} + 12px)` }} />
        {ticks.map((t) => (
          <div key={t} className="nums pointer-events-none absolute right-full mr-1 flex translate-y-1/2 items-center gap-1.5 text-[11.5px] text-muted" style={{ bottom: at(t) }}>
            <span className="hidden sm:inline">{t}</span>
            <span className="h-px w-1.5 bg-muted/60" />
          </div>
        ))}
        {marks.map(([t, text]) => (
          <div key={text} className="pointer-events-none absolute right-full mr-1 hidden translate-y-1/2 items-center gap-1.5 whitespace-nowrap text-[11.5px] text-ink lg:flex" style={{ bottom: at(t) }}>
            <span className={cx(ticks.some((tick) => Math.abs(tick - t) < (high - low) * 0.05) && "mr-7")}>{text}</span>
            <span className="h-px w-3 bg-ink/70" />
          </div>
        ))}
        <div className="absolute left-full ml-0.5 flex translate-y-1/2 items-center" style={{ bottom: at(wanted) }}>
          <span className="-mr-1 size-2 rotate-45 bg-ink" />
          <span className="nums whitespace-nowrap rounded-md bg-ink px-1.5 py-0.5 text-[13px] font-semibold text-side transition-transform group-active:scale-105">{wanted} K</span>
        </div>
      </div>
      <div className="relative z-10 mt-1 size-7 rounded-full border border-line bg-paper p-[3px]">
        <div className="size-full rounded-full bg-mercury" />
      </div>
      <div className="nums mt-1.5 whitespace-nowrap text-center text-[11.5px] leading-tight text-muted">
        measured
        <br />
        <span className="text-[13px] text-ink">{measured === null ? "–" : `${Math.round(measured)} K`}</span>
      </div>
    </div>
  );
}
