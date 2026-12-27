/**
 * Uses the page as a person would: node tests/page.mjs [chromium|firefox|webkit|chrome] [part ...]
 * Parts: pull, heat, pause, save, record, scenes, card, processor, protein, beads, system, wrong, phone, pages. Without a URL in $URL it serves dist/ itself (npm run build first).
 * The browsers come with `npx playwright-core install chromium firefox webkit`; chrome is the one that is installed.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";
import * as playwright from "playwright-core";
import { preview } from "vite";

const [name = "chromium", ...parts] = process.argv.slice(2);
const folder = process.env.OUT ?? mkdtempSync(join(tmpdir(), "page-"));
const server = process.env.URL ? null : await preview({ preview: { port: 0 } });
const url = process.env.URL ?? server.resolvedUrls.local[0];
const isChrome = name === "chrome" || name === "chromium";
const channel = name === "chrome" ? "chrome" : undefined;
const browser = await (isChrome ? playwright.chromium : playwright[name]).launch({
  channel,
  // Machines without a graphics card draw with the processor. Firefox on Linux needs a screen for that as well: xvfb-run -a node tests/page.mjs firefox
  args: isChrome ? (process.platform === "darwin" ? ["--enable-gpu", "--use-angle=metal"] : ["--enable-unsafe-swiftshader"]) : [],
  firefoxUserPrefs: name === "firefox" && process.platform !== "darwin" ? { "webgl.force-enabled": true } : undefined,
});

const given = (name) => fileURLToPath(new URL(`files/${name}`, import.meta.url));
/** Hands files to the page, as the file dialog does, and waits until something runs or fails. */
async function bring(page, ...files) {
  await page.locator("input[type=file]").setInputFiles(files);
  await settled(page);
}
/** There is no <main> yet while the page loads itself a second time, for the headers that threads need. */
const settled = (page) => page.waitForFunction(() => /\d (ps|ns)\n/.test(document.querySelector("main")?.innerText ?? "") || document.querySelector("[role=alert]"), null, { timeout: 90_000 });
const side = (page) => page.locator("aside").innerText();

const ps = (text) => {
  const [, value, unit] = text.match(/([\d.]+) (ps|ns|µs)/) ?? assert.fail(`no time in "${text}"`);
  return Number(value) * { ps: 1, ns: 1000, "µs": 1e6 }[unit];
};

/** Requests have to be caught in `prepare`: page.route later waits for an answer from the threads, and those are busy. */
async function open(scene, { prepare, on = browser, ...options } = {}) {
  const page = await on.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, ...options });
  const trouble = [];
  page.on("console", (message) => message.type() === "error" && trouble.push(message.text()));
  page.on("pageerror", (error) => trouble.push(String(error)));
  await prepare?.(page);
  await page.goto(`${url}#${scene}`);
  const time = async () => ps(await page.locator("main").innerText());
  await settled(page);
  assert.equal(await page.locator("[role=alert]").count(), 0, await page.locator("main").innerText());
  const end = async () => {
    assert.deepEqual(trouble, []);
    await page.close();
  };
  return { page, time, end };
}

/** Moves the pointer over the picture until it is over a molecule. */
async function findMolecule(page) {
  const { x, y, width, height } = await page.locator("canvas").boundingBox();
  for (let i = 0; i < 60; i++) {
    const at = [x + width * (0.4 + 0.02 * (i % 6)), y + height * (0.4 + 0.03 * Math.floor(i / 6))];
    await page.mouse.move(...at);
    if ((await page.locator("canvas").evaluate((canvas) => canvas.style.cursor)) === "grab") return at;
  }
  return assert.fail("there is no molecule under the pointer anywhere near the middle");
}

/** Red, green, blue and alpha of a part of the page. */
async function colorsAt(page, ...part) {
  const picture = (await page.screenshot()).toString("base64");
  return page.evaluate(async ([data, part]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return [...context.getImageData(...part).data];
  }, [picture, part]);
}

/** Whether the upper edge of the picture shows nothing but the background: then the box is not cut off. */
async function isFreeAbove(page) {
  const { x, width } = await page.locator("main canvas").boundingBox();
  // Not the fading edge on the left, not the thermometer on the right
  const row = await colorsAt(page, x + 50, 3, width - 260, 1);
  return row.every((value, i) => Math.abs(value - row[i % 4]) < 4);
}

/** Waits until beads fill the middle of the picture: they are colorful, the background and the water are pale. */
async function drawn(page) {
  const { x, y, width, height } = await page.locator("main canvas").boundingBox();
  let share = 0;
  for (let i = 0; i < 40; i++) {
    const colors = await colorsAt(page, x + width / 2 - 50, y + height / 2 - 50, 100, 100);
    share = 0;
    for (let at = 0; at < colors.length; at += 4) if (Math.max(...colors.slice(at, at + 3)) - Math.min(...colors.slice(at, at + 3)) > 60) share += 1e-4;
    if (share > 0.3) return;
    await page.waitForTimeout(200);
  }
  assert.fail(`only ${Math.round(100 * share)} % of the middle of the picture is beads`);
}

const tests = {
  async pull() {
    const { page, time, end } = await open("membrane");
    const [x, y] = await findMolecule(page);
    assert.match(await page.locator("main").innerText(), /DPPC/);
    await page.mouse.down();
    await page.mouse.move(x + 60, y - 40, { steps: 5 });
    await page.mouse.move(x + 160, y - 110, { steps: 5 });
    // The pointer rests, the force does not. On a fast computer the lipid is soon there, and the spring slack again
    const forces = [];
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(100);
      forces.push(Number((await page.locator("main").innerText()).match(/DPPC\s*(\d+) pN/)?.[1]));
    }
    await page.screenshot({ path: join(folder, `${name}-pull.png`) });
    const force = Math.max(...forces);
    assert.ok(force > 50 && force <= 2500 && new Set(forces).size > 3, `forces ${forces} pN`);
    await page.mouse.up();
    assert.doesNotMatch(await page.locator("main").innerText(), /pN|Drag a molecule/);
    const before = await time();
    await page.waitForTimeout(500);
    assert.ok((await time()) > before);
    await end();
    return `${force} pN on a lipid`;
  },
  async heat() {
    const { page, end } = await open("ice");
    const slider = page.getByRole("slider", { name: "Temperature" });
    assert.equal(await slider.getAttribute("aria-valuenow"), "240");
    await slider.focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press("PageUp");
    assert.equal(await slider.getAttribute("aria-valuenow"), "390");
    await page.waitForFunction(() => Number(document.querySelector("[role=slider]").getAttribute("aria-valuetext").match(/measured (\d+)/)?.[1]) > 370, null, { timeout: 40_000 });
    const measured = (await slider.getAttribute("aria-valuetext")).match(/measured (\d+)/)[1];
    await end();
    return `390 K asked, ${measured} K measured`;
  },
  async pause() {
    const { page, time, end } = await open("oil");
    await page.getByRole("button", { name: "Pause" }).click();
    await page.waitForTimeout(400);
    const stopped = await time();
    await page.waitForTimeout(600);
    assert.equal(await time(), stopped);
    await page.locator("canvas").focus();
    await page.keyboard.press(" ");
    await page.waitForTimeout(700);
    const later = await time();
    assert.ok(later > stopped);
    await page.getByRole("button", { name: "Start over" }).click();
    await page.waitForFunction((t) => Number(document.querySelector("main").innerText.match(/([\d.]+) ps/)?.[1] ?? Infinity) < t, later, { timeout: 20_000 });
    await end();
    return `stood at ${stopped} ps, went on to ${later} ps, started over`;
  },
  async save() {
    const { page, time, end } = await open("membrane");
    await page.getByRole("slider").focus();
    await page.keyboard.press("PageUp");
    await page.waitForTimeout(1500);
    const saved = [];
    for (const round of [1, 2]) {
      const waiting = page.waitForEvent("download");
      const before = await time();
      await page.getByRole("button", { name: "Save run" }).click();
      const file = join(folder, `${name}-saved-${round}.zip`);
      await (await waiting).saveAs(file);
      const files = unzipSync(new Uint8Array(readFileSync(file)));
      saved.push(files);
      // It goes on from where it was, not from the start
      await page.waitForFunction(() => /\d (ps|ns)\n/.test(document.querySelector("main").innerText), null, { timeout: 20_000 });
      await page.waitForTimeout(800);
      assert.ok((await time()) >= before, `${await time()} ps after ${before} ps`);
    }
    const names = saved.map((files) => Object.keys(files));
    for (const wanted of ["README.txt", "run.tpr", "run.cpt", "run.gro", "run.xtc", "run.edr", "run.log"]) assert.ok(names[0].includes(wanted), `${wanted} is missing in ${names[0]}`);
    assert.ok(names[1].includes("run.part0002.edr") && names[1].includes("run.xtc"), String(names[1]));
    for (const files of saved) for (const [file, data] of Object.entries(files)) assert.ok(data.length > 0 && !file.includes("prev"), `${file}: ${data.length} bytes`);
    assert.match(strFromU8(saved[0]["README.txt"]), /350 K at the end, while run.tpr still says 325 K/);
    assert.equal(await page.getByRole("slider").getAttribute("aria-valuenow"), "350");
    await end();
    return `${names[1].length} files`;
  },
  async record() {
    const { page, end } = await open("protein");
    const waiting = page.waitForEvent("download", { timeout: 40_000 });
    await page.getByRole("button", { name: "Record", exact: true }).click();
    await page.waitForTimeout(3000);
    await page.getByRole("button", { name: "Stop recording" }).click();
    const file = join(folder, `${name}-film.mp4`);
    await (await waiting).saveAs(file);
    const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=codec_name,width,height,nb_read_frames,duration", "-of", "json", file]));
    const [{ codec_name, width, height, nb_read_frames, duration }] = streams;
    assert.equal(codec_name, "h264");
    assert.ok(Number(duration) > 2 && Number(duration) < 6, `${duration} s`);
    assert.ok(Number(nb_read_frames) / Number(duration) > 8, `${nb_read_frames} pictures in ${duration} s`);
    await end();
    return `${width} x ${height}, ${nb_read_frames} pictures in ${Number(duration).toFixed(1)} s`;
  },
  async scenes() {
    const { page, end } = await open("membrane");
    const seen = [];
    for (const [title, id, reading] of [["Oil leaves the water", "oil", /Droplets\n\d+/], ["Molecules slip into a membrane", "enter", /\d+ of 12/], ["Melt the ice", "ice", /Still ice\n\d+ %/], ["Water walks into a nanotube", "nanotube", /Water in the tube\n\d+/], ["Pull a protein apart", "protein", /End to end\n[\d.]+ nm/]]) {
      await page.getByRole("button", { name: title }).click();
      await page.waitForFunction((pattern) => new RegExp(pattern).test(document.querySelector("aside").innerText), reading.source, { timeout: 40_000 });
      assert.equal(new URL(page.url()).hash, `#${id}`);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(folder, `${name}-${id}.png`) });
      // The camera steps back for every box anew, also for one that is taller than the box before
      if (id === "oil" || id === "enter") assert.ok(await isFreeAbove(page), `the box of ${id} is cut off`);
      seen.push(id);
    }
    await page.goBack();
    await page.waitForFunction(() => document.querySelector("aside [aria-current]").textContent === "Water walks into a nanotube");
    await end();
    return seen.join(", ");
  },
  /** The graphics card can be taken from the page: a driver is reset, a laptop wakes up, a phone shows another app. */
  async card() {
    const prepare = (page) =>
      page.addInitScript(() => {
        const real = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
          const context = real.call(this, kind, ...options);
          if (kind === "webgl2" && !globalThis.card) {
            // At once, before the first molecules
            globalThis.card = context.getExtension("WEBGL_lose_context");
            globalThis.card.loseContext();
            setTimeout(() => globalThis.card.restoreContext(), 1500);
          }
          return context;
        };
      });
    const { page, time, end } = await open("membrane", { prepare });
    await drawn(page);
    await page.evaluate(() => globalThis.card.loseContext());
    const before = await time();
    await page.getByRole("alert").filter({ hasText: "graphics card" }).waitFor({ timeout: 15_000 });
    assert.ok((await time()) > before, "the run stopped");
    await page.evaluate(() => globalThis.card.restoreContext());
    await drawn(page);
    assert.equal(await page.getByRole("alert").count(), 0);
    await end();
    return "taken away at the start and later, and the picture came back";
  },
  async processor() {
    if (!isChrome) return "without a graphics card: only tried in Chrome";
    const prepare = (page) =>
      page.addInitScript(() => {
        globalThis.pictures = 0;
        const real = WebGL2RenderingContext.prototype.fenceSync;
        WebGL2RenderingContext.prototype.fenceSync = function (...how) {
          globalThis.pictures++;
          return real.apply(this, how);
        };
      });
    const without = await playwright.chromium.launch({ channel, args: ["--disable-gpu", "--enable-unsafe-swiftshader"] });
    try {
      const { page, time, end } = await open("membrane", { prepare, on: without });
      await drawn(page);
      const [before, first] = [await time(), await page.evaluate(() => globalThis.pictures)];
      await page.waitForTimeout(4000);
      const [later, last] = [await time(), await page.evaluate(() => globalThis.pictures)];
      const pictures = (last - first) / 4;
      // Few and coarse ones, so that the engine gets most of the processor
      assert.ok(pictures > 0.5 && pictures < 21, `${pictures} pictures per second`);
      assert.ok(await page.locator("main canvas").evaluate((canvas) => canvas.width < canvas.clientWidth), "the picture is as fine as with a graphics card");
      assert.ok(later > before);
      await end();
      return `${pictures} pictures per second, ${Math.round(((later - before) / 4) * 86.4)} ns/day meanwhile`;
    } finally {
      await without.close();
    }
  },
  async protein() {
    const prepare = (page) => page.route("https://files.rcsb.org/download/1CRN.pdb", (route) => route.fulfill({ path: given("1CRN.pdb"), headers: { "access-control-allow-origin": "*" } }));
    const { page, end } = await open("oil", { prepare });
    await page.getByLabel("PDB code").fill("1crn");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForFunction(() => /Hydrogen bonds\n\d+/.test(document.querySelector("aside").innerText), null, { timeout: 90_000 });
    assert.match(await side(page), /1CRN\n+46 amino acids in salt water, 9,342 atoms\./);
    assert.equal(new URL(page.url()).hash, "#1CRN");
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(folder, `${name}-1CRN.png`) });
    const bonds = (await side(page)).match(/Hydrogen bonds\n(\d+)/)[1];
    await end();
    return `${bonds} hydrogen bonds`;
  },
  async beads() {
    const { page, end } = await open("oil");
    await bring(page, given("caffeine_cg.itp"), given("caffeine_cg.gro"));
    assert.match(await side(page), /caffeine next to a membrane\n+10 copies, [\d,]+ beads in all\./);
    await page.getByRole("radio", { name: "In water" }).click();
    await page.waitForFunction(() => /caffeine in water\n+60 copies/.test(document.querySelector("aside").innerText), null, { timeout: 60_000 });
    await settled(page);
    await page.getByLabel("Copies").fill("25");
    await page.getByRole("button", { name: "Rebuild" }).click();
    await page.waitForFunction(() => /25 copies/.test(document.querySelector("aside").innerText), null, { timeout: 60_000 });
    await settled(page);
    // Charged molecules get ions
    await bring(page, given("ATP_cg.gro"), given("ATP_cg.itp"));
    assert.equal(await page.locator("[role=alert]").count(), 0, await page.locator("main").innerText());
    const waiting = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save run" }).click();
    const file = join(folder, `${name}-atp.zip`);
    await (await waiting).saveAs(file);
    const top = strFromU8(unzipSync(new Uint8Array(readFileSync(file)))["topol.top"]).split("[ molecules ]")[1].trim().replace(/\s+/g, " ");
    assert.match(top, /^DPPC 128 W \d+ NA 24 ATP 6$/);
    // What was saved goes on where it was
    await bring(page, file);
    assert.match(await side(page), /Goes on from where it was saved\./);
    await end();
    return top;
  },
  async system() {
    const { page, end } = await open("oil");
    const waiting = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save run" }).click();
    const files = unzipSync(new Uint8Array(readFileSync(await (await waiting).path())));
    const folderOf = mkdtempSync(join(tmpdir(), "system-"));
    const write = (file, data) => (writeFileSync(join(folderOf, file), data), join(folderOf, file));
    const gro = write("mine.gro", files["run.gro"]);
    // The includes of Martini are here already
    const top = write("mine.top", '#include "martini_v3.0.0.itp"\n#include "martini_v3.0.0_solvents_v1.itp"\n#include "martini_v3.0.0_small_molecules_v2.itp"\n[ system ]\nmine\n[ molecules ]\nDOD 140\nW 2600\n');
    await bring(page, gro, top);
    assert.match(await side(page), /mine\n+Your system with this page's settings for Martini 3, as there was no \.mdp file\./, await page.locator("main").innerText());
    const mdp = write("mine.mdp", "integrator = md\ndt = 0.02\nnsteps = -1\ncutoff-scheme = Verlet\ncoulombtype = reaction-field\nrcoulomb = 1.1\nepsilon_r = 15\nrvdw = 1.1\ntcoupl = v-rescale\ntc-grps = System\ntau_t = 1\nref_t = 350\n");
    await bring(page, gro, top, mdp);
    assert.match(await side(page), /Your system with the settings of mine\.mdp\./, await page.locator("main").innerText());
    assert.equal(await page.getByRole("slider").getAttribute("aria-valuenow"), "350");
    await end();
    return "with and without .mdp";
  },
  async wrong() {
    const { page, end } = await open("oil");
    const said = [];
    const folderOf = mkdtempSync(join(tmpdir(), "wrong-"));
    const write = (file, data) => (writeFileSync(join(folderOf, file), data), join(folderOf, file));
    const flat = "[ moleculetype ]\nFLAT 1\n[ atoms ]\n1 TC5 1 FLAT A 1 0\n2 TC5 1 FLAT B 2 0\n3 TC5 1 FLAT C 3 0\n4 TC5 1 FLAT D 4 0\n[ constraints ]\n1 2 1 0.3\n2 3 1 0.3\n3 4 1 0.3\n4 1 1 0.3\n1 3 1 0.4236\n2 4 1 0.4236\n[ exclusions ]\n1 2 3 4\n2 3 4\n3 4\n";
    const row = (i, atom, x, y, z) => `${"1".padStart(5)}FLAT ${atom.padStart(5)}${String(i).padStart(5)}${[x, y, z].map((v) => v.toFixed(3).padStart(8)).join("")}\n`;
    for (const [files, expected] of [
      [[write("notes.txt", "hello")], /notes\.txt cannot be run here/],
      [[given("caffeine_cg.itp")], /One file is missing/],
      [[write("broken.tpr", "hello")], /not a \.tpr file/],
      [[write("dna.pdb", "ATOM      1  P    DA A   1      18.935  34.195  25.617  1.00 64.35           P\nEND\n")], /no protein in this file/],
      [[write("flat.itp", flat), write("flat.gro", `flat\n    4\n${row(1, "A", 0.15, 0.15, 0.012)}${row(2, "B", 0.45, 0.15, 0)}${row(3, "C", 0.45, 0.45, 0.012)}${row(4, "D", 0.15, 0.45, 0)}   1 1 1\n`)], /model of flat is not stable[^]*1, 2, 3, 4 are constraints/],
    ]) {
      await page.locator("input[type=file]").setInputFiles(files);
      await page.waitForFunction((pattern) => new RegExp(pattern).test(document.querySelector("[role=alert]")?.innerText ?? ""), expected.source, { timeout: 60_000 }).catch(async () => assert.fail(`expected ${expected}, but the page says: ${(await page.locator("main").innerText()).slice(0, 300)}`));
      said.push(expected.source.slice(0, 12));
    }
    await end();
    return `${said.length} clear messages`;
  },
  async phone() {
    // A phone may refuse to set aside much memory: here everything above 256 MB
    let workers = 0;
    const prepare = (page) =>
      page.route(/\/worker[-.][^/]*$/, async (route) => {
        workers++;
        const answer = await route.fetch();
        const refuse = 'const Real = WebAssembly.Memory; WebAssembly.Memory = class extends Real { constructor(size) { if (size.maximum > 4096) throw new RangeError("Out of memory"); super(size); } };';
        await route.fulfill({ response: answer, body: `${refuse}\n${await answer.text()}` });
      });
    // On a published page the requests go through the service worker, where they cannot be caught
    const { page, end } = await open("membrane", { viewport: { width: 390, height: 844 }, hasTouch: true, prepare: server && prepare });
    assert.ok(workers > 0 || !server, "the worker was not asked for");
    await page.waitForTimeout(800);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.equal(wide, 390);
    await page.screenshot({ path: join(folder, `${name}-phone.png`) });
    await page.getByRole("button", { name: "Ice" }).tap();
    await page.waitForFunction(() => document.querySelector("header h2").textContent === "Melt the ice");
    await settled(page);
    assert.equal(await page.locator("[role=alert]").count(), 0, await page.locator("main").innerText());
    await end();
    return server ? "fits, and 256 MB of memory are enough" : "fits";
  },
};

/** The built page as GitHub Pages serves it: in the folder box/, and without the headers that allow threads. */
tests.pages = async () => {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  assert.ok(existsSync(join(dist, "index.html")), "run npm run build first");
  const kinds = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".gz": "application/gzip" };
  const plain = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
    const [, site, asked] = path.match(/^\/(box|refused|lost)\/(.*)$/) ?? [];
    const file = join(dist, asked || "index.html");
    if (!site || !existsSync(file)) return response.writeHead(404).end();
    const etag = `"${path.length}-${readFileSync(file).length}"`;
    if (request.headers["if-none-match"] === etag) return response.writeHead(304, { etag }).end();
    // refused/ has the headers, but not for the script that every thread starts with
    const headers = site === "lost" || (site === "refused" && asked !== "engine/gmx-mt.mjs") ? { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" } : {};
    response.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream", etag, "cache-control": "max-age=0", ...headers }).write(readFileSync(file));
    // In lost/ something goes wrong in the worker where nobody waits for it
    response.end(site === "lost" && /worker-/.test(asked) ? '\nPromise.reject(new Error("lost on the way"));' : "");
  });
  await new Promise((resolve) => plain.listen(0, "localhost", resolve));
  const address = `http://localhost:${plain.address().port}`;
  const said = [];
  for (const serviceWorkers of ["allow", "block"]) {
    const context = await browser.newContext({ serviceWorkers });
    const page = await context.newPage();
    await page.goto(`${address}/box/#ice`);
    await settled(page);
    const alert = (await page.locator("[role=alert]").count()) > 0 ? await page.locator("[role=alert]").innerText() : null;
    const threads = (await page.locator("aside").innerText()).match(/on (\d+) threads?/)?.[1];
    assert.equal(await page.evaluate(() => crossOriginIsolated), serviceWorkers === "allow");
    assert.match(page.url(), /#ice$/);
    if (serviceWorkers === "allow") {
      assert.ok(Number(threads) > 1, `threads: ${threads}, ${alert}`);
      // The second run gets its files from the cache of the browser
      for (const again of [1, 2]) {
        await page.getByRole("button", { name: "Start over" }).click();
        await page.waitForFunction(() => /starting/.test(document.querySelector("main").innerText));
        await settled(page);
        assert.equal(await page.locator("[role=alert]").count(), 0, `start ${again + 1}: ${await page.locator("main").innerText()}`);
      }
    }
    else if (await page.evaluate(() => "Suspending" in WebAssembly)) assert.equal(threads, "1", String(alert));
    else assert.match(String(alert), /can run neither of the two engines/);
    said.push(`${serviceWorkers === "allow" ? "with" : "without"} the service worker ${threads ? `${threads} thread${threads === "1" ? "" : "s"}` : "a clear message"}`);
    await context.close();
  }
  // An engine that cannot start: the page has to say so, not to wait for ever
  for (const [site, expected] of [["refused", /a part of it could not be loaded/], ["lost", /lost on the way/]]) {
    const page = await browser.newPage();
    await page.goto(`${address}/${site}/#ice`);
    await page.locator("[role=alert]").waitFor({ timeout: 20_000 });
    assert.match(await page.locator("[role=alert]").innerText(), expected);
    await page.close();
  }
  said.push("clear messages when it cannot start");
  plain.close();
  return said.join(", ");
};

let failed = 0;
for (const part of parts.length > 0 ? parts : Object.keys(tests)) {
  const start = performance.now();
  try {
    const said = await Promise.race([tests[part](), sleep(300_000, null, { ref: false }).then(() => assert.fail("not done after five minutes"))]);
    console.log(`ok   ${name} ${part}: ${said} (${((performance.now() - start) / 1000).toFixed(0)} s)`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name} ${part}: ${error instanceof Error ? error.message : error}`);
    for (const page of browser.contexts().flatMap((context) => context.pages())) {
      await page.screenshot({ path: join(folder, `${name}-${part}-failed.png`) });
      console.log((await page.locator("main").innerText()).replace(/\n+/g, " / ").slice(0, 600));
      await page.close();
    }
  }
}
await browser.close();
await server?.close();
console.log(`pictures and files: ${folder}`);
process.exit(failed > 0 ? 1 : 0);
