/** Finds the atom under the pointer. */
export type Vec3 = [number, number, number];

export interface Hit {
  atom: number;
  /** along the ray, nm */
  distance: number;
}

/**
 * The first sphere a ray hits. When it hits none, the one it passes closest by, if that is within `slack` radians as
 * seen from the origin: a finger is thicker than an atom.
 */
export function pick(origin: Vec3, direction: Vec3, positions: Float32Array, radii: Float32Array, slack: number): Hit | null {
  let best: Hit | null = null;
  let near: Hit | null = null;
  let nearAngle = slack;
  for (let i = 0; i < radii.length; i++) {
    const radius = radii[i];
    if (radius <= 0) continue;
    const x = positions[3 * i] - origin[0];
    const y = positions[3 * i + 1] - origin[1];
    const z = positions[3 * i + 2] - origin[2];
    const along = x * direction[0] + y * direction[1] + z * direction[2];
    if (along <= 0) continue;
    const off2 = x * x + y * y + z * z - along * along;
    if (off2 < radius * radius) {
      const distance = along - Math.sqrt(radius * radius - off2);
      if (!best || distance < best.distance) best = { atom: i, distance };
    } else if (!best) {
      const angle = (Math.sqrt(off2) - radius) / along;
      if (angle < nearAngle) {
        nearAngle = angle;
        near = { atom: i, distance: along };
      }
    }
  }
  return best ?? near;
}
