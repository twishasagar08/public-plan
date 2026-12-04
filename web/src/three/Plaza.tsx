/* The plaza: an obelisk sundial whose shadow is the plan's clock. Hour marks carved around it are tranches; the glass
   vault is the Bloxchain account; the pink fountain is the Uniswap market. A simulation (labelled on the page) runs
   the plan on its own; the scroll story overrides it chapter by chapter. All particles move in vertex shaders. */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { plaza, type Hud } from "./store";

const N_MARKS = 4;
const VAULT = new THREE.Vector3(-6.6, 0, -2.2);
const FOUNTAIN = new THREE.Vector3(6.6, 0, -2.2);
const markAngle = (i: number) => Math.PI - (Math.PI * (i + 0.5)) / N_MARKS;
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const NOISE = /* glsl */ `
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 5; i++){ v += a*noise(p); p *= 2.03; a *= .5; } return v; }
`;

/* ---------- the paved plaza with the dial, the shadow and the cooling-off arc, all in one shader ---------- */
const groundFrag = /* glsl */ `
uniform float uTime, uShadowAng, uShadowLen, uArc, uNext;
uniform vec4 uSold; // per mark: 0 unsold, 1 swap, 2 auction
uniform vec3 uFog;
varying vec3 vP;
${NOISE}
float ring(float d, float w){ return smoothstep(w, 0., abs(d)); }
void main(){
  vec2 p = vP.xz; float r = length(p); float a = atan(p.y, p.x);
  float g = fbm(p * 2.6) * .55 + fbm(p * .45 + 7.) * .45;
  vec3 sand = vec3(.93, .80, .60), deep = vec3(.78, .58, .36);
  vec3 col = mix(deep, sand, g);
  // pavers laid in rings beyond the dial, each ring cut into blocks
  if (r > 5.8) {
    float rw = 1.25, rr = (r - 5.8) / rw, fr = fract(rr), seg = floor(rr);
    float n = 8. + seg * 7., fa = fract(a / 6.2831853 * n + hash(vec2(seg, 3.)));
    float jd = min(min(fr, 1. - fr) * rw, min(fa, 1. - fa) * 6.2831853 * r / n);
    col *= mix(.94 + .1 * hash(vec2(seg, floor(a / 6.2831853 * n + hash(vec2(seg, 3.))))), .62, smoothstep(.045, .0, jd));
  } else {
    col = mix(col, vec3(.96, .86, .68), .45); // polished dial face
  }
  col *= 1. - .35 * ring(r - 5.8, .07) - .25 * ring(r - 4.75, .03) - .25 * ring(r - 3.25, .03);
  // hour marks: tranches
  for (int i = 0; i < 4; i++) {
    float ang = 3.14159265 - 3.14159265 * (float(i) + .5) / 4.;
    vec2 m = vec2(cos(ang), sin(ang)) * 4.0;
    float d = length(p - m);
    float sold = uSold[i];
    col *= 1. - .45 * ring(d - .42, .05);
    vec3 pink = vec3(.91, .21, .56);
    if (sold > .5 && sold < 1.5) col = mix(col, pink, smoothstep(.40, .34, d) * .92);
    if (sold > 1.5) col = mix(col, pink, ring(d - .3, .09) * .95);
    if (abs(float(i) - uNext) < .1) col = mix(col, vec3(.29, .23, .47), ring(d - .5 - .04 * sin(uTime * 3.), .05) * .9);
  }
  // the obelisk's shadow: long, tapering, violet-tinted
  vec2 sd = vec2(cos(uShadowAng), sin(uShadowAng));
  float t = dot(p, sd), perp = abs(dot(p, vec2(-sd.y, sd.x)));
  float w = mix(.3, .06, clamp(t / uShadowLen, 0., 1.));
  float sh = step(0., t) * smoothstep(uShadowLen + .2, uShadowLen - .3, t) * smoothstep(w + .05, w - .05, perp);
  sh = max(sh, smoothstep(.75, .35, r)); // plinth
  col = mix(col, col * vec3(.42, .36, .62), sh * .72);
  // cooling-off arc: violet, fills while a proposed change waits
  float aa = (3.14159265 - a) / 3.14159265; // 0 at the left, 1 at the right, over the front
  float arc = ring(r - 2.35, .1) * step(0., p.y) * smoothstep(uArc + .005, uArc - .005, aa) * step(.001, uArc);
  col = mix(col, vec3(.36, .27, .66), arc * .9);
  col += vec3(.5, .35, .9) * ring(r - 2.35, .35) * step(0., p.y) * smoothstep(uArc, uArc - .02, aa) * step(.001, uArc) * .12;
  // contact shade under the vault and the fountain
  col *= 1. - .3 * smoothstep(2.4, .8, length(p - vec2(${VAULT.x.toFixed(1)}, ${VAULT.z.toFixed(1)})));
  col *= 1. - .25 * smoothstep(2.6, 1.3, length(p - vec2(${FOUNTAIN.x.toFixed(1)}, ${FOUNTAIN.z.toFixed(1)})));
  // low warm sun across the stone, fading into the page's own sand far away
  col *= .9 + .18 * smoothstep(-14., 14., p.x - p.y);
  gl_FragColor = vec4(mix(col, uFog, smoothstep(13., 30., r)), 1.);
}`;
const worldVert = /* glsl */ `varying vec3 vP; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

/* ---------- particle shaders ---------- */
const pointFrag = /* glsl */ `
varying vec3 vC; varying float vA;
void main(){ vec2 c = gl_PointCoord - .5; float d = length(c); if (d > .5) discard; gl_FragColor = vec4(vC, vA * smoothstep(.5, .1, d)); }`;

// fountain: eight arcing jets and a centre plume; uFlare swells them when a tranche arrives
const sprayVert = /* glsl */ `
attribute vec3 aSeed; uniform float uTime, uFlare, uPx; varying vec3 vC; varying float vA;
void main(){
  float jet = floor(aSeed.x * 9.), life = 1.25 + aSeed.y * .5, t = fract(uTime / life + aSeed.z) * life;
  vec3 v;
  if (jet > 7.5) v = vec3((aSeed.y - .5) * .4, 5.2 + uFlare * 3.5, (aSeed.z - .5) * .4);
  else { float an = jet / 8. * 6.2831853 + aSeed.y * .12; v = vec3(cos(an) * (.62 + uFlare * .35), 3.6 + uFlare * 1.6 + aSeed.z * .4, sin(an) * (.62 + uFlare * .35)); }
  vec3 p = vec3(${FOUNTAIN.x.toFixed(1)}, 1.55, ${FOUNTAIN.z.toFixed(1)}) + v * t + vec3(0., -4.9, 0.) * t * t;
  float wet = step(.95, p.y); // a drop that has fallen back into the basin is gone
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * (1.2 + aSeed.y) * (1. + uFlare * .6) / -mv.z;
  vC = mix(vec3(1., .55, .82), vec3(1.), aSeed.z * .6);
  vA = (.55 + .3 * uFlare) * wet;
}`;

// tokens in the vault: only the share still held is lit
const grainVert = /* glsl */ `
attribute vec3 aSeed; uniform float uTime, uHeld, uPx; varying vec3 vC; varying float vA;
void main(){
  vec3 p = vec3(${VAULT.x.toFixed(1)}, 0., ${VAULT.z.toFixed(1)}) + vec3((aSeed.x - .5) * 1.8, .45 + aSeed.y * 2.0 * (.15 + .85 * uHeld), (aSeed.z - .5) * 1.8);
  p += .04 * vec3(sin(uTime * 1.3 + aSeed.x * 40.), sin(uTime * 1.7 + aSeed.y * 30.), cos(uTime * 1.1 + aSeed.z * 50.));
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * .9 / -mv.z;
  vC = mix(vec3(.96, .72, .25), vec3(1., .9, .55), aSeed.x);
  vA = step(aSeed.y, uHeld) * .95;
}`;

// a tranche leaving the vault for the market along an arc, gold turning pink
const flowVert = /* glsl */ `
attribute vec3 aSeed; uniform float uTime, uFlow, uPx; varying vec3 vC; varying float vA;
void main(){
  float u = clamp(uFlow * 1.7 - aSeed.x * .7, 0., 1.);
  vec3 a = vec3(${VAULT.x.toFixed(1)}, 2.7, ${VAULT.z.toFixed(1)}), b = vec3(${FOUNTAIN.x.toFixed(1)}, 1.4, ${FOUNTAIN.z.toFixed(1)}), c = vec3(0., 6.8, -1.);
  vec3 p = mix(mix(a, c, u), mix(c, b, u), u);
  p += (aSeed - .5) * vec3(.5, .5, .5) * sin(u * 3.14159);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * 1.1 / -mv.z;
  vC = mix(vec3(1., .78, .3), vec3(.95, .3, .62), u);
  vA = step(.001, u) * step(u, .999) * .95;
}`;

// an off-plan sale: a red rush at the vault that bounces off its glass
const refuseVert = /* glsl */ `
attribute vec3 aSeed; uniform float uRefuse, uPx; varying vec3 vC; varying float vA;
void main(){
  float k = clamp(uRefuse * 1.3 - aSeed.x * .3, 0., 1.);
  vec3 start = vec3(${(VAULT.x + 4.5).toFixed(1)}, 1.4, ${(VAULT.z + 5.5).toFixed(1)}) + (aSeed - .5) * 1.2;
  vec3 hit = vec3(${(VAULT.x + 1.15).toFixed(1)}, 1.3 + (aSeed.y - .5) * 1.6, ${(VAULT.z + 1.15).toFixed(1)});
  vec3 away = hit + normalize(vec3(aSeed.x - .2, aSeed.y * 1.2, aSeed.z + .4)) * 3.2;
  vec3 p = k < .5 ? mix(start, hit, k * 2.) : mix(hit, away, (k - .5) * 2.);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * 1.1 / -mv.z;
  vC = vec3(.85, .2, .12);
  vA = step(.001, k) * (1. - smoothstep(.7, 1., k));
}`;

// dust in the low sun
const moteVert = /* glsl */ `
attribute vec3 aSeed; uniform float uTime, uPx; varying vec3 vC; varying float vA;
void main(){
  vec3 p = vec3((aSeed.x - .5) * 30., aSeed.y * 7., (aSeed.z - .5) * 20.);
  p += vec3(sin(uTime * .11 + aSeed.z * 20.) * 1.2, fract(uTime * .015 + aSeed.x) * 2. - 1., cos(uTime * .09 + aSeed.y * 20.));
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * .45 / -mv.z;
  float beam = smoothstep(.0, .6, sin((p.x - p.z) * .25 + 1.2) * .5 + .5);
  vC = vec3(1., .93, .75); vA = .55 * beam;
}`;

function useSeeds(n: number) {
  return useMemo(() => {
    const g = new THREE.BufferGeometry();
    const s = new Float32Array(n * 3);
    for (let i = 0; i < s.length; i++) s[i] = Math.random();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(s, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 60);
    return g;
  }, [n]);
}

function Points({ n, vert, uniforms, additive = true }: { n: number; vert: string; uniforms: Record<string, THREE.IUniform>; additive?: boolean }) {
  const geo = useSeeds(n);
  const mat = useMemo(
    () => new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: pointFrag, uniforms, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }),
    [vert, uniforms, additive],
  );
  return <points geometry={geo} material={mat} frustumCulled={false} />;
}

/* camera stations: hero, then one per story chapter */
const CAMS: [number[], number[]][] = [
  [[0, 8.4, 16], [0, -1.8, 1.2]],
  [[0, 11.5, 8.5], [0, 0, 1.2]],
  [[1.2, 6.4, 14.5], [0.6, 2.0, -1.6]],
  [[-4.5, 4.6, 8.2], [-5.2, 1.2, -1.6]],
  [[0, 13, 6.5], [0, 0, 0.8]],
];

function Scene({ onHud }: { onHud: (h: Hud) => void }) {
  const { camera, size } = useThree();
  const u = useMemo(
    () => ({
      uTime: { value: 0 }, uShadowAng: { value: Math.PI }, uShadowLen: { value: 4.4 }, uArc: { value: 0 }, uNext: { value: 0 },
      uSold: { value: new THREE.Vector4() }, uFog: { value: new THREE.Vector3(0xe3 / 255, 0xc4 / 255, 0x93 / 255) } /* raw sRGB, like the rest of this shader */, uFlare: { value: 0 }, uHeld: { value: 1 },
      uFlow: { value: 0 }, uRefuse: { value: 0 }, uPx: { value: 60 }, uGhost: { value: 0 },
    }),
    [],
  );
  const ground = useMemo(() => new THREE.ShaderMaterial({ vertexShader: worldVert, fragmentShader: groundFrag, uniforms: u }), [u]);
  const sun = useRef<THREE.DirectionalLight>(null);
  const ghost = useRef<THREE.MeshStandardMaterial>(null);
  const water = useRef<THREE.MeshStandardMaterial>(null);
  const glass = useRef<THREE.MeshPhysicalMaterial>(null);
  const sim = useRef({ t: 0, lastHud: "" });
  const look = useRef(new THREE.Vector3(...CAMS[0][1]));
  const cur = useRef({ ang: Math.PI, flow: 0, refuse: 0, arc: 0, held: 1, flare: 0, ghost: 0 });

  useEffect(() => {
    u.uPx.value = Math.min(window.devicePixelRatio, 1.5) * 34 * (size.height / 800);
  }, [size, u]);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const s = plaza;
    u.uTime.value += dt;
    // the time-lapse runs faster while the page is scrolled fast
    sim.current.t += dt * (1 + Math.min(6, s.velocity * 0.004));
    s.velocity *= 0.92;

    /* --- simulation: four tranches, then a proposed change waits out its cooling-off, then the plan restarts --- */
    const P = 6.5, t = sim.current.t, phase = Math.floor(t / P) % 5, k = (t / P) % 1;
    const sold = [0, 0, 0, 0], kinds = [1, 2, 1, 1];
    let ang: number, flow = 0, refuse = 0, arc = 0, held: number, flare = 0, next = phase;
    if (phase < 4) {
      const move = ease(clamp01(k / 0.6));
      ang = Math.PI - (Math.PI * (phase - 0.5 + move)) / N_MARKS;
      if (phase === 0) ang = Math.PI - (Math.PI * 0.5 * move) / N_MARKS;
      for (let i = 0; i < phase; i++) sold[i] = kinds[i];
      if (k > 0.6) { sold[phase] = kinds[phase]; flow = clamp01((k - 0.6) / 0.38); next = phase + 1; }
      flare = flow > 0.7 ? Math.sin(((flow - 0.7) / 0.3) * Math.PI) : 0;
      held = 1 - (phase + (k > 0.6 ? flow : 0)) * 0.22;
      if (phase === 1 && k < 0.5) refuse = k / 0.5; // a sale before its hour, refused
    } else {
      ang = markAngle(3) - 0.25 * ease(k);
      sold.splice(0, 4, ...kinds);
      arc = ease(clamp01(k / 0.85));
      held = 0.12 + 0.88 * ease(clamp01((k - 0.85) / 0.15));
      next = -1;
    }
    const hud: Hud = phase < 4
      ? { title: `Tranche ${phase + 1} of 4`, line: k < 0.6 ? (phase === 1 && k < 0.5 ? "an early sale is refused" : "waiting for its hour") : kinds[phase] === 1 ? "sold by swap" : "sold by auction" }
      : { title: "Plan change proposed", line: "waits out its cooling-off in public" };
    const key = hud.title + hud.line;
    if (key !== sim.current.lastHud) { sim.current.lastHud = key; onHud(hud); }

    /* --- scroll story overrides the simulation --- */
    const m = s.storyMix;
    if (m > 0.001) {
      const c = s.chapter; // 0..4, continuous
      const sAng = Math.PI - (Math.PI * 0.5 * clamp01(c - 0.6)) / N_MARKS;
      ang = THREE.MathUtils.lerp(ang, sAng, m);
      flow = THREE.MathUtils.lerp(flow, clamp01((c - 1.3) / 0.6), m);
      flare = THREE.MathUtils.lerp(flare, flow > 0.7 ? Math.sin(((flow - 0.7) / 0.3) * Math.PI) : 0, m);
      held = THREE.MathUtils.lerp(held, 1 - 0.25 * clamp01((c - 1.3) / 0.6), m);
      refuse = THREE.MathUtils.lerp(refuse, clamp01((c - 2.2) / 0.7), m);
      arc = THREE.MathUtils.lerp(arc, clamp01((c - 3.1) / 0.8), m);
      if (m > 0.5) { sold.fill(0); if (c > 1.4) sold[0] = 1; next = c > 1.4 ? 1 : 0; }
    }
    const e = 1 - Math.pow(0.002, dt);
    const cc = cur.current;
    cc.ang += (ang - cc.ang) * e; cc.flow += (flow - cc.flow) * e; cc.refuse += (refuse - cc.refuse) * e;
    cc.arc += (arc - cc.arc) * e; cc.held += (held - cc.held) * e; cc.flare += (flare - cc.flare) * e;
    cc.ghost += ((arc > 0.05 ? 1 : 0) - cc.ghost) * e;

    u.uShadowAng.value = cc.ang; u.uFlow.value = cc.flow; u.uRefuse.value = cc.refuse; u.uArc.value = cc.arc;
    u.uHeld.value = cc.held; u.uFlare.value = cc.flare; u.uNext.value = next;
    u.uSold.value.set(sold[0], sold[1], sold[2], sold[3]);
    if (sun.current) sun.current.position.set(-Math.cos(cc.ang) * 12, 6, -Math.sin(cc.ang) * 12);
    if (ghost.current) ghost.current.opacity = 0.42 * cc.ghost;
    if (glass.current) glass.current.emissiveIntensity = Math.max(0, 1 - Math.abs(cc.refuse - 0.45) * 5) * 0.9;
    if (water.current) water.current.emissiveIntensity = 0.2 + cc.flare * 0.7;

    /* --- camera between stations; portrait screens pull back --- */
    const c = m > 0.001 ? s.chapter + 1 : 0;
    const i = Math.min(CAMS.length - 2, Math.floor(c)), f = ease(clamp01(c - i));
    const pos = new THREE.Vector3().fromArray(CAMS[i][0]).lerp(new THREE.Vector3().fromArray(CAMS[i + 1][0]), m > 0.001 ? f : 0);
    const tgt = new THREE.Vector3().fromArray(CAMS[i][1]).lerp(new THREE.Vector3().fromArray(CAMS[i + 1][1]), m > 0.001 ? f : 0);
    const portrait = size.width / size.height < 0.9 ? 1.75 : 1;
    pos.sub(tgt).multiplyScalar(portrait).add(tgt);
    if (portrait > 1) { tgt.y -= 3; pos.y -= 3; } // lift the scene above the copy on tall screens
    pos.x += Math.sin(u.uTime.value * 0.07) * 0.6 + s.px * 0.5;
    pos.y += s.py * 0.3;
    camera.position.lerp(pos, e * 0.8);
    look.current.lerp(tgt, e * 0.8);
    camera.lookAt(look.current);
  });

  const spray = useMemo(() => ({ uTime: u.uTime, uFlare: u.uFlare, uPx: u.uPx }), [u]);
  const grains = useMemo(() => ({ uTime: u.uTime, uHeld: u.uHeld, uPx: u.uPx }), [u]);
  const flowU = useMemo(() => ({ uTime: u.uTime, uFlow: u.uFlow, uPx: u.uPx }), [u]);
  const refuseU = useMemo(() => ({ uRefuse: u.uRefuse, uPx: u.uPx }), [u]);
  const motes = useMemo(() => ({ uTime: u.uTime, uPx: u.uPx }), [u]);

  return (
    <>
      <color attach="background" args={["#e3c493"]} />
      <fog attach="fog" args={["#e3c493", 22, 46]} />
      <hemisphereLight args={["#fff1d6", "#b98a55", 1.1]} />
      <directionalLight ref={sun} color="#ffd9a0" intensity={2.4} position={[-10, 6, -3]} />

      <mesh rotation-x={-Math.PI / 2} material={ground}><planeGeometry args={[90, 90, 1, 1]} /></mesh>

      {/* the obelisk gnomon on its plinth */}
      <mesh position={[0, 0.14, 0]}><cylinderGeometry args={[0.72, 0.8, 0.28, 48]} /><meshStandardMaterial color="#cfa874" roughness={0.85} /></mesh>
      <mesh position={[0, 1.75, 0]}><boxGeometry args={[0.46, 3, 0.46]} /><meshStandardMaterial color="#d9b582" roughness={0.75} /></mesh>
      <mesh position={[0, 3.5, 0]} rotation-y={Math.PI / 4}><coneGeometry args={[0.33, 0.5, 4]} /><meshStandardMaterial color="#e8c48c" roughness={0.5} metalness={0.2} /></mesh>
      {/* the proposed plan: a ghost obelisk that waits while the cooling-off arc fills */}
      <mesh position={[1.6, 1.75, -1.4]}>
        <boxGeometry args={[0.46, 3, 0.46]} />
        <meshStandardMaterial ref={ghost} color="#6c58b8" transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* the vault: the Bloxchain account, glass on a stone base */}
      <group position={VAULT.toArray()}>
        <mesh position={[0, 0.15, 0]}><boxGeometry args={[2.6, 0.3, 2.6]} /><meshStandardMaterial color="#bf915a" roughness={0.9} /></mesh>
        <mesh position={[0, 1.55, 0]}>
          <boxGeometry args={[2.2, 2.5, 2.2]} />
          <meshPhysicalMaterial ref={glass} emissive="#c0301c" emissiveIntensity={0} color="#bfe3df" transparent opacity={0.22} roughness={0.05} metalness={0.1} clearcoat={1} depthWrite={false} />
        </mesh>
        <lineSegments position={[0, 1.55, 0]}>
          <edgesGeometry args={[new THREE.BoxGeometry(2.2, 2.5, 2.2)]} />
          <lineBasicMaterial color="#2f6f73" />
        </lineSegments>
      </group>

      {/* the fountain: the Uniswap market */}
      <group position={FOUNTAIN.toArray()}>
        <mesh position={[0, 0.45, 0]}><cylinderGeometry args={[1.9, 2.05, 0.9, 64, 1, true]} /><meshStandardMaterial color="#c99a5e" roughness={0.85} side={THREE.DoubleSide} /></mesh>
        <mesh position={[0, 0.9, 0]} rotation-x={Math.PI / 2}><torusGeometry args={[1.95, 0.12, 12, 64]} /><meshStandardMaterial color="#e2bd86" roughness={0.6} /></mesh>
        <mesh position={[0, 0.82, 0]} rotation-x={-Math.PI / 2}>
          <circleGeometry args={[1.88, 64]} />
          <meshStandardMaterial ref={water} color="#ee8fbd" emissive="#e8358f" emissiveIntensity={0.2} roughness={0.15} metalness={0.2} />
        </mesh>
        <mesh position={[0, 1.2, 0]}><cylinderGeometry args={[0.18, 0.26, 0.8, 16]} /><meshStandardMaterial color="#d9b582" /></mesh>
      </group>

      <Points n={5200} vert={sprayVert} uniforms={spray} />
      <Points n={2400} vert={grainVert} uniforms={grains} additive={false} />
      <Points n={1600} vert={flowVert} uniforms={flowU} />
      <Points n={700} vert={refuseVert} uniforms={refuseU} additive={false} />
      <Points n={2600} vert={moteVert} uniforms={motes} />
    </>
  );
}

export default function Plaza({ onHud }: { onHud: (h: Hud) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  return (
    <div ref={wrap} className="plaza-canvas" aria-label="Simulation of a Public Plan: an obelisk sundial whose shadow reaches each tranche's hour mark, tokens flowing from a glass vault to a pink fountain, and an early sale bouncing off the vault">
      <Canvas
        dpr={[1, 1.5]}
        flat
        camera={{ fov: 42, near: 0.1, far: 120, position: [0, 7.5, 15.5] }}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        onCreated={() => requestAnimationFrame(() => wrap.current?.classList.add("ready"))}
      >
        <Scene onHud={onHud} />
      </Canvas>
    </div>
  );
}
