/** Draws atoms and bonds with WebGL 2: exact spheres and cylinders, shaded by how much of the sky they see. */
import type { Camera } from "./camera";
import { BLUR_FRAGMENT, BOND_FRAGMENT, BOND_VERTEX, COMPOSE_FRAGMENT, FINISH_FRAGMENT, LINE_FRAGMENT, LINE_VERTEX, MIST_FRAGMENT, MIST_VERTEX, SCREEN_VERTEX, SHADE_FRAGMENT, SPHERE_FRAGMENT, SPHERE_VERTEX } from "./shaders";

type GL = WebGL2RenderingContext;
export type Rgb = [number, number, number];

/** What is drawn, and how. Everything but the positions; changes rarely. */
export interface Look {
  /** per atom, 0 to 1 */
  colors: Float32Array;
  /** per atom, nm */
  radii: Float32Array;
  /** atoms drawn as spheres */
  solid: Int32Array;
  /** atoms drawn as soft discs that hide nothing: water */
  mist: Int32Array;
  mistStrength: number;
  /** pairs of atoms */
  bonds: Int32Array;
  /** nm, one per bond */
  bondRadii: Float32Array;
  /** nm: how far the near and the far shade reach */
  reach: [number, number];
}

export interface Colors {
  background: Rgb;
  ink: Rgb;
  accent: Rgb;
  frame: Rgb;
  dark: boolean;
}

export interface Scene {
  camera: Camera;
  colors: Colors;
  /** the three box vectors, nm */
  box: ArrayLike<number>;
  /** whether to draw the edges of the box */
  hasFrame: boolean;
  /** nm from the middle: up to where soft water is seen in full, and where it has faded away; null: everywhere */
  cloud: [number, number] | null;
  /** atoms [from, to) that are held or pointed at */
  held: [number, number] | null;
  /** from the atom to the pointer, nm */
  spring: { from: ArrayLike<number>; to: ArrayLike<number> } | null;
}

/** Points after the atoms: 8 corners of the box, then the beads of the spring. */
const SPRING_BEADS = 24;
const EXTRA = 8 + SPRING_BEADS;
const EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
const TEXELS = 1024;

class Program {
  private readonly places = new Map<string, WebGLUniformLocation | null>();
  private readonly program: WebGLProgram;

  constructor(
    private readonly gl: GL,
    vertex: string,
    fragment: string,
  ) {
    const program = gl.createProgram()!;
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`a shader does not compile: ${gl.getShaderInfoLog(shader)}`);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`the shaders do not fit together: ${gl.getProgramInfoLog(program)}`);
    this.program = program;
  }

  use(values: Record<string, number | number[] | Float32Array | [number, WebGLTexture]>, integers: Record<string, [number, number]> = {}): void {
    const { gl } = this;
    gl.useProgram(this.program);
    for (const [name, value] of Object.entries(values)) {
      const place = this.place(name);
      if (typeof value === "number") gl.uniform1f(place, value);
      else if (value instanceof Float32Array) gl.uniformMatrix4fv(place, false, value);
      else if (typeof value[1] === "object") {
        gl.activeTexture(gl.TEXTURE0 + (value[0] as number));
        gl.bindTexture(gl.TEXTURE_2D, value[1] as WebGLTexture);
        gl.uniform1i(place, value[0] as number);
      } else if (value.length === 2) gl.uniform2fv(place, value as number[]);
      else gl.uniform3fv(place, value as number[]);
    }
    for (const [name, value] of Object.entries(integers)) gl.uniform2iv(this.place(name), value);
  }

  private place(name: string): WebGLUniformLocation | null {
    if (!this.places.has(name)) this.places.set(name, this.gl.getUniformLocation(this.program, name));
    return this.places.get(name)!;
  }
}

/** The corners of the two triangles of a quad know the same: every entry six times. */
export function forCorners<T extends Int32Array | Float32Array>(data: T, components: number): T {
  const all = new (data.constructor as new (length: number) => T)(6 * data.length);
  for (let i = 0; i < all.length; i++) all[i] = data[components * Math.floor(i / components / 6) + (i % components)];
  return all;
}

interface List {
  array: WebGLVertexArrayObject;
  count: number;
  buffers: WebGLBuffer[];
}

interface Picture {
  width: number;
  height: number;
  colors: WebGLTexture;
  normals: WebGLTexture;
  depth: WebGLTexture;
  shade: [WebGLTexture, WebGLTexture];
  composed: WebGLTexture;
  solidBuffer: WebGLFramebuffer;
  shadeBuffers: [WebGLFramebuffer, WebGLFramebuffer];
  composedBuffer: WebGLFramebuffer;
  /** the composed picture together with the depth, for the water */
  mistBuffer: WebGLFramebuffer;
}

/** Firefox gives the name at once, the others only on demand. */
function nameOfCard(gl: GL): string {
  const name = String(gl.getParameter(gl.RENDERER));
  const info = name === "WebKit WebGL" ? gl.getExtension("WEBGL_debug_renderer_info") : null;
  return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : name;
}

/** Whether a program draws: the one of Chrome, of Linux, of Windows or of macOS. */
export const isSoftware = (card: string): boolean => /swiftshader|llvmpipe|softpipe|basic render|software/i.test(card);

/** The graphics card can be taken from the page at any time. What is to be drawn is kept here, and handed over again when it comes back. */
export class Renderer {
  private readonly gl: GL;
  private programs!: Record<"sphere" | "bond" | "shade" | "blur" | "compose" | "mist" | "line" | "finish", Program>;
  private picture: Picture | null = null;
  private positions!: WebGLTexture;
  private looks!: WebGLTexture;
  private rows = 0;
  private count = 0;
  private points = new Float32Array(0);
  private lists!: Record<"solid" | "mist" | "bonds" | "frame" | "spring" | "extra" | "extraBonds", List>;
  private look: Look | null = null;
  private extra: [atoms: Int32Array, bonds: Int32Array, bondRadius: number] = [new Int32Array(0), new Int32Array(0), 0];
  /** colors and radii as the graphics card has them; null when they have to be written anew */
  private texels: Float32Array | null = null;
  private texelsFor: Colors | null = null;
  /** whether the processor does the work of a graphics card that is not there; it may have to after a loss, too */
  isSoftware = false;
  private finished: WebGLSync | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "high-performance" }) as GL | null;
    if (!gl) throw new Error("This browser gives the page no WebGL 2, which draws the molecules. Hardware acceleration may be switched off in its settings.");
    this.gl = gl;
    // Whoever does not object to the loss never gets the card back
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => {
      this.picture = null;
      this.build();
      const { look, extra } = this;
      if (look) this.setLook(look);
      this.setExtra(...extra);
    });
    this.build();
  }

  get isLost(): boolean {
    return this.gl.isContextLost();
  }

  /** Whether the last picture is not finished yet; only known without a graphics card. */
  get isDrawing(): boolean {
    const { gl, finished } = this;
    if (finished && gl.getSyncParameter(finished, gl.SYNC_STATUS) === gl.UNSIGNALED) return true;
    gl.deleteSync(finished);
    this.finished = null;
    return false;
  }

  /** Everything on the graphics card that does not depend on the molecules. */
  private build(): void {
    try {
      this.make();
    } catch (error) {
      // It may be taken away in the middle of this; then all of it is made again later
      if (!this.isLost) throw error;
    }
  }

  private make(): void {
    const { gl } = this;
    this.isSoftware = isSoftware(nameOfCard(gl));
    this.programs = {
      sphere: new Program(gl, SPHERE_VERTEX, SPHERE_FRAGMENT),
      bond: new Program(gl, BOND_VERTEX, BOND_FRAGMENT),
      shade: new Program(gl, SCREEN_VERTEX, SHADE_FRAGMENT),
      blur: new Program(gl, SCREEN_VERTEX, BLUR_FRAGMENT),
      compose: new Program(gl, SCREEN_VERTEX, COMPOSE_FRAGMENT),
      mist: new Program(gl, MIST_VERTEX, MIST_FRAGMENT),
      line: new Program(gl, LINE_VERTEX, LINE_FRAGMENT),
      finish: new Program(gl, SCREEN_VERTEX, FINISH_FRAGMENT),
    };
    this.positions = this.texture(gl.NEAREST);
    this.looks = this.texture(gl.NEAREST);
    const list = (): List => ({ array: gl.createVertexArray()!, count: 0, buffers: [] });
    this.lists = { solid: list(), mist: list(), bonds: list(), frame: list(), spring: list(), extra: list(), extraBonds: list() };
  }

  private texture(filter: number): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  /**
   * A quad per entry: whole numbers, and for bonds a radius as well. All quads are one long list of triangles, because
   * the programs that draw without a graphics card take many times as long for copies of one quad.
   */
  private fill(list: List, atoms: Int32Array, size: 1 | 2, radii?: Float32Array): void {
    const { gl } = this;
    gl.bindVertexArray(list.array);
    for (const old of list.buffers.splice(0)) gl.deleteBuffer(old);
    const attach = (place: number, data: Int32Array | Float32Array, components: number) => {
      const buffer = gl.createBuffer()!;
      list.buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, forCorners(data, components), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(place);
      if (data instanceof Int32Array) gl.vertexAttribIPointer(place, components, gl.INT, 0, 0);
      else gl.vertexAttribPointer(place, components, gl.FLOAT, false, 0, 0);
    };
    attach(0, atoms, size);
    if (radii) attach(1, radii, 1);
    gl.bindVertexArray(null);
    list.count = atoms.length / size;
  }

  setLook(look: Look): void {
    const { gl } = this;
    const n = look.radii.length;
    this.look = look;
    this.count = n;
    this.rows = Math.ceil((n + EXTRA) / TEXELS);
    this.points = new Float32Array(this.rows * TEXELS * 3);
    this.setExtra(new Int32Array(0), new Int32Array(0), 0);
    if (this.isLost) return;
    if (this.rows > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw new Error(`${n} atoms are too many for this graphics card`);
    this.fill(this.lists.solid, look.solid, 1);
    this.fill(this.lists.mist, look.mist, 1);
    this.fill(this.lists.bonds, look.bonds, 2, look.bondRadii);
    this.fill(this.lists.frame, Int32Array.from(EDGES, (corner) => n + corner), 2);
    this.fill(this.lists.spring, Int32Array.from({ length: SPRING_BEADS }, (_, i) => n + 8 + i), 1);
  }

  /** Atoms to draw as spheres for now, besides the look; their colors and radii in the look may have changed as well. */
  setExtra(atoms: Int32Array, bonds: Int32Array, bondRadius: number): void {
    this.extra = [atoms, bonds, bondRadius];
    if (this.isLost) return;
    this.fill(this.lists.extra, atoms, 1);
    this.fill(this.lists.extraBonds, bonds, 2, new Float32Array(bonds.length / 2).fill(bondRadius));
    this.texels = null;
  }

  /** nm */
  setPositions(positions: Float32Array): void {
    this.points.set(positions.subarray(0, 3 * this.count));
  }

  /** Pixels on the screen per CSS pixel are up to the caller. */
  resize(width: number, height: number): void {
    const { gl } = this;
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    if (this.isLost || (this.picture?.width === width && this.picture.height === height)) return;
    if (this.picture) this.free(this.picture);
    this.canvas.width = width;
    this.canvas.height = height;
    const make = (format: number, w: number, h: number, filter: number) => {
      const texture = this.texture(filter);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
      return texture;
    };
    const buffer = (colors: WebGLTexture[], depth?: WebGLTexture) => {
      const made = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, made);
      colors.forEach((texture, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0));
      if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
      gl.drawBuffers(colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error(`the graphics card refuses a picture buffer (${status})`);
      return made;
    };
    const halfWidth = Math.ceil(width / 2);
    const halfHeight = Math.ceil(height / 2);
    const colors = make(gl.RGBA8, width, height, gl.NEAREST);
    const normals = make(gl.RGBA8, width, height, gl.NEAREST);
    const depth = make(gl.DEPTH_COMPONENT24, width, height, gl.NEAREST);
    const shade: [WebGLTexture, WebGLTexture] = [make(gl.RG8, halfWidth, halfHeight, gl.LINEAR), make(gl.RG8, halfWidth, halfHeight, gl.LINEAR)];
    const composed = make(gl.RGBA8, width, height, gl.LINEAR);
    this.picture = {
      width, height, colors, normals, depth, shade, composed,
      solidBuffer: buffer([colors, normals], depth),
      shadeBuffers: [buffer([shade[0]]), buffer([shade[1]])],
      composedBuffer: buffer([composed]),
      mistBuffer: buffer([composed], depth),
    };
  }

  private free(picture: Picture): void {
    const { gl } = this;
    for (const texture of [picture.colors, picture.normals, picture.depth, ...picture.shade, picture.composed]) gl.deleteTexture(texture);
    for (const buffer of [picture.solidBuffer, ...picture.shadeBuffers, picture.composedBuffer, picture.mistBuffer]) gl.deleteFramebuffer(buffer);
  }

  private placeExtras(scene: Scene): void {
    const { count: n, points } = this;
    const { box, spring } = scene;
    for (let corner = 0; corner < 8; corner++)
        for (let d = 0; d < 3; d++) points[3 * (n + corner) + d] = (corner & 1 ? box[d] : 0) + (corner & 2 ? box[3 + d] : 0) + (corner & 4 ? box[6 + d] : 0);
    if (spring)
      for (let i = 0; i < SPRING_BEADS; i++) {
        const part = (i + 1) / SPRING_BEADS;
        for (let d = 0; d < 3; d++) points[3 * (n + 8 + i) + d] = spring.from[d] + part * (spring.to[d] - spring.from[d]);
      }
  }

  private uploadLooks(colors: Colors, springLength: number): void {
    const { gl, look, count: n } = this;
    if (!look) return;
    const fresh = !this.texels || this.texelsFor !== colors;
    if (fresh) {
      this.texels = new Float32Array(this.rows * TEXELS * 4);
      this.texelsFor = colors;
      for (let i = 0; i < n; i++) {
        for (let d = 0; d < 3; d++) this.texels[4 * i + d] = look.colors[3 * i + d];
        this.texels[4 * i + 3] = look.radii[i];
      }
      for (let i = 0; i < SPRING_BEADS; i++) this.texels.set(colors.accent, 4 * (n + 8 + i));
    }
    const texels = this.texels!;
    const radius = springLength > 0 ? Math.min(0.035, (0.3 * springLength) / SPRING_BEADS + 0.008) : 0;
    if (!fresh && texels[4 * (n + 8) + 3] === Math.fround(radius)) return;
    for (let i = 0; i < SPRING_BEADS; i++) texels[4 * (n + 8 + i) + 3] = radius;
    gl.bindTexture(gl.TEXTURE_2D, this.looks);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEXELS, this.rows, 0, gl.RGBA, gl.FLOAT, texels);
  }

  draw(scene: Scene): void {
    const { gl, picture, programs, look } = this;
    if (!picture || !look || this.isLost) return;
    const { camera, colors, box, hasFrame, cloud, held, spring } = scene;
    this.placeExtras(scene);
    this.uploadLooks(colors, spring ? Math.hypot(...[0, 1, 2].map((d) => spring.to[d] - spring.from[d])) : 0);
    gl.bindTexture(gl.TEXTURE_2D, this.positions);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB32F, TEXELS, this.rows, 0, gl.RGB, gl.FLOAT, this.points);

    // How deep the box is decides the fog and the range of the depth buffer
    const size = Math.hypot(box[0] + box[3] + box[6], box[4] + box[7], box[8]) / 2;
    const near = Math.max(0.1, camera.distance - 1.6 * size - 1);
    const far = camera.distance + 1.6 * size + 1;
    const uView = camera.viewMatrix();
    const uProjection = camera.projection(near, far);
    const uFog = [Math.max(0.1, camera.distance - 0.25 * size), camera.distance + 1.25 * size];
    const pixel = [1 / picture.width, 1 / picture.height];

    const quads = (list: List) => {
      if (list.count === 0) return;
      gl.bindVertexArray(list.array);
      gl.drawArrays(gl.TRIANGLES, 0, 6 * list.count);
    };
    const screen = (buffer: WebGLFramebuffer | null, width: number, height: number) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.viewport(0, 0, width, height);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    // Colors, normals and depth of everything solid
    gl.bindFramebuffer(gl.FRAMEBUFFER, picture.solidBuffer);
    gl.viewport(0, 0, picture.width, picture.height);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const points = { uPositions: [0, this.positions] as [number, WebGLTexture], uLooks: [1, this.looks] as [number, WebGLTexture], uView, uProjection };
    programs.sphere.use(points, { uHeld: held ?? [0, 0] });
    quads(this.lists.solid);
    quads(this.lists.extra);
    if (spring) quads(this.lists.spring);
    programs.bond.use(points, { uHeld: held ?? [0, 0] });
    quads(this.lists.bonds);
    quads(this.lists.extraBonds);
    gl.disable(gl.DEPTH_TEST);

    // Shade at half the size, smoothed in both directions
    const halfWidth = Math.ceil(picture.width / 2);
    const halfHeight = Math.ceil(picture.height / 2);
    const depth = { uDepth: [0, picture.depth] as [number, WebGLTexture], uProjection };
    programs.shade.use({ ...depth, uNormals: [1, picture.normals], uReach: look.reach });
    screen(picture.shadeBuffers[0], halfWidth, halfHeight);
    programs.blur.use({ ...depth, uShade: [1, picture.shade[0]], uStep: [1 / halfWidth, 0], uSharp: 0.3 * look.reach[0] + 0.05 });
    screen(picture.shadeBuffers[1], halfWidth, halfHeight);
    programs.blur.use({ ...depth, uShade: [1, picture.shade[1]], uStep: [0, 1 / halfHeight], uSharp: 0.3 * look.reach[0] + 0.05 });
    screen(picture.shadeBuffers[0], halfWidth, halfHeight);

    programs.compose.use({
      ...depth,
      uColors: [2, picture.colors],
      uNormals: [1, picture.normals],
      uShade: [3, picture.shade[0]],
      uPixel: pixel.map((v) => v * Math.max(1, picture.height / 1100)),
      uBackground: colors.background,
      uInk: colors.ink,
      uAccent: colors.accent,
      uFog,
      uEdge: 0.35 * look.reach[0],
      uDark: colors.dark ? 1 : 0,
    });
    screen(picture.composedBuffer, picture.width, picture.height);

    if (hasFrame || (this.lists.mist.count > 0 && look.mistStrength > 0)) {
      // The depth is only read as a test here, never written, and it must not be bound for sampling meanwhile
      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, picture.mistBuffer);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (hasFrame) {
        // Thinner than this a line would miss pixels and look dashed
        const width = Math.max(1.65, (1.1 * picture.height) / camera.height);
        programs.line.use({ ...points, uFog, uHalfWidth: [width / picture.width, width / picture.height], uColor: colors.frame }, { uHeld: [0, 0] });
        quads(this.lists.frame);
      }
      programs.mist.use({ ...points, uFog, uStrength: look.mistStrength, uMiddle: camera.target, uCloud: cloud ?? [1e6, 2e6] }, { uHeld: [0, 0] });
      quads(this.lists.mist);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(true);
    }

    programs.finish.use({ uPicture: [0, picture.composed], uPixel: pixel });
    screen(null, picture.width, picture.height);
    if (this.isSoftware) {
      this.finished = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
    }
  }

  /** An empty picture. */
  clear(colors: Colors): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(...colors.background, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  dispose(): void {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
