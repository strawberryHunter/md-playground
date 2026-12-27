/** How many atoms a run input file (.tpr) is for. Its first lines are plain XDR in every version since 4.6. */
export function atomsIn(tpr: Uint8Array): number {
  const view = new DataView(tpr.buffer, tpr.byteOffset, tpr.byteLength);
  let at = 0;
  const int = () => view.getInt32((at += 4) - 4);
  const string = () => {
    int(); // the size with the closing 0
    const length = int();
    const start = at;
    at += 4 * Math.ceil(length / 4);
    return new TextDecoder().decode(tpr.subarray(start, start + length));
  };
  // The first two numbers are small, or the lengths would lead anywhere
  if (tpr.byteLength < 100 || view.getInt32(4) > 60 || !string().startsWith("VERSION")) throw new Error("This is not a .tpr file from GROMACS.");
  int(); // bytes in a real number
  const version = int();
  int(); // generation
  if (version >= 81) string(); // "release"
  return int();
}
