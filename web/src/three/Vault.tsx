/* The vault: a machined door with a time lock, set in a dark wall over a reflective floor. Each bolt head on the door
   is a tranche: when its hour comes it retracts and glows pink, and a measured stream of tokens leaves for the
   Uniswap pool on the floor while ETH (mint) flows back into the hub. A sale off the plan sparks red off the steel.
   A proposed change fills the brass bezel around the door while it waits out the cooling-off. A labelled
   simulation runs it on its own; the scroll story overrides it chapter by chapter. */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { MeshReflectorMaterial } from "@react-three/drei";
import { Bloom, EffectComposer, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { vault, type Hud } from "./store";

const C = new THREE.Vector3(0, 2.5, 0); // door centre
const POOL = new THREE.Vector3(3.3, 0.03, 3.1);
const SPARK = new THREE.Vector3(-1.15, 3.05, 0.5);
// n bolts = the plan's n tranches
const boltAngle = (i: number, n: number) => Math.PI / 2 - (i * Math.PI * 2) / n;
const boltPos = (i: number, n: number, r = 1.72) => new THREE.Vector3(C.x + Math.cos(boltAngle(i, n)) * r, C.y + Math.sin(boltAngle(i, n)) * r, 0.5);
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/* ---------- brushed-steel roughness: concentric grain along the lathe profile ---------- */
function brushed() {
  const c = document.createElement("canvas");
  c.width = 4; c.height = 1024;
  const g = c.getContext("2d")!;
  for (let y = 0; y < 1024; y++) {
    const v = 120 + Math.random() * 70 + Math.sin(y * 0.7) * 10;
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(0, y, 4, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/* ---------- particles ---------- */
const pointFrag = /* glsl */ `
varying vec3 vC; varying float vA;
void main(){ vec2 c = gl_PointCoord - .5; float d = length(c); if (d > .5) discard; gl_FragColor = vec4(vC * vA * smoothstep(.5, .0, d), 1.); }`;

const curve = /* glsl */ `
vec3 bez(vec3 a, vec3 c, vec3 b, float u){ return mix(mix(a, c, u), mix(c, b, u), u); }`;

const tokensVert = /* glsl */ `
attribute vec3 aSeed; uniform float uFlow, uPx; uniform vec3 uFrom; varying vec3 vC; varying float vA;
${curve}
void main(){
  float u = clamp(uFlow * 1.6 - aSeed.x * .6, 0., 1.);
  vec3 b = vec3(${POOL.x.toFixed(2)}, .25, ${POOL.z.toFixed(2)}) + vec3(aSeed.y - .5, 0., aSeed.z - .5) * .9;
  vec3 p = bez(uFrom, uFrom + vec3(1.6, 1.3, 2.3), b, u) + (aSeed - .5) * .16 * sin(u * 3.14159);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * (.6 + aSeed.y * .7) / -mv.z;
  vC = vec3(1., .25, .64) * 2.4; vA = step(.001, u) * step(u, .999);
}`;

const ethVert = /* glsl */ `
attribute vec3 aSeed; uniform float uEth, uPx; varying vec3 vC; varying float vA;
${curve}
void main(){
  float u = clamp(uEth * 1.6 - aSeed.x * .6, 0., 1.);
  vec3 a = vec3(${POOL.x.toFixed(2)}, .3, ${POOL.z.toFixed(2)}) + vec3(aSeed.y - .5, 0., aSeed.z - .5) * .6;
  vec3 p = bez(a, vec3(1.6, 4.6, 2.8), vec3(${C.x.toFixed(2)}, ${C.y.toFixed(2)}, .7), u) + (aSeed - .5) * .1 * sin(u * 3.14159);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * (.5 + aSeed.z * .5) / -mv.z;
  vC = vec3(.24, .95, .7) * 2.2; vA = step(.001, u) * step(u, .999);
}`;

const sparkVert = /* glsl */ `
attribute vec3 aSeed; uniform float uRefuse, uPx; varying vec3 vC; varying float vA;
void main(){
  float k = clamp(uRefuse * 1.25 - aSeed.x * .25, 0., 1.);
  float th = aSeed.y * 6.2831853, ph = aSeed.z * 1.4;
  vec3 dir = vec3(cos(th) * sin(ph), sin(th) * sin(ph), cos(ph));
  vec3 p = vec3(${SPARK.x.toFixed(2)}, ${SPARK.y.toFixed(2)}, ${SPARK.z.toFixed(2)}) + dir * k * (1.2 + aSeed.x * 1.6) + vec3(0., -2.2, 0.) * k * k;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * .55 / -mv.z;
  vC = mix(vec3(1., .75, .4), vec3(1., .18, .14), k) * 3.; vA = step(.001, k) * (1. - k);
}`;

const dustVert = /* glsl */ `
attribute vec3 aSeed; uniform float uTime, uPx; varying vec3 vC; varying float vA;
void main(){
  vec3 p = vec3((aSeed.x - .5) * 16., aSeed.y * 7., (aSeed.z - .2) * 9.);
  p += vec3(sin(uTime * .1 + aSeed.z * 30.) * .5, fract(uTime * .012 + aSeed.x) * 1.5, cos(uTime * .08 + aSeed.y * 20.) * .5);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * .28 / -mv.z;
  float cone = smoothstep(4.5, 0., length(p.xz - vec2(-1.5 + p.y * .35, 1.5))); // inside the key light's beam
  vC = vec3(1., .93, .82) * .9; vA = .15 + .85 * cone;
}`;

// the pool: dark liquid with pink rings running outward, brighter when a tranche lands
const poolFrag = /* glsl */ `
uniform float uTime, uFlare; varying vec2 vUv;
void main(){
  vec2 p = vUv - .5; float r = length(p) * 2.;
  float rings = pow(.5 + .5 * sin(r * 26. - uTime * 2.2), 6.) * smoothstep(1., .2, r);
  float core = smoothstep(.9, 0., r);
  vec3 col = vec3(1., .22, .62) * (rings * (.5 + 1.6 * uFlare) + core * (.25 + .9 * uFlare)) + vec3(.03, .01, .03);
  gl_FragColor = vec4(col, smoothstep(1., .96, r));
}`;
const uvVert = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;

// the brass bezel around the door: a faint track, filled while a proposed change cools off
const bezelFrag = /* glsl */ `
uniform float uArc, uTime; varying vec2 vUv;
void main(){
  vec2 p = vUv - .5; float a = fract(.25 - atan(p.y, p.x) / 6.2831853); // 0 at the top, clockwise
  float tick = step(.6, fract(a * 120.));
  float on = step(a, uArc) * step(.001, uArc);
  vec3 brass = vec3(1., .74, .35);
  vec3 col = brass * (.07 + .05 * tick) + brass * on * (1.6 + .4 * sin(uTime * 3.));
  gl_FragColor = vec4(col, 1.);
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
function Points({ n, vert, uniforms }: { n: number; vert: string; uniforms: Record<string, THREE.IUniform> }) {
  const geo = useSeeds(n);
  const mat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: pointFrag, uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), [vert, uniforms]);
  return <points geometry={geo} material={mat} frustumCulled={false} />;
}

/* ---------- geometry ---------- */
const DOOR_PROFILE = [
  [0, 0.42], [0.36, 0.42], [0.4, 0.38], [0.42, 0.3], [0.7, 0.3], [0.73, 0.34], [1.12, 0.34], [1.15, 0.3], [1.18, 0.22], [1.5, 0.22],
  [1.53, 0.27], [1.92, 0.27], [1.95, 0.22], [1.99, 0.14], [2.08, 0.14], [2.11, 0.1], [2.2, 0.1], [2.24, 0.02], [2.24, -0.3], [0, -0.3],
].map(([x, y]) => new THREE.Vector2(x, y));

function wallGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-14, 0); s.lineTo(14, 0); s.lineTo(14, 10); s.lineTo(-14, 10); s.lineTo(-14, 0);
  const hole = new THREE.Path();
  hole.absarc(C.x, C.y, 2.3, 0, Math.PI * 2, true);
  s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.8, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 3, curveSegments: 96 });
  g.translate(0, 0, -0.84);
  return g;
}

const CAMS: [number[], number[]][] = [
  [[0.2, 2.5, 13], [-2.4, 1.9, 0]], // hero: door right of the headline
  [[0.6, 2.7, 7.6], [-1.3, 2.4, 0]], // the plan is locked in: the dial, right of the card
  [[2.2, 3.1, 10.8], [-1.6, 1.7, 1.4]], // one bolt opens: door and pool, right of the card
  [[-2.2, 3.0, 7.8], [1.3, 2.6, 0]], // refused: the sparks, left of the card
  [[0.4, 3.4, 12.5], [-1.6, 2.2, 0]], // cooling-off: the bezel and the pool
];

function Scene({ onHud, n }: { onHud: (h: Hud) => void; n: number }) {
  const N = n; // bolts = tranches; the scene is remounted when the count changes
  const { camera, size, gl, scene } = useThree();
  const tex = useMemo(brushed, []);
  const wall = useMemo(wallGeometry, []);
  const doorGeo = useMemo(() => new THREE.LatheGeometry(DOOR_PROFILE, 160), []);
  const u = useMemo(() => ({
    uTime: { value: 0 }, uFlow: { value: 0 }, uEth: { value: 0 }, uRefuse: { value: 0 }, uArc: { value: 0 }, uFlare: { value: 0 },
    uPx: { value: 60 }, uFrom: { value: boltPos(0, N) },
  }), [N]);
  const steel = useMemo(() => new THREE.MeshPhysicalMaterial({ color: "#848c9a", metalness: 1, roughness: 0.38, roughnessMap: tex, clearcoat: 0.3, clearcoatRoughness: 0.3, envMapIntensity: 0.45 }), [tex]);
  const chrome = useMemo(() => new THREE.MeshPhysicalMaterial({ color: "#d7dce4", metalness: 1, roughness: 0.16, envMapIntensity: 0.8 }), []);
  const gunmetal = useMemo(() => new THREE.MeshPhysicalMaterial({ color: "#2a2f3a", metalness: 0.9, roughness: 0.45, envMapIntensity: 0.9 }), []);
  const facePlate = useMemo(() => new THREE.MeshPhysicalMaterial({ color: "#1c212b", metalness: 0.95, roughness: 0.42, roughnessMap: tex, envMapIntensity: 0.6 }), [tex]);
  const wallMat = useMemo(() => new THREE.MeshPhysicalMaterial({ color: "#0c0f15", metalness: 0.4, roughness: 0.82, envMapIntensity: 0.35 }), []);
  const sockets = useMemo(() => Array.from({ length: N }, () => new THREE.MeshStandardMaterial({ color: "#1a1d24", emissive: new THREE.Color("#f5c26b"), emissiveIntensity: 0.25, metalness: 0.6, roughness: 0.4 })), [N]);
  const tickMat = useMemo(() => new THREE.MeshStandardMaterial({ color: "#000", emissive: new THREE.Color("#f5c26b"), emissiveIntensity: 1.6 }), []);
  const poolMat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: uvVert, fragmentShader: poolFrag, uniforms: u, transparent: true, depthWrite: false }), [u]);
  const bezelMat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: uvVert, fragmentShader: bezelFrag, uniforms: u }), [u]);
  const ghostMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.15, 0.55), transparent: true, opacity: 0 }), []);
  const ripple = useRef<THREE.Mesh>(null);
  const rippleMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.4, 0.3), transparent: true, opacity: 0 }), []);
  const heads = useRef<(THREE.Mesh | null)[]>([]);
  const hand = useRef<THREE.Group>(null);
  const wheel = useRef<THREE.Group>(null);
  const ticks = useRef<THREE.InstancedMesh>(null);
  const sim = useRef({ t: 0, hud: "" });
  const look = useRef(new THREE.Vector3(...CAMS[0][1]));
  const cur = useRef({ flow: 0, eth: 0, refuse: 0, arc: 0, flare: 0, ghost: 0, hand: 0, open: new Array(N).fill(0) as number[] });

  useEffect(() => {
    const pm = new THREE.PMREMGenerator(gl);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    return () => { env.dispose(); pm.dispose(); };
  }, [gl, scene]);

  useEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2, major = i % 5 === 0;
      q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), a - Math.PI / 2);
      sc.set(1, major ? 1.8 : 1, 1);
      m.compose(new THREE.Vector3(Math.cos(a) * 0.6, Math.sin(a) * 0.6, 0), q, sc);
      ticks.current?.setMatrixAt(i, m);
    }
    if (ticks.current) ticks.current.instanceMatrix.needsUpdate = true;
  }, []);

  useEffect(() => {
    u.uPx.value = Math.min(window.devicePixelRatio, 1.5) * 46 * (size.height / 800);
  }, [size, u]);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05), s = vault;
    u.uTime.value += dt;
    sim.current.t += dt * (1 + Math.min(5, s.velocity * 0.004)); // fast scrolling runs the time-lapse faster
    s.velocity *= 0.92;

    /* --- simulation: the plan's tranches, an early sale refused along the way, then a proposed change cools off --- */
    const P = 4.2, cycle = N * P + 7, t = sim.current.t % cycle;
    const open = new Array(N).fill(0);
    let flow = 0, eth = 0, refuse = 0, arc = 0, flare = 0, handA = 0, from = 0, hud: Hud;
    if (t < N * P) {
      const k = Math.floor(t / P), f = (t % P) / P;
      for (let i = 0; i < k; i++) open[i] = 1;
      handA = (k + ease(clamp01(f / 0.55))) / N;
      if (f > 0.55) { open[k] = clamp01((f - 0.55) / 0.12); flow = clamp01((f - 0.58) / 0.38); eth = clamp01((f - 0.72) / 0.28); }
      flare = flow > 0.75 ? Math.sin(((flow - 0.75) / 0.25) * Math.PI) : 0;
      from = k;
      if (k === 2 && f < 0.5) refuse = f / 0.5;
      hud = { title: `Tranche ${k + 1} of ${N}`, line: f < 0.55 ? (k === 2 && f < 0.5 ? "an early sale is refused" : "locked until its hour") : k % 3 === 1 ? "sold by CCA auction" : "sold by swap" };
    } else {
      const f = (t - N * P) / 7;
      open.fill(f < 0.9 ? 1 : 1 - (f - 0.9) / 0.1);
      handA = 1;
      arc = ease(clamp01(f / 0.85));
      hud = { title: "Plan change proposed", line: "waits out its cooling-off in public" };
    }
    const key = hud.title + hud.line;
    if (key !== sim.current.hud) { sim.current.hud = key; onHud(hud); }

    /* --- the scroll story takes over --- */
    const m = s.storyMix, c = s.chapter;
    if (m > 0.001) {
      const L = THREE.MathUtils.lerp;
      const st = { open: c > 1.25 ? clamp01((c - 1.25) / 0.15) : 0, flow: clamp01((c - 1.3) / 0.5), eth: clamp01((c - 1.5) / 0.45) };
      for (let i = 0; i < N; i++) open[i] = L(open[i], i === 0 ? st.open : 0, m);
      flow = L(flow, st.flow, m); eth = L(eth, st.eth, m);
      flare = L(flare, st.flow > 0.75 ? Math.sin(((st.flow - 0.75) / 0.25) * Math.PI) : 0, m);
      refuse = L(refuse, clamp01((c - 2.2) / 0.7), m);
      arc = L(arc, clamp01((c - 3.1) / 0.8), m);
      handA = L(handA, clamp01(c / 1.3) / N, m);
      if (m > 0.5) from = 0;
    }

    const e = 1 - Math.pow(0.003, dt), cc = cur.current;
    cc.flow += (flow - cc.flow) * e; cc.eth += (eth - cc.eth) * e; cc.refuse += (refuse - cc.refuse) * e;
    cc.arc += (arc - cc.arc) * e; cc.flare += (flare - cc.flare) * e; cc.hand += (handA - cc.hand) * e;
    cc.ghost += ((arc > 0.05 ? 1 : 0) - cc.ghost) * e;
    u.uFlow.value = cc.flow; u.uEth.value = cc.eth; u.uRefuse.value = cc.refuse; u.uArc.value = cc.arc; u.uFlare.value = cc.flare;
    u.uFrom.value.copy(boltPos(from, N));
    for (let i = 0; i < N; i++) {
      cc.open[i] += (open[i] - cc.open[i]) * e;
      const h = heads.current[i];
      if (h) h.position.z = 0.36 - cc.open[i] * 0.16;
      sockets[i].emissive.set(cc.open[i] > 0.5 ? "#ff3fa4" : "#f5c26b");
      sockets[i].emissiveIntensity = 0.25 + cc.open[i] * 3.2;
    }
    if (hand.current) hand.current.rotation.z = -cc.hand * Math.PI * 2;
    if (wheel.current) wheel.current.rotation.z = -cc.hand * Math.PI * 0.5 + Math.sin(u.uTime.value * 0.3) * 0.02;
    tickMat.emissiveIntensity = 1.2 + Math.min(2, s.velocity * 0.002);
    ghostMat.opacity = 0.5 * cc.ghost;
    const rk = cc.refuse;
    if (ripple.current) { ripple.current.scale.setScalar(0.2 + rk * 1.6); rippleMat.opacity = rk > 0.02 ? (1 - rk) * 0.9 : 0; }

    /* --- camera: hero, then one station per chapter; portrait screens pull back and lift the door above the copy --- */
    // each chapter's station sits at the middle of its chapter; the hero eases into the first as the story starts
    const ci = 1 + Math.min(3, Math.max(0, c - 0.5)), i0 = Math.min(CAMS.length - 2, Math.floor(ci)), f = ease(clamp01(ci - i0));
    const v = (k: number, j: number) => new THREE.Vector3().fromArray(CAMS[k][j]);
    const pos = v(0, 0).lerp(v(i0, 0).lerp(v(i0 + 1, 0), f), m);
    const tgt = v(0, 1).lerp(v(i0, 1).lerp(v(i0 + 1, 1), f), m);
    const portrait = size.width / size.height < 0.9;
    if (portrait) { pos.sub(tgt).multiplyScalar(1.9).add(tgt); tgt.x = 0.6; tgt.y -= 2.1; pos.y -= 1.2; }
    pos.x += Math.sin(u.uTime.value * 0.08) * 0.35 + s.px * 0.6;
    pos.y += -s.py * 0.35;
    camera.position.lerp(pos, e * 0.7);
    look.current.lerp(tgt, e * 0.7);
    camera.lookAt(look.current);
  });

  const tokensU = useMemo(() => ({ uFlow: u.uFlow, uPx: u.uPx, uFrom: u.uFrom }), [u]);
  const ethU = useMemo(() => ({ uEth: u.uEth, uPx: u.uPx }), [u]);
  const sparkU = useMemo(() => ({ uRefuse: u.uRefuse, uPx: u.uPx }), [u]);
  const dustU = useMemo(() => ({ uTime: u.uTime, uPx: u.uPx }), [u]);

  return (
    <>
      <color attach="background" args={["#05060a"]} />
      <fog attach="fog" args={["#05060a", 11, 26]} />
      <ambientLight intensity={0.08} />
      <spotLight position={[-7, 8, 6]} angle={0.42} penumbra={0.85} intensity={38} color="#fff1dc" />
      <pointLight position={[5, 1.2, 4]} intensity={18} color="#ff3fa4" distance={14} />
      <pointLight position={[-5, 4, 3]} intensity={6} color="#3cf2b4" distance={12} />

      {/* wall and floor */}
      <mesh geometry={wall} material={wallMat} />
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 4]}>
        <planeGeometry args={[40, 24]} />
        <MeshReflectorMaterial blur={[400, 120]} resolution={512} mixBlur={1} mixStrength={3} roughness={0.9} depthScale={1.1}
          minDepthThreshold={0.4} maxDepthThreshold={1.4} color="#08090e" metalness={0.6} mirror={0} />
      </mesh>

      {/* the door */}
      <group position={C.toArray()}>
        <mesh geometry={doorGeo} material={steel} rotation-x={Math.PI / 2} />
        <mesh material={chrome} position={[0, 0, 0.03]}><torusGeometry args={[2.32, 0.06, 24, 160]} /></mesh>
        <mesh material={gunmetal} position={[0, 0, 0.29]}><torusGeometry args={[1.72, 0.2, 24, 120]} /></mesh>
        {/* dark brushed face plate inside the bolt ring, so the dial reads against it */}
        <mesh material={facePlate} position={[0, 0, 0.345]}><circleGeometry args={[1.13, 128]} /></mesh>
        <mesh material={chrome} position={[0, 0, 0.35]}><torusGeometry args={[1.13, 0.018, 12, 128]} /></mesh>
        {Array.from({ length: N }, (_, i) => {
          const a = boltAngle(i, N);
          return (
            <group key={i} position={[Math.cos(a) * 1.72, Math.sin(a) * 1.72, 0]}>
              <mesh ref={(el) => { heads.current[i] = el; }} material={chrome} rotation-x={Math.PI / 2} position={[0, 0, 0.36]}>
                <cylinderGeometry args={[0.12, 0.13, 0.2, 40]} />
              </mesh>
              <mesh material={sockets[i]} position={[0, 0, 0.42]}><torusGeometry args={[0.165, 0.022, 12, 48]} /></mesh>
            </group>
          );
        })}
        {/* time-lock dial: ticks, hand and the wheel */}
        <group position={[0, 0, 0.45]}>
          <instancedMesh ref={ticks} args={[undefined, undefined, 60]} material={tickMat}><boxGeometry args={[0.018, 0.07, 0.02]} /></instancedMesh>
          <group ref={hand}><mesh position={[0, 0.27, 0.04]} material={chrome}><boxGeometry args={[0.03, 0.54, 0.02]} /></mesh></group>
        </group>
        <group ref={wheel} position={[0, 0, 0.62]}>
          {[0, 1, 2].map((k) => (
            <group key={k} rotation-z={(k * Math.PI * 2) / 3}>
              <mesh material={chrome} position={[0, 0.55, 0]}><cylinderGeometry args={[0.045, 0.045, 1.1, 24]} /></mesh>
              <mesh material={chrome} position={[0, 1.1, 0]}><sphereGeometry args={[0.09, 32, 16]} /></mesh>
            </group>
          ))}
          <mesh material={chrome} rotation-x={Math.PI / 2}><cylinderGeometry args={[0.22, 0.24, 0.12, 48]} /></mesh>
        </group>
        {/* refusal ripple on the steel */}
        <mesh ref={ripple} material={rippleMat} position={[SPARK.x - C.x, SPARK.y - C.y, 0.36]}><torusGeometry args={[0.35, 0.02, 8, 64]} /></mesh>
      </group>

      {/* brass bezel on the wall, and the proposed plan's ghost ring */}
      <mesh position={[C.x, C.y, 0.01]} material={bezelMat}><ringGeometry args={[2.48, 2.6, 240, 1]} /></mesh>
      <mesh position={[C.x, C.y, 0.012]} material={ghostMat}><ringGeometry args={[2.7, 2.72, 240, 1]} /></mesh>

      {/* the Uniswap pool */}
      <group position={POOL.toArray()}>
        <mesh rotation-x={-Math.PI / 2} material={poolMat}><circleGeometry args={[1.25, 96]} /></mesh>
        <mesh rotation-x={-Math.PI / 2} material={chrome}><torusGeometry args={[1.27, 0.045, 16, 120]} /></mesh>
      </group>

      <Points n={2200} vert={tokensVert} uniforms={tokensU} />
      <Points n={1100} vert={ethVert} uniforms={ethU} />
      <Points n={800} vert={sparkVert} uniforms={sparkU} />
      <Points n={3200} vert={dustVert} uniforms={dustU} />

      <EffectComposer multisampling={4}>
        <Bloom mipmapBlur intensity={0.75} luminanceThreshold={0.95} luminanceSmoothing={0.15} />
        <Vignette offset={0.25} darkness={0.75} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </>
  );
}

export default function Vault({ onHud, n }: { onHud: (h: Hud) => void; n: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  return (
    <div ref={wrap} className="vault-canvas" aria-label="Simulation of a Public Plan: a vault door whose bolts open one tranche at a time, tokens flowing to a pink Uniswap pool and ETH flowing back, an early sale sparking off the door">
      <Canvas
        flat
        dpr={[1, 1.5]}
        camera={{ fov: 38, near: 0.1, far: 80, position: [0.6, 2.3, 10.5] }}
        gl={{ antialias: false, powerPreference: "high-performance" }}
        onCreated={() => requestAnimationFrame(() => wrap.current?.classList.add("ready"))}
      >
        <Scene key={n} onHud={onHud} n={n} />
      </Canvas>
    </div>
  );
}
