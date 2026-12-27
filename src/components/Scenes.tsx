import type { ReactNode } from "react";
import { ATOMS, BEADS, type SceneInfo } from "../scenes";
import { cx, FOCUS } from "./ui";

const GROUPS = [
  { name: "Beads", force: "Martini 3", scenes: BEADS },
  { name: "Atoms", force: "Amber and TIP4P/Ice", scenes: ATOMS },
];

/** The list on a wide screen: the scene that runs is open and shows its numbers. */
export function SceneList({ chosen, own, onChoose, opener, children }: { chosen: string; own: SceneInfo[]; onChoose: (scene: SceneInfo) => void; opener: ReactNode; children: ReactNode }) {
  const item = (scene: SceneInfo) =>
    scene.id === chosen ? (
      <li key={scene.id} className="relative my-1.5 pb-1.5 pl-3.5">
        <span className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-accent" />
        <h2 className="text-[17px] font-semibold leading-snug" aria-current="true">
          {scene.title}
        </h2>
        {children}
      </li>
    ) : (
      <li key={scene.id}>
        <button type="button" onClick={() => onChoose(scene)} className={cx("w-full rounded-md py-1 pl-3.5 pr-2 text-left text-[15px] leading-snug text-ink/85 transition-colors hover:bg-raised hover:text-ink", FOCUS)}>
          {scene.title}
        </button>
      </li>
    );
  return (
    <nav aria-label="Scenes" className="grid gap-5">
      {GROUPS.map((group) => (
        <section key={group.name}>
          <h3 className="mb-1 pl-3.5 text-[13px] text-muted">
            <span className="font-semibold text-ink">{group.name}</span> {group.force}
          </h3>
          <ul>{group.scenes.map(item)}</ul>
        </section>
      ))}
      <section>
        <h3 className="mb-1 pl-3.5 text-[13px] font-semibold text-ink">Yours</h3>
        <ul className="mb-1">{own.map(item)}</ul>
        {opener}
      </section>
    </nav>
  );
}

/** The same list on a phone: one row that scrolls sideways. */
export function SceneChips({ chosen, own, onChoose, isOpening, onOpening }: { chosen: string; own: SceneInfo[]; onChoose: (scene: SceneInfo) => void; isOpening: boolean; onOpening: (open: boolean) => void }) {
  const look = "shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm";
  return (
    <nav aria-label="Scenes" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {[...own, ...BEADS, ...ATOMS].map((scene) => (
        <button
          key={scene.id}
          type="button"
          aria-pressed={scene.id === chosen}
          onClick={(event) => {
            event.currentTarget.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
            onChoose(scene);
          }}
          className={cx(look, FOCUS, scene.id === chosen ? "bg-ink font-medium text-side" : "bg-raised text-ink")}
        >
          {scene.name}
        </button>
      ))}
      <button type="button" aria-expanded={isOpening} onClick={() => onOpening(!isOpening)} className={cx(look, FOCUS, "border border-line text-ink")}>
        Yours
      </button>
    </nav>
  );
}
