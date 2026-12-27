import { Github, Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Controls } from "./components/Controls";
import { Readings } from "./components/Readings";
import { SceneChips, SceneList } from "./components/Scenes";
import { Thermometer } from "./components/Thermometer";
import { Button, cx, FOCUS, IconButton } from "./components/ui";
import { remember, timeText, type Track } from "./lib/history";
import type { WaterLook } from "./lib/look";
import { hasSolute } from "./lib/look";
import { LONGEST_SECONDS, middlePart, Recorder } from "./lib/record";
import { fileName, offer, pack } from "./lib/save";
import { BeadChoices, OpenYours } from "./components/Yours";
import { ATOMS, BEADS, rangeAround, type SceneInfo } from "./scenes";
import type { Say, Surroundings } from "./sim/build";
import { canShareMemory, CommandError, download, Killed, loadEngine } from "./sim/engine";
import { bare, sortOut, WANTED, type Found } from "./sim/inputs";
import { ENGINE, NAME, REPO } from "./site";
import { Stage, type Status } from "./stage";
import { palette, useTheme } from "./theme";
import { fetchProtein, isCode, makeOwn, MOST_COPIES, pending, usualCopies, whyItStopped, type Own } from "./yours";

type Entry = SceneInfo & Partial<Own>;

type Phase = { is: "loading"; text: string; progress: number | null } | { is: "running" } | { is: "failed"; title: string; message: string; output: string };

const SCENES: Entry[] = [...BEADS, ...ATOMS];
/** the part of the address after #: a scene, or a PDB code */
const inAddress = () => decodeURIComponent(location.hash.slice(1));

function useWide(): boolean {
  const query = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const onChange = () => setWide(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  return wide;
}

export default function App() {
  const { dark, setMode } = useTheme();
  const wide = useWide();
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const turn = useRef(0);
  const current = useRef<Entry | null>(null);
  const [entry, setEntry] = useState<Entry>(() => SCENES.find((scene) => scene.id === inAddress()) ?? BEADS[0]);
  const [own, setOwn] = useState<Entry[]>([]);
  const [isOpening, setIsOpening] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [phase, setPhase] = useState<Phase>({ is: "loading", text: "", progress: null });
  const [status, setStatus] = useState<Status | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [reference, setReference] = useState<number | null>(null);
  const [wanted, setWanted] = useState<number | null>(null);
  const [water, setWater] = useState<WaterLook | null>(null);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState<{ name: string; force: number | null; x: number; y: number } | null>(null);
  const [hasPulled, setHasPulled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recording, setRecording] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isBlind, setIsBlind] = useState(false);
  const recorder = useRef<Recorder | null>(null);
  /** what the video writes under the picture */
  const caption = useRef("");

  const fail = useCallback((title: string, error: unknown, output = error instanceof CommandError ? error.output : "") => setPhase({ is: "failed", title, message: error instanceof Error ? error.message : String(error), output }), []);

  /** Empties the page for what comes next. The function it gives back tells whether that is still wanted. */
  const clear = useCallback((next: Entry, text: string) => {
    const mine = ++turn.current;
    stage.current?.close();
    current.current = next;
    setEntry(next);
    setPhase({ is: "loading", text, progress: null });
    setStatus(null);
    setTracks([]);
    setReference(null);
    setWanted(null);
    setWater(null);
    setPaused(false);
    setNotice(null);
    setIsOpening(false);
    return () => mine === turn.current;
  }, []);

  const open = useCallback(
    async (next: Entry) => {
      const isCurrent = clear(next, "Loading GROMACS");
      try {
        const [tpr] = await Promise.all([
          next.tpr ?? download(`${document.baseURI.replace(/[#?].*$/, "")}scenes/${next.id}.tpr`).then((data) => new Uint8Array(data)),
          loadEngine(canShareMemory(), (progress) => isCurrent() && setPhase({ is: "loading", text: "Loading GROMACS", progress })),
        ]);
        if (!isCurrent()) return;
        setPhase({ is: "loading", text: "Starting", progress: null });
        stage.current!.open({ tpr, checkpoint: next.checkpoint, sources: next.sources, measure: next.measure, water: next.water, guest: next.guest, focus: next.focus, view: next.view, height: next.height });
      } catch (error) {
        if (isCurrent()) fail("This scene could not be loaded", error);
      }
    },
    [clear, fail],
  );

  /** Builds a scene from files or from the Protein Data Bank, and opens it. */
  const openOwn = useCallback(
    async (id: string, name: string, find: (say: Say) => Found | Promise<Found>, choice: { surroundings: Surroundings; copies: number } = { surroundings: "membrane", copies: 0 }) => {
      const isCurrent = clear(pending(id, name), "Loading GROMACS");
      const say = (text: string) => {
        if (!isCurrent()) throw new Killed();
        setPhase({ is: "loading", text, progress: null });
      };
      try {
        await loadEngine(canShareMemory(), (progress) => isCurrent() && setPhase({ is: "loading", text: "Loading GROMACS", progress }));
        const made = await makeOwn(id, await find(say), choice, say);
        if (!isCurrent()) return;
        setOwn((before) => (before.some((one) => one.id === id) ? before.map((one) => (one.id === id ? made : one)) : [...before, made].slice(-6)));
        void open(made);
      } catch (error) {
        if (isCurrent() && !(error instanceof Killed)) fail(`${name} does not run`, error);
      }
    },
    [clear, fail, open],
  );

  const openCode = useCallback(
    (code: string) =>
      openOwn(`pdb-${code}`, code, (say) => {
        say(`Fetching ${code}`);
        return fetchProtein(code);
      }),
    [openOwn],
  );

  const count = useRef(0);
  const openFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      history.replaceState(null, "", location.pathname + location.search);
      await openOwn(`own-${++count.current}`, bare(files[0].name), async () => sortOut(Object.fromEntries(await Promise.all(files.map(async (file) => [file.name, new Uint8Array(await file.arrayBuffer())])))));
    },
    [openOwn],
  );

  /** Opens what the address asks for. */
  const follow = useCallback(() => {
    const wish = inAddress();
    const scene = SCENES.find((one) => one.id === wish);
    if (!scene && isCode(wish)) void openCode(wish.toUpperCase());
    else void open(scene ?? BEADS[0]);
  }, [open, openCode]);

  useEffect(() => {
    try {
      stage.current = new Stage(canvas.current!, palette(document.documentElement.classList.contains("dark")), {
        onOpen(run, system) {
          setPhase({ is: "running" });
          setReference(run.temperatures[0] ?? null);
          setWanted((before) => before ?? run.temperatures[0] ?? null);
          setWater((before) => before ?? (hasSolute(system) && system.kinds.some((kind) => kind.role === "water") ? "mist" : null));
        },
        onStatus(next) {
          setStatus(next);
          caption.current = `${timeText(next.time)}   ${Math.round(next.temperature)} K`;
          if (next.readings.length > 0) setTracks((before) => remember(before, next.time, next.readings));
        },
        onHeld: setHeld,
        onFirstPull: () => setHasPulled(true),
        onBlind: setIsBlind,
        onFailed(message, output) {
          const why = whyItStopped(current.current!, message, output);
          fail(why.title, why.message, output);
        },
      });
    } catch (error) {
      fail("The molecules cannot be drawn", error);
      return;
    }
    follow();
    window.addEventListener("hashchange", follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      stage.current?.destroy();
      stage.current = null;
    };
  }, [follow, fail]);

  // Files may be dropped anywhere on the page
  useEffect(() => {
    const stop = new AbortController();
    const options = { signal: stop.signal };
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    window.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsDragging(true);
    }, options);
    window.addEventListener("dragleave", (event) => event.relatedTarget === null && setIsDragging(false), options);
    window.addEventListener("drop", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsDragging(false);
      void openFiles([...event.dataTransfer!.files]);
    }, options);
    return () => stop.abort();
  }, [openFiles]);

  useEffect(() => stage.current?.setPalette(palette(dark)), [dark]);

  // The thermometer and the buttons lie over the picture, so its middle is a little to the left and up
  useEffect(() => {
    if (stage.current) stage.current.insets = wide ? { top: 16, right: 190, bottom: 104, left: 10 } : { top: 8, right: 76, bottom: 104, left: 4 };
  }, [wide]);

  const choose = (next: Entry) => {
    if (next.tpr) {
      history.replaceState(null, "", location.pathname + location.search);
      void open(next);
    } else if (location.hash === `#${next.id}`) void open(next);
    else location.hash = next.id;
  };

  const pause = useCallback((next: boolean) => {
    setPaused(next);
    stage.current?.setPaused(next);
  }, []);

  // The space bar pauses, unless something else has the focus
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== " " || (event.target !== document.body && event.target !== canvas.current) || phase.is !== "running") return;
      event.preventDefault();
      pause(!paused);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase.is, paused, pause]);

  const heat = (temperature: number) => {
    setWanted(temperature);
    stage.current?.setTemperature(temperature);
  };

  const restart = () => {
    setTracks([]);
    setStatus(null);
    setPaused(false);
    stage.current?.restart();
  };

  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const time = status!.time;
      const files = await stage.current!.collect();
      offer(await pack(files, { title: entry.title, time, reference, wanted }), `${fileName(entry.title)}.zip`, "application/zip");
    } catch (error) {
      setNotice(`The run could not be saved: ${error instanceof Error ? error.message : String(error)}`);
    }
    setSaving(false);
  };

  const stopRecording = useCallback(async (title: string) => {
    const ending = recorder.current;
    if (!ending) return;
    recorder.current = null;
    if (stage.current) stage.current.afterDraw = null;
    setRecording(null);
    try {
      offer(await ending.finish(), `${fileName(title)}.mp4`, "video/mp4");
    } catch (error) {
      setNotice(`The video could not be made: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, []);

  const record = async () => {
    if (recorder.current) return stopRecording(entry.title);
    setNotice(null);
    try {
      const source = canvas.current!;
      const started = await Recorder.start(source, middlePart(source.clientWidth, source.clientHeight, stage.current!.insets));
      recorder.current = started;
      setRecording(0);
      const { title } = entry;
      const inks = getComputedStyle(document.documentElement);
      const [ink, muted, background] = ["--ink", "--muted", "--side"].map((name) => `rgb(${inks.getPropertyValue(name)})`);
      stage.current!.afterDraw = () => {
        try {
          started.take(source, { title, numbers: caption.current, source: `${ENGINE} in ${NAME}`, ink, muted, background }, performance.now());
        } catch (error) {
          recorder.current = null;
          stage.current!.afterDraw = null;
          setRecording(null);
          setNotice(`The recording stopped: ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        setRecording((before) => (before !== null && Math.floor(started.seconds) !== before ? Math.floor(started.seconds) : before));
        if (started.seconds >= LONGEST_SECONDS) void stopRecording(title);
      };
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  // A recording belongs to one scene
  useEffect(() => () => void stopRecording(entry.title), [entry, stopRecording]);

  const { found } = entry;
  const choices = found?.is === "beads" && entry.surroundings && entry.copies && (
    <BeadChoices
      key={`${entry.surroundings} ${entry.copies}`}
      surroundings={entry.surroundings}
      copies={entry.copies}
      most={MOST_COPIES[entry.surroundings]}
      onChange={(surroundings, copies) => void openOwn(entry.id, entry.name, () => found, { surroundings, copies: copies || usualCopies(found.molecule, surroundings) })}
    />
  );
  const opener = <OpenYours canDrop={wide} onOpen={() => picker.current!.click()} onCode={(code) => (inAddress() === code ? void openCode(code) : (location.hash = code))} />;

  const details: ReactNode = (
    <>
      <p className="mt-1 max-w-[46ch] text-sm leading-relaxed text-muted">{entry.text}</p>
      {choices}
      {tracks.length > 0 && (
        <div className="mt-3">
          <Readings tracks={tracks} />
        </div>
      )}
    </>
  );

  const threads = status ? (status.threads > 1 ? `${status.threads} threads` : "1 thread") : "";
  const links = (
    <div className="flex items-center">
      <IconButton label={dark ? "Light colors" : "Dark colors"} onClick={() => setMode(dark ? "light" : "dark")}>
        {dark ? <Sun size={17} /> : <Moon size={17} />}
      </IconButton>
      <a href={REPO} aria-label="Source code on GitHub" title="Source code on GitHub" className={cx("inline-grid size-9 place-items-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink", FOCUS)}>
        <Github size={17} />
      </a>
    </div>
  );

  return (
    <div className="grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] bg-side text-ink lg:grid-cols-[312px_minmax(0,1fr)] lg:grid-rows-1">
      {wide ? (
        <aside className="flex min-h-0 flex-col gap-6 overflow-y-auto py-5 pl-5 pr-3">
          <div className="flex items-center justify-between pl-3.5">
            <h1 className="text-xl font-bold tracking-tight">{NAME}</h1>
            {links}
          </div>
          <SceneList chosen={entry.id} own={own.some((one) => one.id === entry.id) || SCENES.includes(entry) ? own : [...own, entry]} onChoose={choose} opener={opener}>
            {details}
          </SceneList>
          <p className="mt-auto pl-3.5 text-[12.5px] leading-relaxed text-muted">
            {ENGINE}, adapted to run in your browser{threads && `, on ${threads}`}. Nothing is uploaded.{" "}
            <a href={`${REPO}/blob/main/THIRD_PARTY.md`} className={cx("rounded underline decoration-line underline-offset-2 hover:text-ink", FOCUS)}>
              Sources and licences
            </a>
          </p>
        </aside>
      ) : (
        <header className="px-4 pt-3">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-bold tracking-tight">{NAME}</h1>
            {links}
          </div>
          <SceneChips chosen={entry.id} own={own} onChoose={choose} isOpening={isOpening} onOpening={setIsOpening} />
          {isOpening && <div className="-ml-3.5 mt-3">{opener}</div>}
          <h2 className="mt-3 text-[17px] font-semibold leading-snug">{entry.title}</h2>
          <p className="mt-0.5 text-sm leading-snug text-muted">{entry.text}</p>
          {choices}
          {tracks.length > 0 && (
            <div className="mt-2">
              <Readings tracks={tracks} compact />
            </div>
          )}
        </header>
      )}

      <main className="relative min-h-0 min-w-0">
        <canvas ref={canvas} tabIndex={0} aria-label={`${entry.title}, running simulation. Arrow keys turn it, plus and minus zoom, space pauses.`} className="absolute inset-0 size-full touch-none cursor-default outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50" />

        {/* Molecules that reach over the edge fade out instead of being cut */}
        <div className="pointer-events-none absolute inset-y-0 left-0 hidden w-10 bg-gradient-to-r from-side to-transparent lg:block" />

        {phase.is === "loading" && (
          <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="w-52 text-center text-sm text-muted">
              {phase.text}
              <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-line">
                <div className={cx("h-full rounded-full bg-accent transition-[width]", phase.progress === null && "w-1/3 animate-pulse")} style={phase.progress === null ? undefined : { width: `${100 * phase.progress}%` }} />
              </div>
            </div>
          </div>
        )}

        {phase.is === "failed" && (
          <div role="alert" className="absolute inset-0 grid place-items-center overflow-auto p-6">
            <div className="max-w-xl rounded-xl border border-line bg-paper p-5">
              <h2 className="font-semibold">{phase.title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed">{phase.message}</p>
              {phase.output && (
                <details className="mt-3 text-sm">
                  <summary className={cx("cursor-pointer rounded text-muted hover:text-ink", FOCUS)}>What GROMACS said</summary>
                  <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-side p-3 text-xs leading-relaxed">{phase.output.split("\n").slice(-60).join("\n")}</pre>
                </details>
              )}
              <Button className="mt-4" onClick={() => void open(entry.tpr || SCENES.includes(entry) ? entry : BEADS[0])}>
                {entry.tpr || SCENES.includes(entry) ? "Start over" : "Back to the membrane"}
              </Button>
            </div>
          </div>
        )}

        {wanted !== null && phase.is === "running" && (
          <div className="pointer-events-none absolute bottom-20 right-14 top-5 sm:bottom-24 lg:right-20 lg:top-10">
            <Thermometer range={entry.range ?? rangeAround(reference ?? wanted)} marks={entry.marks} wanted={wanted} measured={status?.temperature ?? null} onChange={heat} />
          </div>
        )}

        {held && (
          <div className="nums pointer-events-none absolute left-0 top-0 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-[13px] text-side" style={{ transform: `translate(${held.x + 14}px, ${held.y - 34}px)` }}>
            {held.name}
            {held.force !== null && <span className="ml-2 opacity-75">{Math.round(held.force / 10) * 10} pN</span>}
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 grid justify-items-center gap-2.5 px-4 pb-4">
          {(notice ?? isBlind) && (
            <div role="alert" className="pointer-events-auto max-w-xl rounded-lg border border-line bg-paper px-3 py-2 text-sm">
              {notice ?? "The browser has taken the graphics card from this page, so there is no picture. The run goes on and can be saved; if the picture does not come back, reload the page."}
            </div>
          )}
          {phase.is === "running" && !hasPulled && <p className="mr-24 rounded-full bg-side/85 px-3 py-1 text-center text-sm text-muted sm:mr-0">Drag a molecule to pull it. Drag the background to turn the box.</p>}
          {phase.is !== "failed" && (
            <div className="pointer-events-auto">
              <Controls status={phase.is === "running" ? status : null} paused={paused} recording={recording} saving={saving} water={water} onPause={pause} onRestart={restart} onSave={() => void save()} onRecord={() => void record()} onWater={(next) => {
                setWater(next);
                stage.current?.setWater(next);
              }} />
            </div>
          )}
        </div>
      </main>

      {isDragging && (
        <div className="pointer-events-none fixed inset-3 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-accent bg-side/90 p-8 text-center">
          <p className="max-w-md text-lg font-semibold leading-snug">Drop {WANTED}</p>
        </div>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept=".pdb,.ent,.zip,.itp,.gro,.top,.mdp,.tpr,.cpt"
        onChange={(event) => {
          void openFiles([...(event.target.files ?? [])]);
          // The same file can be opened again
          event.target.value = "";
        }}
      />
    </div>
  );
}
