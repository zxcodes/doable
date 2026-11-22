// The voice orb's fragment shader, ported from the approved mock (.amp/mocks/doable-orb.html).
// A ray-marched flame volume inside a sphere with no shell, a glow bleeding into the page, and an
// optional progress ring. Dark pages get additive-looking light (alpha is its brightest channel); light pages get the flames laid
// over a soft glow in the page's ink.
export const ORB_VERTEX = "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }";

export const ORB_FRAGMENT = `precision highp float;

uniform vec2  uRes;
uniform float uR;        // sphere radius in canvas half-units
uniform float uScale;    // flame feature scale (smaller orb = bigger features)
uniform float uSteps;
uniform float uFlow;     // accumulated flow phase
uniform float uSpin;     // accumulated spin angle
uniform float uTwist;
uniform float uEnergy;
uniform float uExtent;
uniform float uSwell;
uniform float uLight;
uniform float uRing;
uniform float uProg;
uniform vec3  uC0, uC1, uC2, uGlow, uRingCol, uBands;
uniform vec3  uGlowTail; // the halo's outer tail, leaning toward the palette's accent
uniform vec3  uInk;      // the page's foreground: the light page's soft dark glow
uniform float uInkA;

const float TAU = 6.28318530718;
const float FREQ = 2.5, GAIN0 = 6.5, GAIN1 = 11.5, SOFT0 = 2.4, SOFT1 = 1.6, CORE = 0.10, ABSORB = 1.1;
const mat2 RA = mat2(0.6216, -0.7833, 0.7833, 0.6216);
const mat2 RB = mat2(0.8253, -0.5646, 0.5646, 0.8253);

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float gyr(vec3 p) { return dot(sin(p), cos(p.yzx)); }

// Fluid-like domain warp: each octave pushes the point along a rotated sine field.
vec3 warp(vec3 p, float t) {
  float f = 1.2, a = 0.85;
  for (int i = 0; i < 4; i++) {
    p += a * sin(p.yzx * f + t * vec3(1.0, 1.31, 0.83) + float(i) * 1.7);
    p.xy = RA * p.xy;
    p.yz = RB * p.yz;
    f *= 1.52; a *= 0.6;
  }
  return p;
}

// A flame sheet around the iso-surface f = 0: a crisp leading edge on the positive side, a hot lip and a
// long soft tail on the negative side. sheetI is its antiderivative, so each march segment is integrated
// exactly and edges stay clean without dithering.
const float LIP = 1.6, LIPK = 7.0, EDGE = 26.0;
float sheet(float f, float soft) {
  return f > 0.0 ? (1.0 + LIP) * exp(-f * EDGE) : exp(f * soft) + LIP * exp(f * LIPK);
}
float sheetI(float f, float soft) {
  return f > 0.0
    ? 1.0 / soft + LIP / LIPK + (1.0 + LIP) * (1.0 - exp(-f * EDGE)) / EDGE
    : exp(f * soft) / soft + LIP * exp(f * LIPK) / LIPK;
}
vec3 sheetAvg(vec3 a, vec3 b, float soft) {
  vec3 o;
  vec3 d = b - a;
  o.x = abs(d.x) < 0.002 ? sheet(0.5 * (a.x + b.x), soft) : (sheetI(b.x, soft) - sheetI(a.x, soft)) / d.x;
  o.y = abs(d.y) < 0.002 ? sheet(0.5 * (a.y + b.y), soft) : (sheetI(b.y, soft) - sheetI(a.y, soft)) / d.y;
  o.z = abs(d.z) < 0.002 ? sheet(0.5 * (a.z + b.z), soft) : (sheetI(b.z, soft) - sheetI(a.z, soft)) / d.z;
  return o;
}

vec3 flameSpace(vec3 p0, float rho) {
  vec3 p = p0;
  p.xz = rot(uSpin + uTwist * (1.0 - rho) * 1.7) * p.xz;
  p.xy = rot(0.5 * sin(uFlow * 0.23) + uTwist * 0.45 * p.y) * p.xy;
  return warp(p * FREQ * uScale + vec3(0.0, -uFlow * 0.22, 0.0), uFlow);
}
vec3 fields(vec3 q) {
  return vec3(
    gyr(q * 1.55 + vec3(0.3, 1.9, 4.2) + uBands.x * 0.9),
    gyr(q.zxy * 1.35 + vec3(3.1, 0.4, 1.7) - uBands.y * 0.9),
    gyr(q.yzx * 1.75 + vec3(5.2, 2.6, 0.9) + uBands.z * 0.9));
}

vec4 flames(vec3 ro, vec3 rd, float tmax) {
  float dt = tmax / uSteps;
  vec3 acc = vec3(0.0);
  float T = 1.0;
  float gain = GAIN0 + GAIN1 * uEnergy;
  float soft = mix(SOFT0, SOFT1, clamp(uEnergy, 0.0, 1.0));
  vec3 bandGain = 0.75 + 0.9 * uBands;
  vec3 fPrev = fields(flameSpace(ro, 1.0));
  for (int i = 1; i < 49; i++) {
    if (float(i) > uSteps) break;
    vec3 p0 = ro + rd * (float(i) * dt);
    float rho = length(p0);
    vec3 q = flameSpace(p0, rho);
    vec3 f = fields(q);
    vec3 pm = p0 - rd * (0.5 * dt);
    float rm = length(pm);
    float env = (1.0 - smoothstep(uExtent * 0.30, uExtent * 1.08, rm)) * (1.0 - smoothstep(0.66, 0.99, rm));
    if (env > 0.001) {
      float centre = 0.55 * (1.0 - smoothstep(0.0, 0.6, rm));
      vec3 m = smoothstep(-0.75, 0.35, centre + vec3(gyr(q.zxy * 0.8 + 2.0), gyr(q.yzx * 0.7 + 5.0), gyr(q * 0.75 + 8.0)));
      vec3 e = sheetAvg(fPrev, f, soft) * m * bandGain;
      float depth = mix(0.40, 1.0, smoothstep(-0.7, 0.7, pm.z));
      vec3 em = uC0 * e.x + uC1 * e.y + uC2 * e.z;
      float dens = e.x + e.y + e.z;
      em += (uC0 + uC1 + uC2) * CORE * exp(-rm * rm * 7.0) * (0.35 + dens);
      acc += T * em * env * depth * gain * dt;
      T *= exp(-dens * env * dt * ABSORB);
    }
    fPrev = f;
  }
  return vec4(acc, T);
}

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / (0.5 * uRes);
  float px = 2.0 / uRes.x;
  float R = uR * (1.0 + 0.045 * uSwell);
  float r = length(uv);
  float n01 = ign(gl_FragCoord.xy);
  float edgeFade = 1.0 - smoothstep(0.78, 1.0, r);
  float E = uEnergy;

  // ---------- flames: no shell, just a spherical falloff of density ----------
  vec3 fl = vec3(0.0);
  vec3 sheen = vec3(0.0);
  vec2 s = uv / R;
  float r1 = length(s);
  if (r1 < 0.999) {
    float z = sqrt(1.0 - r1 * r1);
    vec3 n = vec3(s, z);
    vec4 f4 = flames(n, vec3(0.0, 0.0, -1.0), 2.0 * z);
    fl = f4.rgb;
    // tone map: keep hue in the mid range, let only true pile-ups burn to white (never on a light page)
    float pk = max(fl.r, max(fl.g, fl.b)) + 1e-4;
    vec3 keep = fl / pk * (1.0 - exp(-pk * 1.1));
    fl = mix(keep, 1.0 - exp(-fl * 0.9), mix(0.46, 0.06, uLight));
    fl = mix(fl, fl * fl * (3.0 - 2.0 * fl), 0.45);
    // the faintest hint of a sphere: a soft key sheen and a whisper of limb light, both fading out before the edge
    vec3 L = normalize(vec3(-0.46, 0.62, 0.64));
    float nl = max(dot(n, L), 0.0);
    float limb = pow(1.0 - z, 3.0) * (1.0 - smoothstep(0.80, 0.995, r1));
    sheen = (vec3(1.0) * pow(nl, 22.0) * 0.050 + uGlow * limb * 0.16) * (0.35 + E);
  }

  // ---------- glow bleeding into the page ----------
  float gr = r / R;
  vec3 g = (uGlow * 0.34 * exp(-gr * gr * 1.7) + uGlowTail * 0.13 * exp(-gr * gr * 0.62)) * (0.05 + 0.30 * E + 0.75 * E * E) * edgeFade;

  // dark page: additive-looking light with alpha = its brightest channel (valid premultiplied output; zero alpha vanishes in some compositors)
  vec3 dRgb = fl + g + sheen + (n01 - 0.5) / 255.0;

  // light page: saturated flames laid over the page by their own density and a tinted halo, over a soft
  // dark glow in the page's own ink so they read as emitted light without a hard disc
  float fpk = max(fl.r, max(fl.g, fl.b));
  vec3 hc = fl / max(fpk, 1e-4);
  float hl = dot(hc, vec3(0.299, 0.587, 0.114));
  hc = clamp(mix(vec3(hl), hc, 1.45), 0.0, 1.0) * mix(1.0, 0.86, smoothstep(0.5, 1.0, fpk));
  // pale (silver) flames would vanish on a light page, so they turn to graphite there
  float fsat = 1.0 - min(hc.r, min(hc.g, hc.b));
  hc *= mix(0.30, 1.0, smoothstep(0.15, 0.6, fsat));
  float fa = clamp(fpk * 1.5, 0.0, 1.0);
  float gm = max(g.r, max(g.g, g.b));
  vec3 gc = g / max(gm, 1e-4);
  float gsat = 1.0 - min(gc.r, min(gc.g, gc.b));
  float ga = clamp(gm * 1.15 * exp(-gr * gr * 0.9) * smoothstep(0.1, 0.6, gsat) + (n01 - 0.5) / 255.0, 0.0, 0.6);
  float ia = uInkA * (exp(-gr * gr * 1.6) * 0.8 + exp(-gr * gr * 0.7) * 0.2) * edgeFade * (0.75 + 0.35 * E);
  vec3 lRgb = hc * fa + gc * ga * (1.0 - fa);
  float lA = fa + ga * (1.0 - fa);
  lRgb = lRgb + uInk * ia * (1.0 - lA);
  lA = lA + ia * (1.0 - lA);

  vec3 oRgb = mix(max(dRgb, 0.0), lRgb, uLight);
  vec3 dC = clamp(dRgb, 0.0, 1.0);
  float dA = max(dC.r, max(dC.g, dC.b));
  float oA = mix(dA, lA, uLight);

  if (uRing > 0.002) {
    float rr = R + 0.055;
    float w = 0.0048;
    float band = 1.0 - smoothstep(w, w + px, abs(r - rr));
    float ang = atan(uv.x, uv.y);
    float a01 = (ang < 0.0 ? ang + TAU : ang) / TAU;
    float lit = (1.0 - smoothstep(uProg - 0.004, uProg + 0.004, a01)) * step(0.0005, uProg);
    float ha2 = uProg * TAU;
    vec2 head = rr * vec2(sin(ha2), cos(ha2));
    float cap = (1.0 - smoothstep(w, w + px, length(uv - head))) * step(0.0005, uProg);
    float ra = clamp(band * (0.14 + 0.86 * lit) + cap, 0.0, 1.0) * uRing;
    float hg = exp(-length(uv - head) * 30.0) * 0.5 * uRing * step(0.0005, uProg) * (1.0 - uLight);
    oRgb = oRgb * (1.0 - ra) + uRingCol * ra + uGlow * hg;
    oA = oA * (1.0 - ra) + ra;
  }

  gl_FragColor = vec4(clamp(oRgb, 0.0, 1.0), clamp(oA, 0.0, 1.0));
}
`;
