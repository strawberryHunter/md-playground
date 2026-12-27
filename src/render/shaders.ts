/** GLSL ES 3.00. Atoms and bonds are drawn as exact spheres and cylinders on small quads, not as triangles. */

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

/** Positions and looks lie in textures 1024 texels wide, so that a bond only has to know the numbers of its atoms. */
const POINTS = `
uniform sampler2D uPositions; // xyz, nm
uniform sampler2D uLooks;     // color, radius in nm
uniform mat4 uView;
uniform mat4 uProjection;
uniform ivec2 uHeld;          // atoms [x, y) are held or pointed at
ivec2 at(int i) { return ivec2(i & 1023, i >> 10); }
vec3 place(int i) { return (uView * vec4(texelFetch(uPositions, at(i), 0).xyz, 1.0)).xyz; }
float held(int i) { return i >= uHeld.x && i < uHeld.y ? 1.0 : 0.0; }
const vec2 CORNERS[4] = vec2[4](vec2(-1, -1), vec2(1, -1), vec2(-1, 1), vec2(1, 1));
`;

const SURFACE = `
uniform mat4 uProjection;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
void surface(vec3 p, vec3 normal, vec3 color, float held) {
  gl_FragDepth = 0.5 * (uProjection[2][2] * p.z + uProjection[3][2]) / -p.z + 0.5;
  oColor = vec4(color, 1.0);
  oNormal = vec4(normal * 0.5 + 0.5, held);
}
`;

export const SPHERE_VERTEX = `${HEAD}${POINTS}
layout(location = 0) in int aAtom;
flat out vec3 vCenter;
flat out float vRadius;
flat out vec3 vColor;
flat out float vHeld;
out vec3 vPoint;
void main() {
  vec4 look = texelFetch(uLooks, at(aAtom), 0);
  vCenter = place(aAtom);
  vRadius = look.a;
  vColor = look.rgb;
  vHeld = held(aAtom);
  // The quad faces the eye and is as large as the outline of the sphere seen in perspective
  vec3 forward = normalize(vCenter);
  vec3 right = normalize(cross(forward, vec3(0, 1, 0)));
  vec3 up = cross(right, forward);
  float d2 = dot(vCenter, vCenter);
  float size = vRadius * sqrt(d2 / max(d2 - vRadius * vRadius, 1e-6));
  vec2 corner = CORNERS[gl_VertexID] * size;
  vPoint = vCenter + right * corner.x + up * corner.y;
  gl_Position = uProjection * vec4(vPoint, 1.0);
}`;

export const SPHERE_FRAGMENT = `${HEAD}${SURFACE}
flat in vec3 vCenter;
flat in float vRadius;
flat in vec3 vColor;
flat in float vHeld;
in vec3 vPoint;
void main() {
  vec3 ray = normalize(vPoint);
  float along = dot(ray, vCenter);
  float inside = along * along - dot(vCenter, vCenter) + vRadius * vRadius;
  if (inside < 0.0) discard;
  vec3 p = ray * (along - sqrt(inside));
  surface(p, (p - vCenter) / vRadius, vColor, vHeld);
}`;

export const BOND_VERTEX = `${HEAD}${POINTS}
layout(location = 0) in ivec2 aAtoms;
layout(location = 1) in float aRadius;
flat out vec3 vA;
flat out vec3 vB;
flat out float vRadius;
flat out vec3 vColorA;
flat out vec3 vColorB;
flat out float vHeld;
out vec3 vPoint;
void main() {
  vA = place(aAtoms.x);
  vB = place(aAtoms.y);
  vRadius = aRadius;
  vColorA = texelFetch(uLooks, at(aAtoms.x), 0).rgb;
  vColorB = texelFetch(uLooks, at(aAtoms.y), 0).rgb;
  vHeld = held(aAtoms.x);
  vec3 middle = 0.5 * (vA + vB);
  vec3 side = cross(vB - vA, middle);
  // Seen from its end any side will do
  side = dot(side, side) > 1e-10 ? normalize(side) : vec3(1, 0, 0);
  vec3 ahead = normalize(cross(middle, side));
  if (dot(ahead, vB - vA) < 0.0) ahead = -ahead;
  vec2 corner = CORNERS[gl_VertexID];
  vec3 end = corner.y < 0.0 ? vA : vB;
  // In front of the cylinder, so that perspective makes the quad a little larger than its outline
  vPoint = end - normalize(end) * vRadius + (side * corner.x + ahead * corner.y) * vRadius * 1.1;
  gl_Position = uProjection * vec4(vPoint, 1.0);
}`;

export const BOND_FRAGMENT = `${HEAD}${SURFACE}
flat in vec3 vA;
flat in vec3 vB;
flat in float vRadius;
flat in vec3 vColorA;
flat in vec3 vColorB;
flat in float vHeld;
in vec3 vPoint;
void main() {
  vec3 ray = normalize(vPoint);
  vec3 axis = vB - vA;
  float axis2 = dot(axis, axis);
  float axisRay = dot(axis, ray);
  float axisEye = -dot(axis, vA);
  float k2 = axis2 - axisRay * axisRay;
  float k1 = -axis2 * dot(vA, ray) - axisEye * axisRay;
  float k0 = axis2 * dot(vA, vA) - axisEye * axisEye - vRadius * vRadius * axis2;
  float inside = k1 * k1 - k2 * k0;
  if (inside < 0.0 || k2 <= 0.0) discard;
  float t = (-k1 - sqrt(inside)) / k2;
  float along = (axisEye + t * axisRay) / axis2;
  if (along < 0.0 || along > 1.0) discard;
  vec3 p = ray * t;
  surface(p, (p - vA - axis * along) / vRadius, along < 0.5 ? vColorA : vColorB, vHeld);
}`;

export const SCREEN_VERTEX = `${HEAD}
out vec2 vUv;
void main() {
  vUv = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}`;

const DEPTH = `
uniform sampler2D uDepth;
uniform mat4 uProjection;
float depthAt(vec2 uv) {
  float ndc = 2.0 * texture(uDepth, uv).r - 1.0;
  return uProjection[3][2] / (ndc + uProjection[2][2]); // distance in front of the eye, nm
}
vec3 pointAt(vec2 uv) {
  float d = depthAt(uv);
  return vec3((2.0 * uv - 1.0) * d / vec2(uProjection[0][0], uProjection[1][1]), -d);
}
`;

/** How much of the sky every point sees, after McGuire et al., "Scalable Ambient Obscurance" (2012). */
export const SHADE_FRAGMENT = `${HEAD}${DEPTH}
uniform sampler2D uNormals;
uniform vec2 uReach; // nm: near and far
in vec2 vUv;
out vec4 oShade;
const int SAMPLES = 12;
float open(vec3 p, vec3 n, float reach, float spin) {
  float size = reach * uProjection[1][1] / -p.z * 0.5;
  float aspect = uProjection[0][0] / uProjection[1][1];
  float sum = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float part = (float(i) + 0.5) / float(SAMPLES);
    float angle = part * 6.2831853 * 5.0 + spin;
    vec3 v = pointAt(vUv + vec2(cos(angle) * aspect, sin(angle)) * part * size) - p;
    float d2 = dot(v, v);
    float f = max(reach * reach - d2, 0.0) / (reach * reach);
    sum += f * f * f * max((dot(v, n) - 0.02 * reach) / (d2 + 0.0004), 0.0) * reach;
  }
  return max(0.0, 1.0 - sum * 3.4 / float(SAMPLES));
}
void main() {
  if (texture(uDepth, vUv).r >= 1.0) { oShade = vec4(1); return; }
  vec3 p = pointAt(vUv);
  vec3 n = normalize(texture(uNormals, vUv).xyz * 2.0 - 1.0);
  float spin = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  oShade = vec4(open(p, n, uReach.x, spin), open(p, n, uReach.y, spin), 0, 1);
}`;

/** Smooths the noise of the shade without carrying it over edges. */
export const BLUR_FRAGMENT = `${HEAD}${DEPTH}
uniform sampler2D uShade;
uniform vec2 uStep;
uniform float uSharp; // nm
in vec2 vUv;
out vec4 oShade;
void main() {
  float d = depthAt(vUv);
  vec2 sum = texture(uShade, vUv).rg;
  float weight = 1.0;
  for (int i = -3; i <= 3; i++) {
    if (i == 0) continue;
    vec2 uv = vUv + float(i) * uStep;
    float w = exp(-float(i * i) / 8.0) * max(0.0, 1.0 - abs(depthAt(uv) - d) / uSharp);
    sum += texture(uShade, uv).rg * w;
    weight += w;
  }
  oShade = vec4(sum / weight, 0, 1);
}`;

export const COMPOSE_FRAGMENT = `${HEAD}${DEPTH}
uniform sampler2D uColors;
uniform sampler2D uNormals;
uniform sampler2D uShade;
uniform vec2 uPixel;
uniform vec3 uBackground;
uniform vec3 uInk;     // of outlines and deep shade
uniform vec3 uAccent;  // around what is held
uniform vec2 uFog;     // distances at which it begins and at which it is full, nm
uniform float uEdge;   // a step in depth that is drawn as an outline, nm
uniform float uDark;   // 1 on a dark page
in vec2 vUv;
out vec4 oColor;
void main() {
  float held = 0.0;
  float step_ = 0.0;
  float here = depthAt(vUv);
  bool empty = texture(uDepth, vUv).r >= 1.0;
  float isHeld = empty ? 0.0 : texture(uNormals, vUv).a;
  for (int i = 0; i < 8; i++) {
    float angle = float(i) * 0.7853982;
    vec2 direction = vec2(cos(angle), sin(angle));
    float d = depthAt(vUv + direction * uPixel);
    step_ = max(step_, d - here);
    vec2 far = vUv + direction * uPixel * 3.0;
    if (texture(uDepth, far).r < 1.0) held = max(held, texture(uNormals, far).a);
  }
  vec3 color = uBackground;
  if (!empty) {
    vec4 surface = texture(uColors, vUv);
    vec3 n = normalize(texture(uNormals, vUv).xyz * 2.0 - 1.0);
    vec2 shade = texture(uShade, vUv).rg;
    float open = mix(0.12, 1.0, shade.x) * mix(0.3, 1.0, shade.y);
    float light = max(dot(n, normalize(vec3(-0.4, 0.62, 0.68))), 0.0);
    float shine = pow(max(dot(n, normalize(vec3(-0.22, 0.36, 0.9))), 0.0), 40.0);
    // Deep places keep their hue and only get darker
    vec3 deep = surface.rgb * surface.rgb * mix(uInk, vec3(1), 0.35);
    color = mix(deep, surface.rgb * (0.7 + 0.38 * light), open);
    color += 0.05 * shine * open;
    color = mix(color, mix(color, uInk, 0.55), smoothstep(uEdge, 3.0 * uEdge, step_) * (1.0 - 0.5 * uDark));
    color = mix(color, uBackground, 0.72 * smoothstep(uFog.x, uFog.y, here));
  }
  // A line around what is held, also where it lies behind something else's edge
  color = mix(color, uAccent, 0.95 * held * (1.0 - isHeld));
  oColor = vec4(color, 1.0);
}`;

/** Water: soft discs that hide nothing. */
export const MIST_VERTEX = `${HEAD}${POINTS}
layout(location = 0) in int aAtom;
uniform vec2 uFog;
uniform vec3 uMiddle;
uniform vec2 uCloud; // nm from the middle: seen in full, gone
out vec2 vCorner;
flat out vec3 vColor;
flat out float vStrength;
void main() {
  vec4 look = texelFetch(uLooks, at(aAtom), 0);
  vec3 center = place(aAtom);
  vCorner = CORNERS[gl_VertexID];
  vColor = look.rgb;
  vStrength = 1.0 - 0.8 * smoothstep(uFog.x, uFog.y, -center.z);
  vec3 middle = (uView * vec4(uMiddle, 1.0)).xyz;
  vStrength *= 1.0 - smoothstep(uCloud.x, uCloud.y, distance(center, middle));
  // Water in front of the middle must not veil what is behind it
  vStrength *= 0.3 + 0.7 * smoothstep(-0.7, 0.3, middle.z - center.z);
  gl_Position = uProjection * vec4(center + vec3(vCorner * look.a, 0.0), 1.0);
}`;

export const MIST_FRAGMENT = `${HEAD}
uniform float uStrength;
in vec2 vCorner;
flat in vec3 vColor;
flat in float vStrength;
out vec4 oColor;
void main() {
  float r2 = dot(vCorner, vCorner);
  if (r2 > 1.0) discard;
  oColor = vec4(vColor, uStrength * vStrength * (1.0 - r2 * r2));
}`;

/** Smooths stair-steps along edges (a short form of T. Lottes' FXAA) and puts the picture on the page. */
export const FINISH_FRAGMENT = `${HEAD}
uniform sampler2D uPicture;
uniform vec2 uPixel;
in vec2 vUv;
out vec4 oColor;
float light(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec3 middle = texture(uPicture, vUv).rgb;
  float nw = light(texture(uPicture, vUv + vec2(-1, 1) * uPixel).rgb);
  float ne = light(texture(uPicture, vUv + vec2(1, 1) * uPixel).rgb);
  float sw = light(texture(uPicture, vUv + vec2(-1, -1) * uPixel).rgb);
  float se = light(texture(uPicture, vUv + vec2(1, -1) * uPixel).rgb);
  float m = light(middle);
  float low = min(m, min(min(nw, ne), min(sw, se)));
  float high = max(m, max(max(nw, ne), max(sw, se)));
  if (high - low < 0.03) { oColor = vec4(middle, 1.0); return; }
  vec2 direction = vec2((sw + se) - (nw + ne), (nw + sw) - (ne + se));
  float scale = 1.0 / (min(abs(direction.x), abs(direction.y)) + max((nw + ne + sw + se) * 0.03125, 0.0078125));
  direction = clamp(direction * scale, -8.0, 8.0) * uPixel;
  vec3 a = 0.5 * (texture(uPicture, vUv - direction / 6.0).rgb + texture(uPicture, vUv + direction / 6.0).rgb);
  vec3 b = 0.5 * a + 0.25 * (texture(uPicture, vUv - direction * 0.5).rgb + texture(uPicture, vUv + direction * 0.5).rgb);
  float lb = light(b);
  oColor = vec4(lb < low || lb > high ? a : b, 1.0);
}`;

/** The frame of the box: lines a fixed number of pixels wide. */
export const LINE_VERTEX = `${HEAD}${POINTS}
layout(location = 0) in ivec2 aAtoms;
uniform vec2 uHalfWidth; // in clip space
uniform vec2 uFog;
out float vAcross;
flat out float vStrength;
void main() {
  vec4 a = uProjection * vec4(place(aAtoms.x), 1.0);
  vec4 b = uProjection * vec4(place(aAtoms.y), 1.0);
  vec2 along = normalize((b.xy / b.w - a.xy / a.w) / uHalfWidth);
  vec2 corner = CORNERS[gl_VertexID];
  vec4 end = corner.y < 0.0 ? a : b;
  vAcross = corner.x;
  vStrength = 1.0 - 0.65 * smoothstep(uFog.x, uFog.y, end.w);
  gl_Position = end + vec4(vec2(-along.y, along.x) * uHalfWidth * corner.x * end.w, 0.0, 0.0);
}`;

export const LINE_FRAGMENT = `${HEAD}
uniform vec3 uColor;
in float vAcross;
flat in float vStrength;
out vec4 oColor;
void main() {
  oColor = vec4(uColor, vStrength * (1.0 - smoothstep(0.35, 1.0, abs(vAcross))));
}`;
