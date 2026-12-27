import { FolderOpen } from "lucide-react";
import { useState } from "react";
import type { Surroundings } from "../sim/build";
import { Button, cx, FOCUS } from "./ui";

/** Where files of one's own come in: from the disk, or from the Protein Data Bank by code. */
export function OpenYours({ canDrop, onOpen, onCode }: { canDrop: boolean; onOpen: () => void; onCode: (code: string) => void }) {
  const [code, setCode] = useState("");
  const isCode = /^[0-9][a-z0-9]{3}$/i.test(code.trim());
  return (
    <div className="grid gap-2">
      <button type="button" onClick={onOpen} className={cx("flex w-full items-center gap-2 rounded-md py-1 pl-3.5 pr-2 text-left text-[15px] text-ink/85 transition-colors hover:bg-raised hover:text-ink", FOCUS)}>
        <FolderOpen size={16} className="shrink-0 text-muted" aria-hidden />
        {canDrop ? "Open or drop a file" : "Open a file"}
      </button>
      <form
        className="flex gap-1.5 pl-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isCode) return;
          onCode(code.trim().toUpperCase());
          setCode("");
        }}
      >
        <input
          aria-label="PDB code"
          placeholder="PDB code, like 1UBQ"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          maxLength={4}
          spellCheck={false}
          autoCapitalize="characters"
          autoComplete="off"
          className={cx("h-9 w-[168px] rounded-lg border border-line bg-paper px-2.5 text-sm uppercase text-ink placeholder:normal-case placeholder:text-muted", FOCUS)}
        />
        <Button type="submit" disabled={!isCode}>
          Run
        </Button>
      </form>
      <p className="pl-3.5 text-[12.5px] leading-snug text-muted">A protein (.pdb), a bead model from Barback, or a .tpr</p>
    </div>
  );
}

/** For a molecule of beads: what is around it, and how many there are. */
export function BeadChoices({ surroundings, copies, most, onChange }: { surroundings: Surroundings; copies: number; most: number; onChange: (surroundings: Surroundings, copies: number) => void }) {
  const [typed, setTyped] = useState(String(copies));
  const number = Math.round(Number(typed));
  const isNumber = typed.trim() !== "" && Number.isFinite(number) && number >= 1 && number <= most;
  const places: [Surroundings, string][] = [["membrane", "Next to a membrane"], ["water", "In water"]];
  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (isNumber) onChange(surroundings, number);
      }}
    >
      <div role="radiogroup" aria-label="Surroundings" className="flex w-fit rounded-lg border border-line bg-paper p-0.5">
        {places.map(([place, name]) => (
          <button key={place} type="button" role="radio" aria-checked={surroundings === place} onClick={() => surroundings !== place && onChange(place, 0)} className={cx("h-8 rounded-md px-2.5 text-[13px]", FOCUS, surroundings === place ? "bg-raised font-medium text-ink" : "text-muted hover:text-ink")}>
            {name}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-muted">
        Copies
        <input type="number" min={1} max={most} value={typed} onChange={(event) => setTyped(event.target.value)} className={cx("nums h-8 w-16 rounded-lg border border-line bg-paper px-2 text-ink", FOCUS)} />
        {number !== copies && (
          <Button type="submit" disabled={!isNumber} className="h-8">
            Rebuild
          </Button>
        )}
      </label>
    </form>
  );
}
