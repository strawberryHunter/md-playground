import { describe, expect, it } from "vitest";
import { forCorners, isSoftware } from "./renderer";

describe("the corners of quads", () => {
  it("know what the whole quad knows", () => {
    expect([...forCorners(Int32Array.of(7, 9), 1)]).toEqual([7, 7, 7, 7, 7, 7, 9, 9, 9, 9, 9, 9]);
    expect([...forCorners(Int32Array.of(1, 2, 3, 4), 2)]).toEqual([1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4]);
    expect(forCorners(Float32Array.of(0.5), 1)).toEqual(new Float32Array(6).fill(0.5));
  });
});

describe("the name of the graphics card", () => {
  it("tells when there is none", () => {
    for (const name of [
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
      "ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)",
      "llvmpipe, or similar",
      "Apple Software Renderer",
    ])
      expect(isSoftware(name), name).toBe(true);
    for (const name of ["ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)", "Apple GPU", "Intel(R) HD Graphics 400, or similar", "ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar", "WebKit WebGL", "Mozilla"])
      expect(isSoftware(name), name).toBe(false);
  });
});
