/** Records what is on the screen as an MP4, on this computer: WebCodecs for the pictures, mp4-muxer for the file. */
import { ArrayBufferTarget, Muxer } from "mp4-muxer";

export interface Caption {
  title: string;
  /** at the lower left */
  numbers: string;
  /** at the lower right */
  source: string;
  ink: string;
  muted: string;
  /** lies around the letters, so that they can be read in front of molecules */
  background: string;
}

/** H.264 at level 4.2, which allows 1920 x 1080 at 60 pictures per second; the better profiles first. */
const CODECS = ["avc1.64002a", "avc1.4d002a", "avc1.42002a"];
const MOST_PIXELS = 1920 * 1080;
const FPS = 30;
const BITRATE = 10_000_000;
export const LONGEST_SECONDS = 120;

export const canRecord = (): boolean => typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined" && typeof OffscreenCanvas !== "undefined";

/** The part of the picture that is filmed, in shares of its width and height. */
export interface Part {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The largest part whose middle is the middle of what the page leaves uncovered; `insets` in pixels. */
export function middlePart(width: number, height: number, insets: { top: number; right: number; bottom: number; left: number }): Part {
  const along = (size: number, before: number, after: number): [number, number] => {
    const middle = (before + size - after) / 2;
    const half = Math.min(middle, size - middle);
    return [(middle - half) / size, (2 * half) / size];
  };
  const [x, w] = along(width, insets.left, insets.right);
  const [y, h] = along(height, insets.top, insets.bottom);
  return { x, y, width: w, height: h };
}

/** Even sides, as H.264 wants them, and no more pixels than the level allows. */
export function sizeFor(width: number, height: number): [number, number] {
  const scale = Math.min(1, Math.sqrt(MOST_PIXELS / (width * height)));
  return [2 * Math.floor((width * scale) / 2), 2 * Math.floor((height * scale) / 2)];
}

export class Recorder {
  private firstAt = -1;
  private lastAt = -1;
  private count = 0;
  private failure: Error | null = null;

  private constructor(
    private readonly encoder: VideoEncoder,
    private readonly muxer: Muxer<ArrayBufferTarget>,
    private readonly canvas: OffscreenCanvas,
    private readonly context: OffscreenCanvasRenderingContext2D,
    private readonly part: Part,
  ) {}

  static async start(source: HTMLCanvasElement, part: Part): Promise<Recorder> {
    if (!canRecord()) throw new Error("This browser cannot record: it has no WebCodecs. Chrome, Edge, Safari and Firefox 130 or newer have it.");
    const [width, height] = sizeFor(source.width * part.width, source.height * part.height);
    let codec: string | null = null;
    for (const name of CODECS) {
      codec ??= (await VideoEncoder.isConfigSupported({ codec: name, width, height, bitrate: BITRATE, framerate: FPS })).supported ? name : null;
    }
    if (!codec) throw new Error(`This browser cannot make an H.264 video of ${width} x ${height}.`);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("The browser gave no canvas to draw the video on.");
    const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: "avc", width, height, frameRate: FPS }, fastStart: "in-memory", firstTimestampBehavior: "offset" });
    let recorder = null as Recorder | null;
    const encoder = new VideoEncoder({
      // What goes wrong in here would be lost: nobody waits for this function
      output: (chunk, meta) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (error) {
          if (recorder) recorder.failure ??= error instanceof Error ? error : new Error(String(error));
        }
      },
      error: (error) => {
        if (recorder) recorder.failure ??= error;
      },
    });
    encoder.configure({ codec, width, height, bitrate: BITRATE, framerate: FPS, latencyMode: "quality" });
    const made = new Recorder(encoder, muxer, canvas, context, part);
    recorder = made;
    return made;
  }

  /** seconds so far */
  get seconds(): number {
    return this.firstAt < 0 ? 0 : (this.lastAt - this.firstAt) / 1000;
  }

  /** To be called right after the picture was drawn, while the browser still has it. */
  take(source: HTMLCanvasElement, caption: Caption, now: number): void {
    if (this.failure) throw this.failure;
    // Half a picture of slack, so that a screen with 60 pictures per second gives every second one
    if (this.lastAt >= 0 && now - this.lastAt < 1000 / FPS - 8) return;
    // When the encoder falls behind, pictures are left out here: in its own "realtime" mode it may leave out all of them
    if (this.encoder.encodeQueueSize > 6) return;
    if (this.firstAt < 0) this.firstAt = now;
    this.lastAt = now;
    const { canvas, context, part } = this;
    context.drawImage(source, part.x * source.width, part.y * source.height, part.width * source.width, part.height * source.height, 0, 0, canvas.width, canvas.height);
    write(context, canvas.width, canvas.height, caption);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((now - this.firstAt) * 1000), duration: Math.round(1e6 / FPS) });
    this.encoder.encode(frame, { keyFrame: this.count % (2 * FPS) === 0 });
    this.count++;
    frame.close();
  }

  async finish(): Promise<Uint8Array> {
    if (this.count === 0) throw new Error("Nothing was recorded.");
    await this.encoder.flush();
    if (this.failure) throw this.failure;
    this.encoder.close();
    this.muxer.finalize();
    return new Uint8Array(this.muxer.target.buffer);
  }
}

function write(context: OffscreenCanvasRenderingContext2D, width: number, height: number, caption: Caption): void {
  const unit = Math.min(width, height) / 100;
  const edge = 4 * unit;
  context.strokeStyle = caption.background;
  context.lineJoin = "round";
  context.lineWidth = 1.4 * unit;
  const put = (text: string, x: number, y: number, color: string, size: number, weight: number) => {
    context.font = `${weight} ${(size * unit).toFixed(1)}px "Atkinson Hyperlegible Next Variable", system-ui, sans-serif`;
    context.fillStyle = color;
    context.strokeText(text, x, y);
    context.fillText(text, x, y);
  };
  context.textAlign = "left";
  context.textBaseline = "top";
  put(caption.title, edge, edge, caption.ink, 4.2, 650);
  context.textBaseline = "alphabetic";
  put(caption.numbers, edge, height - edge, caption.ink, 3.2, 500);
  context.textAlign = "right";
  put(caption.source, width - edge, height - edge, caption.muted, 2.3, 400);
}
