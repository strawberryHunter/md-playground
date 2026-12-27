import { ChevronDown, Circle, Download, Pause, Play, RotateCcw, Square } from "lucide-react";
import { speedText, timeText } from "../lib/history";
import type { WaterLook } from "../lib/look";
import type { Status } from "../stage";
import { Button, cx, FOCUS, IconButton } from "./ui";

interface Props {
  status: Status | null;
  paused: boolean;
  /** seconds, null while nothing is recorded */
  recording: number | null;
  saving: boolean;
  water: WaterLook | null;
  onPause: (paused: boolean) => void;
  onRestart: () => void;
  onSave: () => void;
  onRecord: () => void;
  onWater: (water: WaterLook) => void;
}

const WATER: [WaterLook, string][] = [["mist", "Water as mist"], ["solid", "Water in full"], ["hidden", "No water"]];

export function Controls({ status, paused, recording, saving, water, onPause, onRestart, onSave, onRecord, onWater }: Props) {
  const idle = status === null;
  return (
    <div className="flex items-center gap-x-3 sm:gap-x-5">
      <div className="flex items-center gap-1.5">
        <Button variant="primary" className="w-11 sm:w-[98px]" disabled={idle} aria-label={paused ? "Play" : "Pause"} onClick={() => onPause(!paused)} icon={paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}>
          <span className="hidden sm:inline">{paused ? "Play" : "Pause"}</span>
        </Button>
        <IconButton label="Start over" disabled={idle} onClick={onRestart} className="disabled:opacity-40">
          <RotateCcw size={17} />
        </IconButton>
      </div>
      {/* Atoms pass behind the numbers */}
      <div className="nums -mx-2 min-w-[102px] rounded-lg bg-side/80 px-2 py-0.5 leading-tight sm:min-w-[134px]">
        <div className="text-[17px] font-semibold">{status ? timeText(status.time) : "–"}</div>
        <div className="text-[12.5px] text-muted">{paused ? "paused" : (status && speedText(status.nsPerDay)) || "starting"}</div>
      </div>
      <div className="flex items-center gap-1.5">
        {water !== null && (
          <div className="relative hidden sm:block">
            <select
              aria-label="How the water looks"
              value={water}
              onChange={(event) => onWater(event.target.value as WaterLook)}
              className={cx("h-9 appearance-none rounded-lg border border-line bg-paper pl-3 pr-8 text-sm text-ink", FOCUS)}
            >
              {WATER.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
            <ChevronDown size={15} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
          </div>
        )}
        <Button disabled={idle || saving || recording !== null} aria-label="Save run" onClick={onSave} icon={<Download size={16} aria-hidden />} title="All files of the run, to go on with GROMACS on your own computer">
          <span className="hidden sm:inline">Save run</span>
        </Button>
        <Button
          disabled={idle}
          onClick={onRecord}
          aria-label={recording === null ? "Record" : "Stop recording"}
          aria-pressed={recording !== null}
          className="sm:min-w-[104px]"
          icon={recording === null ? <Circle size={13} className="fill-mercury text-mercury" aria-hidden /> : <Square size={13} className="fill-current" aria-hidden />}
          title="Records what you see as an MP4"
        >
          {recording === null ? (
            <span className="hidden sm:inline">Record</span>
          ) : (
            <span className="nums">
              <span className="hidden sm:inline">Stop </span>
              {Math.floor(recording)} s
            </span>
          )}
        </Button>
      </div>
    </div>
  );
}
