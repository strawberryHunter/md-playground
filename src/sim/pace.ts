/** How many steps to do between two pictures, so that they come at the wanted pace. */
export class Pace {
  private last = -1;
  steps = 1;

  next(now: number, wantedMs: number): number {
    if (this.last >= 0) {
      const factor = wantedMs / Math.max(0.5, now - this.last);
      // Never more than double or half at once: a single slow step says little
      this.steps = Math.max(1, Math.min(2000, Math.round(this.steps * Math.min(2, Math.max(0.5, factor)))));
    }
    this.last = now;
    return this.steps;
  }

  /** After a pause the time that has passed says nothing. */
  forget(): void {
    this.last = -1;
  }
}
