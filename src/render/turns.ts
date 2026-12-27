/**
 * Without a graphics card the processor draws the pictures, and would do little else: the engine, which needs it as
 * well, would all but stand still. So after each picture the engine gets twice as long as the picture took.
 */
export class Turns {
  private began = 0;
  /** null: the picture is not finished yet */
  private next: number | null = 0;

  /** ms. Whether it is time for the next picture; `isDrawing`: whether the last one is still being drawn. */
  isDue(now: number, isDrawing: boolean): boolean {
    if (this.next === null) {
      if (isDrawing) return false;
      // The first picture takes seconds, because the shaders are made for it
      this.next = now + Math.min(300, 2 * (now - this.began));
    }
    return now >= this.next;
  }

  begin(now: number): void {
    this.began = now;
    this.next = null;
  }
}
