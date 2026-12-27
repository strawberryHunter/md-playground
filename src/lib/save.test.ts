import { strFromU8, strToU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { fileName, pack, readme, type About } from "./save";

const about: About = { title: "Melt the ice", time: 7140, reference: 240, wanted: null };

describe("saving a run", () => {
  it("packs every file with its bytes and says how to go on", async () => {
    const files = { "run.cpt": strToU8("checkpoint"), "run.tpr": new Uint8Array([1, 2, 3]) };
    const back = unzipSync(await pack(files, about));
    expect(Object.keys(back)).toEqual(["README.txt", "run.tpr", "run.cpt"]);
    expect([...back["run.tpr"]]).toEqual([1, 2, 3]);
    const text = strFromU8(back["README.txt"]);
    expect(text).toContain("at 7.14 ns");
    expect(text).toContain("gmx mdrun -s run.tpr -cpi run.cpt");
  });
  it("mentions the temperature only when it was changed", () => {
    expect(readme(["run.tpr"], about)).not.toContain("was changed");
    expect(readme(["run.tpr"], { ...about, wanted: 240 })).not.toContain("was changed");
    expect(readme(["run.tpr"], { ...about, wanted: 320 })).toContain("320 K at the end, while run.tpr still says 240 K");
  });
  it("makes file names from titles", () => expect(["Melt the ice", "1ABC.pdb", "???"].map(fileName)).toEqual(["melt-the-ice", "1abc", "run"]));
});
