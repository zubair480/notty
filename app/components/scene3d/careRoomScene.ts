// careRoomScene.ts — the three.js "care room". Plain three.js (no React) so the React wrapper stays thin.
// Techniques adapted from the owner's MongoMation control room (plcroom.js): RoomEnvironment lighting,
// canvas textures, CSS2D chips, merged static geometry, click-to-fly camera legs.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { CSS2DRenderer, CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type SceneMed = { id: string; name: string; strength: string; status: "review" | "missing" | "none" };
export type LiveKey = "pharmcat" | "notte" | "portal" | "pharmacy" | "traceroot" | "phone";
export type SceneHighlight = "phone" | "agent" | "portal" | "pharmacy" | "genome" | null;
export type SceneTarget =
  | { kind: "medication"; id: string }
  | { kind: "genome" | "microvm" | "browser" | "portal" | "pharmacy" | "phone" };
export type SceneState = {
  medications?: SceneMed[];
  live?: Partial<Record<LiveKey, boolean>>;
  highlight?: SceneHighlight;
  disputeReference?: string | null;
};
export type SceneOptions = {
  fonts: { display: string; mono: string; sans: string };
  interactive: boolean;
  onSelect?: (t: SceneTarget) => void;
  onDeselect?: () => void;
};
export type CareRoomHandle = { update: (s: SceneState) => void; back: () => void; dispose: () => void };

const TEAL = 0x14b8a6, TEAL_D = 0x0f766e, AMBER = 0xd97706, INK = 0x15171a;
const C = { teal: "#14b8a6", tealD: "#0f766e", amber: "#d97706", ink: "#0b0b0c", mute: "#6b7079", line: "#e1e4e8", paper: "#fbfbfa" };
const STATUS_TEXT: Record<SceneMed["status"], string> = {
  review: "Needs professional review",
  missing: "Could not be checked",
  none: "No finding",
};

type Std = THREE.MeshStandardMaterial;
const std = (c: number, r = 0.5, m = 0.1, x: THREE.MeshStandardMaterialParameters = {}): Std =>
  new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...x });

/** Collapse every mesh under root into one mesh per material (and shadow flag). */
function mergeStatic(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const buckets = new Map<string, { m: THREE.Material; gs: THREE.BufferGeometry[]; cast: boolean }>();
  const victims: THREE.Mesh[] = [];
  root.traverse((o) => {
    const me = o as THREE.Mesh;
    if (!me.isMesh || Array.isArray(me.material)) return;
    for (let p: THREE.Object3D | null = me; p && p !== root.parent; p = p.parent) if (p.userData.dynamic) return;
    const g = me.geometry.index ? me.geometry.toNonIndexed() : me.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv || !g.attributes.normal) { g.dispose(); return; }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, me.matrixWorld));
    const key = `${me.material.uuid}:${me.castShadow ? 1 : 0}`;
    if (!buckets.has(key)) buckets.set(key, { m: me.material, gs: [], cast: me.castShadow });
    buckets.get(key)!.gs.push(g);
    victims.push(me);
  });
  victims.forEach((o) => { o.parent?.remove(o); o.geometry.dispose(); });
  for (const { m, gs, cast } of buckets.values()) {
    const merged = new THREE.Mesh(gs.length === 1 ? gs[0] : mergeGeometries(gs), m);
    if (gs.length > 1) gs.forEach((g) => g.dispose());
    merged.castShadow = cast; merged.receiveShadow = true; root.add(merged);
  }
}

export function createCareRoom(host: HTMLElement, opts: SceneOptions): CareRoomHandle {
  const F = opts.fonts;
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  let disposed = false;
  const W = () => Math.max(1, host.clientWidth), H = () => Math.max(1, host.clientHeight);

  // Throws when WebGL is unavailable; the React wrapper catches it and shows the static fallback.
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W(), H());
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  Object.assign(renderer.domElement.style, { display: "block", width: "100%", height: "100%", touchAction: "none", outline: "none" });
  host.append(renderer.domElement);
  const css = new CSS2DRenderer(); css.setSize(W(), H());
  Object.assign(css.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none", overflow: "hidden" });
  host.append(css.domElement);

  const scene = new THREE.Scene();
  const BG = new THREE.Color(0xe6e8eb); scene.background = BG; scene.fog = new THREE.Fog(BG, 24, 60);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;

  const camera = new THREE.PerspectiveCamera(36, W() / H(), 0.05, 120);
  const HOME = { pos: new THREE.Vector3(5.5, 6.3, 7.6), target: new THREE.Vector3(-0.35, 0.85, -0.35) };
  camera.position.copy(HOME.pos);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME.target); controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.enablePan = false; controls.minPolarAngle = Math.PI * 0.16; controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 1.3; controls.maxDistance = 15; controls.minAzimuthAngle = -0.35; controls.maxAzimuthAngle = 1.5;
  controls.rotateSpeed = 0.7; controls.zoomSpeed = 0.8;
  controls.enabled = opts.interactive;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xe3e6ea, 0.75));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9); sun.position.set(-5, 11, 6); sun.castShadow = true;
  const sm = coarse ? 1024 : 2048; sun.shadow.mapSize.set(sm, sm);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 34 });
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.02; sun.target.position.set(0, 0, 0);
  scene.add(sun.target); scene.add(sun);

  // ---------- canvas textures (redrawn once the web fonts are ready) ----------
  type Tex = { tex: THREE.CanvasTexture; draw: () => void };
  const texes: Tex[] = [];
  function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): Tex {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const t: Tex = { tex, draw: () => { const g = c.getContext("2d"); if (!g) return; g.clearRect(0, 0, w, h); draw(g, w, h); tex.needsUpdate = true; } };
    t.draw(); texes.push(t); return t;
  }
  const fMono = (px: number, wt = 600) => `${wt} ${px}px ${F.mono}, ui-monospace, monospace`;
  const fDisp = (px: number, wt = 600) => `${wt} ${px}px ${F.display}, system-ui, sans-serif`;
  const fitText = (g: CanvasRenderingContext2D, text: string, maxW: number, px: number, font: (px: number) => string) => {
    let s = px; g.font = font(s);
    while (s > 12 && g.measureText(text).width > maxW) { s -= 2; g.font = font(s); }
  };
  const rr = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  };
  const screenMat = (t: Tex, glow = 0.35) => new THREE.MeshStandardMaterial({ map: t.tex, emissive: 0xffffff, emissiveMap: t.tex, emissiveIntensity: glow, roughness: 0.35, metalness: 0 });

  // ---------- state ----------
  let meds: SceneMed[] = [];
  let live: Partial<Record<LiveKey, boolean>> = {};
  let highlight: SceneHighlight = null;
  let disputeRef: string | null = null;
  let agentStep = 0;

  // ---------- materials ----------
  const MAT = {
    white: std(0xf6f7f8, 0.45, 0.05), body: std(0xeceef1, 0.4, 0.2), grey: std(0xcfd4da, 0.5, 0.2), metal: std(0xb9c0c7, 0.3, 0.85),
    ink: std(INK, 0.5, 0.2), slate: std(0x2b2e33, 0.5, 0.25), slate2: std(0x3a3e45, 0.5, 0.2), teal: std(TEAL, 0.45, 0.1), tealD: std(TEAL_D, 0.55, 0.05),
    wall: std(0xffffff, 0.95, 0, { emissive: 0xffffff, emissiveIntensity: 0.3 }), cap: std(0xffffff, 0.35, 0.05), bottle: std(0xfdfdfd, 0.25, 0.05),
    tealGlow: std(TEAL, 0.4, 0, { emissive: TEAL, emissiveIntensity: 1.4 }),
  };

  const staticG = new THREE.Group(); scene.add(staticG);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = staticG, cast = true) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m;
  };
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D, cast = true) =>
    add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent, cast);
  const rbox = (w: number, h: number, d: number, r: number, mat: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) =>
    add(new RoundedBoxGeometry(w, h, d, 2, r), mat, x, y, z, parent);
  const cyl = (rt: number, rb: number, h: number, mat: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D, seg = 28) =>
    add(new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, parent);
  const plane = (w: number, h: number, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.position.set(x, y, z); m.receiveShadow = false; parent.add(m); return m;
  };

  // ---------- room ----------
  const RX = 4.6, RZ = 3.6; // half extents
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshBasicMaterial({ color: BG }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; scene.add(ground);
  const tileT = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = "#f5f6f8"; g.fillRect(0, 0, w, h); g.strokeStyle = "#e1e4e8"; g.lineWidth = 3;
    for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, h); g.stroke(); g.beginPath(); g.moveTo(0, i * 64); g.lineTo(w, i * 64); g.stroke(); }
  });
  tileT.tex.wrapS = tileT.tex.wrapT = THREE.RepeatWrapping; tileT.tex.repeat.set((RX * 2) / 4.8, (RZ * 2) / 4.8);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(RX * 2 + 0.3, 0.12, RZ * 2 + 0.3), [MAT.white, MAT.white, new THREE.MeshStandardMaterial({ map: tileT.tex, roughness: 0.9 }), MAT.white, MAT.white, MAT.white]);
  floor.position.set(0, -0.06, 0); floor.receiveShadow = true; scene.add(floor);
  // two low walls (back and left), like the reference room
  box(RX * 2 + 0.3, 2.7, 0.15, MAT.wall, 0, 1.35, -RZ - 0.075, staticG, false);
  box(0.15, 2.7, RZ * 2 + 0.15, MAT.wall, -RX - 0.075, 1.35, 0.075, staticG, false);
  box(RX * 2, 0.09, 0.02, MAT.slate, 0, 0.045, -RZ + 0.011, staticG, false);
  box(0.02, 0.09, RZ * 2, MAT.slate, -RX + 0.011, 0.045, 0, staticG, false);

  // ---------- pharmacy counter + five bottles ----------
  const CX = -1.6, CZ = -2.85, CTOP = 0.92;
  rbox(3.9, CTOP - 0.1, 0.8, 0.03, MAT.body, CX, (CTOP - 0.1) / 2 + 0.1, CZ);
  box(3.8, 0.1, 0.7, MAT.slate, CX, 0.05, CZ);
  rbox(4.0, 0.05, 0.9, 0.02, MAT.white, CX, CTOP - 0.025, CZ);
  const counterT = canvasTex(1024, 128, (g, w, h) => {
    g.fillStyle = "#f3f4f6"; g.fillRect(0, 0, w, h);
    g.fillStyle = C.teal; g.fillRect(28, 44, 12, 40); g.fillRect(14, 58, 40, 12);
    g.fillStyle = C.ink; g.font = fMono(40); g.textBaseline = "middle"; g.fillText("PRESCRIPTIONS", 78, 66);
    g.fillStyle = C.mute; g.font = fMono(30, 500); g.fillText("RULES · FINDINGS", 470, 66);
  });
  plane(2.6, 0.325, new THREE.MeshStandardMaterial({ map: counterT.tex, roughness: 0.6 }), CX, 0.5, CZ + 0.402, staticG);
  // wall shelf + stock boxes + teal cross
  box(3.6, 0.04, 0.3, MAT.white, CX, 1.95, -RZ + 0.15);
  [[-3.1, 0.3, 0.22, MAT.white], [-2.75, 0.22, 0.3, MAT.grey], [-2.2, 0.34, 0.18, MAT.white], [-1.8, 0.2, 0.26, MAT.tealD], [-1.3, 0.3, 0.2, MAT.white], [-0.9, 0.24, 0.3, MAT.white], [-0.45, 0.3, 0.16, MAT.grey], [-0.1, 0.18, 0.24, MAT.white]]
    .forEach(([x, w, h, m]) => rbox(w as number, h as number, 0.2, 0.012, m as Std, x as number, 1.97 + (h as number) / 2, -RZ + 0.15));
  rbox(0.62, 0.62, 0.05, 0.02, MAT.white, 1.05, 1.95, -RZ + 0.03);
  box(0.4, 0.13, 0.03, MAT.teal, 1.05, 1.95, -RZ + 0.06, staticG, false); box(0.13, 0.4, 0.03, MAT.teal, 1.05, 1.95, -RZ + 0.06, staticG, false);

  type Bottle = { i: number; group: THREE.Group; label: Tex; coaster: Tex; light: Std; med: SceneMed | null };
  const bottles: Bottle[] = [];
  const BR = 0.2, BH = 0.5;
  const bottleBodyG = new THREE.CylinderGeometry(BR, BR, BH, 32), shoulderG = new THREE.CylinderGeometry(BR * 0.7, BR, 0.07, 32);
  const capG = new THREE.CylinderGeometry(BR * 0.78, BR * 0.78, 0.13, 32);
  const labelG = new THREE.CylinderGeometry(BR + 0.003, BR + 0.003, BH * 0.78, 32, 1, true, -1.25, 2.5);
  const coasterG = new THREE.PlaneGeometry(0.66, 0.66), lightG = new RoundedBoxGeometry(0.2, 0.05, 0.03, 2, 0.012);
  for (let i = 0; i < 5; i++) {
    const g = new THREE.Group(); g.position.set(CX - 1.44 + i * 0.72, CTOP, CZ + 0.02); g.rotation.y = 0.5; scene.add(g);
    const b: Bottle = { i, group: g, med: null, light: std(0xd5d9de, 0.4, 0, { emissive: AMBER, emissiveIntensity: 0 }),
      label: canvasTex(512, 320, (c, w, h) => drawBottleLabel(c, w, h, b)), coaster: canvasTex(256, 256, (c, w, h) => drawCoaster(c, w, h, b)) };
    add(bottleBodyG, MAT.bottle, 0, BH / 2, 0, g); add(shoulderG, MAT.bottle, 0, BH + 0.035, 0, g); add(capG, MAT.slate, 0, BH + 0.07 + 0.065, 0, g);
    const lm = new THREE.Mesh(labelG, new THREE.MeshStandardMaterial({ map: b.label.tex, roughness: 0.55 })); lm.position.y = BH * 0.5; g.add(lm);
    const cm = new THREE.Mesh(coasterG, new THREE.MeshBasicMaterial({ map: b.coaster.tex, transparent: true, depthWrite: false })); cm.rotation.x = -Math.PI / 2; cm.position.y = 0.004; g.add(cm);
    const lt = new THREE.Mesh(lightG, b.light); lt.position.set(g.position.x, CTOP - 0.1, CZ + 0.41); scene.add(lt);
    bottles.push(b);
  }
  function drawBottleLabel(g: CanvasRenderingContext2D, w: number, h: number, b: Bottle) {
    const m = b.med, st = m?.status ?? "none";
    g.fillStyle = C.paper; g.fillRect(0, 0, w, h);
    g.fillStyle = C.tealD; g.fillRect(0, 0, w, 14);
    g.fillStyle = C.mute; g.font = fMono(24, 500); g.textBaseline = "alphabetic"; g.textAlign = "left";
    g.fillText(`Rx 0${b.i + 1}`, 34, 62);
    g.textAlign = "center";
    if (!m) {
      g.fillStyle = "#dfe2e6"; rr(g, 70, 100, 372, 44, 8); g.fill(); rr(g, 150, 166, 212, 28, 6); g.fill();
    } else {
      g.fillStyle = C.ink; fitText(g, m.name, w - 150, 66, (px) => fDisp(px, 700)); g.fillText(m.name, w / 2, 148);
      g.fillStyle = "#3a3e45"; fitText(g, m.strength, w - 160, 38, (px) => fMono(px, 500)); g.fillText(m.strength, w / 2, 200);
    }
    const y = 232, bw = 330, bx = (w - bw) / 2;
    if (m && st === "review") { g.fillStyle = C.amber; rr(g, bx, y, bw, 52, 8); g.fill(); g.fillStyle = "#fff"; g.font = fMono(27); g.fillText("NEEDS REVIEW", w / 2, y + 36); }
    else if (m && st === "missing") { g.strokeStyle = "#8a9099"; g.lineWidth = 3; g.setLineDash([10, 8]); rr(g, bx, y, bw, 52, 8); g.stroke(); g.setLineDash([]); g.fillStyle = "#5c626b"; g.font = fMono(27); g.fillText("NOT CHECKED", w / 2, y + 36); }
    else if (m) { g.fillStyle = "#9aa0a8"; g.font = fMono(24, 500); g.fillText("NO FINDING", w / 2, y + 36); }
    g.textAlign = "left";
  }
  function drawCoaster(g: CanvasRenderingContext2D, w: number, h: number, b: Bottle) {
    const st = b.med?.status ?? "none"; const cx = w / 2, cy = h / 2;
    if (st === "review") {
      const grad = g.createRadialGradient(cx, cy, 70, cx, cy, 126); grad.addColorStop(0, "rgba(217,119,6,.55)"); grad.addColorStop(1, "rgba(217,119,6,0)");
      g.fillStyle = grad; g.fillRect(0, 0, w, h); g.strokeStyle = C.amber; g.lineWidth = 9; g.beginPath(); g.arc(cx, cy, 96, 0, Math.PI * 2); g.stroke();
    } else if (st === "missing") {
      g.strokeStyle = "#8a9099"; g.lineWidth = 6; g.setLineDash([16, 13]); g.beginPath(); g.arc(cx, cy, 96, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    } else { g.strokeStyle = "#d3d7dc"; g.lineWidth = 4; g.beginPath(); g.arc(cx, cy, 96, 0, Math.PI * 2); g.stroke(); }
  }

  // ---------- DNA helix on a plinth ----------
  const GX = 0.95, GZ = -0.35, PH = 0.36;
  cyl(0.8, 0.8, 0.06, MAT.slate, GX, 0.03, GZ, staticG, 48); cyl(0.74, 0.76, PH - 0.06, MAT.body, GX, 0.06 + (PH - 0.06) / 2, GZ, staticG, 48);
  cyl(0.62, 0.62, 0.03, MAT.slate, GX, PH + 0.015, GZ, staticG, 48);
  const plinthT = canvasTex(1024, 128, (g, w, h) => {
    g.fillStyle = "#15171a"; g.fillRect(0, 0, w, h); g.textBaseline = "middle"; g.textAlign = "center";
    g.fillStyle = "#fff"; g.font = fMono(54); g.fillText("GENOME · PHARMCAT", w / 2, h / 2 + 4); g.textAlign = "left";
  });
  { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.752, 0.762, 0.17, 48, 1, true, 0.62 - 0.72, 1.44), new THREE.MeshStandardMaterial({ map: plinthT.tex, roughness: 0.5 })); m.position.set(GX, 0.2, GZ); scene.add(m); }
  const ringM = std(TEAL, 0.4, 0, { emissive: TEAL, emissiveIntensity: 1.2 });
  { const m = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.018, 8, 64), ringM); m.rotation.x = Math.PI / 2; m.position.set(GX, PH + 0.04, GZ); scene.add(m); }
  const helix = new THREE.Group(); helix.position.set(GX, PH + 0.16, GZ); scene.add(helix);
  const rungGlow = std(TEAL, 0.35, 0, { emissive: TEAL, emissiveIntensity: 1.3 });
  {
    const HH = 2.35, R = 0.4, TURNS = 2.1, N = 24, HOT = new Set([4, 10, 11, 18]);
    const strand = (phase: number) => new THREE.CatmullRomCurve3(Array.from({ length: 90 }, (_, i) => { const t = i / 89, a = t * TURNS * Math.PI * 2 + phase; return new THREE.Vector3(Math.cos(a) * R, t * HH, Math.sin(a) * R); }));
    const sA = std(0xf7f8f9, 0.25, 0.1), sB = std(0x2b2e33, 0.35, 0.3), rA = std(0xd9dde2, 0.4, 0.1), rB = std(0x8d949d, 0.4, 0.2);
    helix.add(new THREE.Mesh(new THREE.TubeGeometry(strand(0), 110, 0.042, 8), sA), new THREE.Mesh(new THREE.TubeGeometry(strand(Math.PI), 110, 0.042, 8), sB));
    for (let j = 0; j < N; j++) {
      const t = (j + 0.5) / N, a = t * TURNS * Math.PI * 2, hot = HOT.has(j), rad = hot ? 0.03 : 0.019;
      for (const s of [1, -1]) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, R, 8), hot ? rungGlow : s > 0 ? rA : rB);
        m.rotation.order = "YXZ"; m.rotation.z = Math.PI / 2; m.rotation.y = -a; m.position.set(Math.cos(a) * R * 0.5 * s, t * HH, Math.sin(a) * R * 0.5 * s); helix.add(m);
        const k = new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 8), s > 0 ? sA : sB); k.position.set(Math.cos(a) * R * s, t * HH, Math.sin(a) * R * s); helix.add(k);
      }
    }
    helix.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    mergeStatic(helix);
  }

  // ---------- SMOL microVM ----------
  const vm = new THREE.Group(); vm.position.set(2.75, 0, -2.6); vm.rotation.y = 0.42; staticG.add(vm);
  box(1.0, 0.08, 0.8, MAT.ink, 0, 0.04, 0, vm); rbox(0.95, 1.3, 0.74, 0.03, MAT.slate, 0, 0.08 + 0.65, 0, vm);
  for (let i = 0; i < 5; i++) box(0.6, 0.012, 0.05, MAT.ink, 0, 1.39, -0.22 + i * 0.11, vm, false);
  const vmT = canvasTex(512, 720, (g, w, h) => {
    g.fillStyle = "#23262b"; g.fillRect(0, 0, w, h); g.strokeStyle = "#3d4249"; g.lineWidth = 4; g.strokeRect(14, 14, w - 28, h - 28);
    g.fillStyle = "#fff"; g.font = fMono(58); g.fillText("SMOL", 44, 110); g.fillText("MICROVM", 44, 176);
    g.fillStyle = "#9aa3ad"; g.font = fMono(26, 500); g.fillText("ISOLATED SANDBOX", 44, 232); g.fillText("PHARMCAT RUNS HERE", 44, 270);
    g.fillStyle = "#15171a"; for (let i = 0; i < 9; i++) { rr(g, 44, 330 + i * 38, w - 88, 20, 6); g.fill(); }
    g.fillStyle = live.pharmcat ? C.teal : "#6b7079"; g.font = fMono(24); g.fillText(live.pharmcat ? "● LIVE" : "○ PENDING", 44, h - 40);
  });
  plane(0.84, 1.18, new THREE.MeshStandardMaterial({ map: vmT.tex, roughness: 0.45, metalness: 0.1 }), 0, 0.08 + 0.65, 0.372, vm);
  const vmLed = std(0x6b7079, 0.3, 0, { emissive: TEAL, emissiveIntensity: 0 });
  { const m = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), vmLed); m.position.set(0.32, 1.26, 0.375); m.userData.dynamic = true; vm.add(m); }

  // ---------- Notte browser agent desk ----------
  const desk = new THREE.Group(); desk.position.set(-1.55, 0, 1.0); desk.rotation.y = 0.5; staticG.add(desk);
  rbox(1.8, 0.05, 0.85, 0.02, MAT.white, 0, 0.76, 0, desk);
  [[-0.82, -0.36], [0.82, -0.36], [-0.82, 0.36], [0.82, 0.36]].forEach(([x, z]) => box(0.05, 0.735, 0.05, MAT.slate, x, 0.3675, z, desk));
  cyl(0.2, 0.22, 0.02, MAT.slate, 0, 0.795, -0.12, desk); box(0.06, 0.3, 0.04, MAT.slate, 0, 0.94, -0.14, desk);
  rbox(1.36, 0.86, 0.05, 0.02, MAT.ink, 0, 1.42, -0.1, desk);
  rbox(0.62, 0.025, 0.22, 0.01, MAT.slate2, -0.05, 0.798, 0.22, desk); rbox(0.1, 0.03, 0.15, 0.012, MAT.slate2, 0.45, 0.8, 0.22, desk);
  const STEPS = ["sign in to portal", "read medications + labs", "open billing statement", "file + verify dispute"];
  const browserT = canvasTex(800, 500, (g, w, h) => {
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    g.fillStyle = "#eef0f2"; g.fillRect(0, 0, w, 62);
    ["#c9cdd3", "#c9cdd3", "#c9cdd3"].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(30 + i * 28, 31, 8, 0, 7); g.fill(); });
    g.fillStyle = "#fff"; rr(g, 120, 14, w - 150, 34, 17); g.fill();
    g.fillStyle = C.mute; g.font = fMono(18, 500); g.textBaseline = "middle"; g.fillText(agentStep < 2 ? "portal.sim / records" : "pharmacy.sim / billing", 140, 32);
    g.fillStyle = C.tealD; g.fillRect(0, 62, w, 78);
    g.fillStyle = "#fff"; g.font = fMono(38); g.fillText("NOTTE · BROWSER AGENT", 28, 103);
    g.textBaseline = "alphabetic";
    STEPS.forEach((s, i) => {
      const y = 200 + i * 66, on = !!live.notte && i === agentStep, done = !!live.notte && i < agentStep;
      g.fillStyle = on ? "#e6f7f5" : "#f5f6f8"; rr(g, 28, y - 38, w - 56, 52, 8); g.fill();
      g.fillStyle = on ? C.teal : done ? C.ink : "#c9cdd3"; g.beginPath(); g.arc(58, y - 12, 9, 0, 7); g.fill();
      g.fillStyle = on || done ? C.ink : C.mute; g.font = fMono(24, on ? 600 : 500); g.fillText(`${i + 1}  ${s}`, 86, y - 3);
    });
    g.fillStyle = "#eef0f2"; rr(g, 28, h - 44, w - 56, 12, 6); g.fill();
    if (live.notte) { g.fillStyle = C.teal; rr(g, 28, h - 44, (w - 56) * ((agentStep + 1) / STEPS.length), 12, 6); g.fill(); }
    else { g.fillStyle = C.mute; g.font = fMono(18, 500); g.fillText("IDLE", 28, h - 56); }
  });
  plane(1.28, 0.8, screenMat(browserT, 0.45), 0, 1.42, -0.073, desk);

  // ---------- site screens on the left wall: PATIENT PORTAL and PHARMACY BILLING ----------
  const siteScreen = (z: number, t: Tex) => {
    const g = new THREE.Group(); g.position.set(-RX + 0.55, 0, z); g.rotation.y = Math.PI / 2 - 0.22; staticG.add(g);
    cyl(0.26, 0.28, 0.04, MAT.slate, 0, 0.02, 0, g); box(0.07, 1.0, 0.05, MAT.slate, 0, 0.52, 0, g);
    rbox(1.5, 0.98, 0.06, 0.025, MAT.ink, 0, 1.45, 0, g); plane(1.42, 0.9, screenMat(t, 0.4), 0, 1.45, 0.032, g);
    return g;
  };
  const siteDraw = (title: string, head: string, rows: (g: CanvasRenderingContext2D, w: number, h: number) => void) => (g: CanvasRenderingContext2D, w: number, h: number) => {
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.fillStyle = head; g.fillRect(0, 0, w, 118);
    g.fillStyle = "#fff"; g.font = fMono(52); g.textBaseline = "middle"; g.fillText(title, 34, 62); g.textBaseline = "alphabetic"; rows(g, w, h);
  };
  const portalT = canvasTex(800, 508, siteDraw("PATIENT PORTAL", C.tealD, (g, w) => {
    ["MEDICATIONS", "LAB RESULTS", "VISITS"].forEach((s, i) => {
      const y = 160 + i * 112; g.fillStyle = "#f3f4f6"; rr(g, 34, y, w - 68, 90, 10); g.fill();
      g.fillStyle = C.ink; g.font = fMono(28); g.fillText(s, 58, y + 40);
      g.fillStyle = "#d3d7dc"; rr(g, 58, y + 56, 300 - i * 50, 14, 7); g.fill(); rr(g, w - 220, y + 30, 150, 30, 8); g.fill();
    });
  }));
  const pharmacyT = canvasTex(800, 508, siteDraw("PHARMACY BILLING", "#15171a", (g, w) => {
    g.fillStyle = C.mute; g.font = fMono(24, 500); g.fillText("STATEMENT", 34, 164);
    for (let i = 0; i < 4; i++) {
      const y = 186 + i * 74, dup = i === 1 || i === 2; g.fillStyle = dup ? "#fff" : "#f3f4f6"; rr(g, 34, y, w - 68, 60, 8); g.fill();
      if (dup) { g.strokeStyle = C.ink; g.lineWidth = 4; rr(g, 34, y, w - 68, 60, 8); g.stroke(); }
      g.fillStyle = dup ? C.ink : "#c3c8ce"; rr(g, 56, y + 22, dup ? 250 : 200 + i * 20, 16, 8); g.fill(); rr(g, w - 190, y + 22, 110, 16, 8); g.fill();
    }
    g.fillStyle = C.ink; g.font = fMono(24); g.fillText("↑ SAME CHARGE TWICE", 34, 500);
  }));
  siteScreen(-1.15, portalT);
  const pharm = siteScreen(1.05, pharmacyT);
  const receiptT = canvasTex(256, 560, (g, w, h) => {
    g.fillStyle = "#fffefb"; g.fillRect(0, 0, w, h); g.fillStyle = C.ink; g.textAlign = "center"; g.font = fMono(30); g.fillText("RECEIPT", w / 2, 50);
    g.strokeStyle = "#b9bec5"; g.lineWidth = 2; g.setLineDash([6, 6]); g.beginPath(); g.moveTo(18, 70); g.lineTo(w - 18, 70); g.stroke(); g.setLineDash([]);
    g.textAlign = "left"; g.font = fMono(20, 500);
    [["RX FILL", 0], ["RX CO-PAY", 1], ["RX CO-PAY", 1], ["SERVICE", 0]].forEach(([s, dup], i) => {
      const y = 112 + i * 52; if (dup) { g.fillStyle = "#15171a"; g.fillRect(12, y - 28, w - 24, 42); }
      g.fillStyle = dup ? "#fff" : C.ink; g.fillText(String(s), 24, y); g.fillStyle = dup ? "#fff" : "#b9bec5"; rr(g, w - 84, y - 14, 60, 12, 6); g.fill();
    });
    g.fillStyle = C.ink; g.font = fMono(21); g.textAlign = "center"; g.fillText("DUPLICATE", w / 2, 340); g.fillText("CHARGE", w / 2, 368);
    g.strokeStyle = "#b9bec5"; g.setLineDash([6, 6]); g.beginPath(); g.moveTo(18, 392); g.lineTo(w - 18, 392); g.stroke(); g.setLineDash([]);
    if (disputeRef) { g.fillStyle = C.tealD; g.font = fMono(20); g.fillText("DISPUTE FILED", w / 2, 436); g.fillStyle = C.ink; fitText(g, disputeRef, w - 36, 26, (px) => fMono(px)); g.fillText(disputeRef, w / 2, 478); }
    else { g.fillStyle = C.mute; g.font = fMono(18, 500); g.fillText("NO DISPUTE", w / 2, 436); g.fillText("FILED YET", w / 2, 462); }
    g.fillStyle = "#9aa0a8"; g.font = fMono(14, 500); g.fillText("SIMULATED PAYMENT", w / 2, 530); g.textAlign = "left";
  });
  { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.79), new THREE.MeshStandardMaterial({ map: receiptT.tex, roughness: 0.8, side: THREE.DoubleSide }));
    m.position.set(0.5, 0.66, 0.12); m.rotation.x = -0.16; m.castShadow = true; m.userData.dynamic = true; pharm.add(m); }

  // ---------- phone on a stand (YOU) ----------
  const phone = new THREE.Group(); phone.position.set(2.55, 0, 2.2); phone.rotation.y = 0.62; staticG.add(phone);
  cyl(0.3, 0.32, 0.05, MAT.slate, 0, 0.025, 0, phone); cyl(0.03, 0.03, 0.78, MAT.metal, 0, 0.44, 0, phone, 12);
  const phoneTilt = new THREE.Group(); phoneTilt.position.set(0, 1.12, 0); phoneTilt.rotation.x = -0.28; phone.add(phoneTilt);
  rbox(0.5, 0.98, 0.055, 0.025, MAT.ink, 0, 0, 0, phoneTilt);
  const phoneT = canvasTex(360, 720, (g, w, h) => {
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.fillStyle = "#15171a"; rr(g, w / 2 - 50, 18, 100, 22, 11); g.fill();
    g.textAlign = "center"; g.fillStyle = C.ink; g.font = fDisp(120, 700); g.fillText("YOU", w / 2, 210);
    g.fillStyle = C.mute; g.font = fMono(26, 500); g.fillText("AUTHORIZATION", w / 2, 262);
    g.fillStyle = "#f3f4f6"; rr(g, 30, 310, w - 60, 190, 18); g.fill();
    g.fillStyle = "#c9cdd3"; rr(g, 56, 344, 220, 18, 9); g.fill(); rr(g, 56, 384, 170, 18, 9); g.fill(); rr(g, 56, 424, 200, 18, 9); g.fill();
    g.fillStyle = "#15171a"; rr(g, 30, 540, w - 60, 84, 16); g.fill(); g.fillStyle = "#fff"; g.font = fMono(30); g.fillText("APPROVE", w / 2, 593);
    g.fillStyle = live.phone ? C.teal : "#c9cdd3"; g.beginPath(); g.arc(w / 2, 668, 10, 0, 7); g.fill(); g.textAlign = "left";
  });
  plane(0.44, 0.9, screenMat(phoneT, 0.5), 0, 0, 0.029, phoneTilt);

  // ---------- trace recorder (traceroot) ----------
  const tr = new THREE.Group(); tr.position.set(-3.45, 0, 2.85); tr.rotation.y = 0.9; staticG.add(tr);
  rbox(0.6, 0.55, 0.42, 0.03, MAT.body, 0, 0.275, 0, tr);
  const traceT = canvasTex(512, 300, (g, w, h) => {
    g.fillStyle = "#15171a"; g.fillRect(0, 0, w, h); g.fillStyle = "#fff"; g.font = fMono(46); g.fillText("TRACEROOT", 30, 78);
    g.fillStyle = "#9aa3ad"; g.font = fMono(28, 500); g.fillText("TRACES", 30, 122);
    for (let i = 0; i < 4; i++) { g.fillStyle = live.traceroot ? (i % 2 ? "#0f766e" : C.teal) : "#4a4f57"; rr(g, 30 + i * 34, 160 + i * 28, 300 - i * 50, 16, 8); g.fill(); }
  });
  plane(0.5, 0.3, new THREE.MeshStandardMaterial({ map: traceT.tex, roughness: 0.5 }), 0, 0.33, 0.212, tr);

  // ---------- set dressing ----------
  cyl(0.22, 0.17, 0.36, MAT.white, 4.0, 0.18, -3.0);
  [[0, 0.75, 0.34], [0.14, 0.6, 0.24], [-0.13, 0.62, 0.22]].forEach(([dx, y, r]) => add(new THREE.ConeGeometry(r, 0.7, 7), MAT.tealD, 4.0 + dx, y, -3.0 + dx * 0.6));
  rbox(1.5, 0.06, 0.42, 0.02, MAT.white, 3.4, 0.46, 0.2).rotation.y = Math.PI / 2;
  [[-0.6], [0.6]].forEach(([dz]) => box(0.36, 0.43, 0.05, MAT.slate, 3.4, 0.215, 0.2 + dz));

  mergeStatic(staticG);

  // ---------- floor data flows ----------
  type Flow = { key: LiveKey; pts: THREE.Vector3[]; lens: number[]; total: number; mat: THREE.MeshBasicMaterial; dots: THREE.Mesh[] };
  const flows: Flow[] = [];
  const dotG = new THREE.SphereGeometry(0.055, 12, 8), dotM = new THREE.MeshBasicMaterial({ color: TEAL });
  const haloG = new THREE.CircleGeometry(0.14, 20), haloM = new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.22, depthWrite: false });
  function addFlow(key: LiveKey, path: [number, number][]) {
    const pts = path.map(([x, z]) => new THREE.Vector3(x, 0.012, z));
    const mat = new THREE.MeshBasicMaterial({ color: 0xd3d7dc });
    const g = new THREE.Group(); scene.add(g);
    const lens: number[] = []; let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], len = a.distanceTo(b); lens.push(len); total += len;
      const horiz = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
      const m = new THREE.Mesh(new THREE.BoxGeometry(horiz ? len + 0.05 : 0.05, 0.008, horiz ? 0.05 : len + 0.05), mat); m.position.copy(a).lerp(b, 0.5); g.add(m);
    }
    [pts[0], pts[pts.length - 1]].forEach((p) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.01, 20), mat); m.position.copy(p); g.add(m); });
    mergeStatic(g); g.children.forEach((c) => { c.receiveShadow = false; });
    const dots = Array.from({ length: Math.max(2, Math.round(total / 1.6)) }, () => {
      const d = new THREE.Mesh(dotG, dotM); const h = new THREE.Mesh(haloG, haloM); h.rotation.x = -Math.PI / 2; h.position.y = -0.045; d.add(h); d.visible = false; scene.add(d); return d;
    });
    flows.push({ key, pts, lens, total, mat, dots });
  }
  addFlow("phone", [[2.2, 2.65], [-1.9, 2.65], [-1.9, 1.75]]);            // you -> agent (authorization)
  addFlow("portal", [[-2.55, 0.55], [-3.1, 0.55], [-3.1, -1.15], [-3.6, -1.15]]); // agent -> patient portal
  addFlow("pharmacy", [[-2.6, 1.25], [-3.6, 1.25]]);                       // agent -> pharmacy billing
  addFlow("portal", [[-3.6, -1.5], [-2.7, -1.5], [-2.7, -2.35]]);          // records -> rules
  addFlow("pharmcat", [[2.5, -2.05], [2.5, -0.35], [1.85, -0.35]]);        // microVM -> genome
  addFlow("pharmcat", [[0.95, -1.25], [0.95, -1.9], [-0.7, -1.9], [-0.7, -2.35]]); // genome -> rules
  addFlow("phone", [[0.0, -2.35], [0.0, 1.65], [2.55, 1.65], [2.55, 1.85]]);  // findings -> back to you
  addFlow("traceroot", [[-2.3, 1.8], [-2.3, 2.2], [-3.45, 2.2], [-3.45, 2.5]]); // agent -> traces
  function placeOnFlow(f: Flow, u: number, out: THREE.Vector3) {
    let d = ((u % 1) + 1) % 1 * f.total;
    for (let i = 0; i < f.lens.length; i++) { if (d <= f.lens[i] || i === f.lens.length - 1) { out.copy(f.pts[i]).lerp(f.pts[i + 1], Math.min(1, d / f.lens[i])); break; } d -= f.lens[i]; }
    out.y = 0.06;
  }

  // ---------- stations: pick proxies, chips, camera views ----------
  type Station = { key: string; target: SceneTarget | null; liveKey: LiveKey | null; center: THREE.Vector3; view: THREE.Vector3; ring: THREE.Vector3; ringR: number; chip: CSS2DObject; el: HTMLDivElement; proxy: THREE.Mesh | null; title: string; bottle?: Bottle };
  const stations: Station[] = [];
  const pickables: THREE.Mesh[] = [];
  const proxyM = new THREE.MeshBasicMaterial({ visible: false });
  const chipCss = `display:flex;align-items:center;gap:8px;padding:5px 9px;background:rgba(255,255,255,.94);border:1px solid #E1E4E8;border-radius:4px;font:500 11px ${F.mono},ui-monospace,monospace;letter-spacing:.04em;white-space:nowrap;color:#0B0B0C;transition:opacity .3s cubic-bezier(.2,.8,.2,1);box-shadow:0 6px 18px rgba(11,11,12,.07)`;
  function station(key: string, target: SceneTarget | null, liveKey: LiveKey | null, title: string, center: [number, number, number], size: [number, number, number], view: [number, number, number], chipY: number, ring: [number, number, number, number], bottle?: Bottle): Station {
    const el = document.createElement("div"); el.style.cssText = chipCss;
    const chip = new CSS2DObject(el); chip.position.set(center[0], chipY, center[2]); scene.add(chip);
    let proxy: THREE.Mesh | null = null;
    if (target) { proxy = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), proxyM); proxy.position.set(center[0], center[1], center[2]); scene.add(proxy); pickables.push(proxy); }
    const s: Station = { key, target, liveKey, title, center: new THREE.Vector3(...center), view: new THREE.Vector3(...view), ring: new THREE.Vector3(ring[0], ring[1], ring[2]), ringR: ring[3], chip, el, proxy, bottle };
    if (proxy) proxy.userData.station = s;
    stations.push(s); return s;
  }
  bottles.forEach((b) => { const x = b.group.position.x; station(`med${b.i}`, null, null, "", [x, CTOP + 0.34, CZ], [0.6, 0.85, 0.6], [0.75, 0.42, 2.1], CTOP + 1.02, [x, CTOP + 0.006, CZ + 0.02, 0.3], b); });
  station("genome", { kind: "genome" }, "pharmcat", "GENOME · PHARMCAT", [GX, 1.5, GZ], [1.5, 3.0, 1.5], [3.0, 1.5, 4.2], 3.2, [GX, 0.012, GZ, 0.95]);
  station("microvm", { kind: "microvm" }, "pharmcat", "SMOL MICROVM", [2.75, 0.75, -2.6], [1.1, 1.5, 0.9], [1.6, 1.1, 3.3], 1.75, [2.75, 0.012, -2.6, 0.85]);
  station("browser", { kind: "browser" }, "notte", "NOTTE · BROWSER AGENT", [-1.55, 1.1, 1.0], [1.9, 2.0, 1.1], [1.9, 0.9, 3.0], 2.2, [-1.55, 0.012, 1.0, 1.15]);
  station("portal", { kind: "portal" }, "portal", "PATIENT PORTAL", [-RX + 0.55, 1.2, -1.15], [0.5, 2.2, 1.6], [3.6, 0.7, 0.9], 2.25, [-RX + 0.55, 0.012, -1.15, 0.6]);
  station("pharmacy", { kind: "pharmacy" }, "pharmacy", "PHARMACY BILLING", [-RX + 0.55, 1.1, 1.05], [0.5, 2.2, 1.6], [3.3, 0.6, 1.0], 2.25, [-RX + 0.55, 0.012, 1.05, 0.6]);
  station("phone", { kind: "phone" }, "phone", "YOU · AUTHORIZATION", [2.55, 0.95, 2.2], [0.75, 1.8, 0.75], [1.5, 0.7, 2.2], 1.95, [2.55, 0.012, 2.2, 0.55]);
  station("traces", null, "traceroot", "TRACEROOT · TRACES", [-3.45, 0.3, 2.85], [0.6, 0.6, 0.6], [1, 1, 1], 0.95, [-3.45, 0.012, 2.85, 0.5]);
  const byKey = (k: string) => stations.find((s) => s.key === k) || null;
  const HL: Record<string, string> = { phone: "phone", agent: "browser", portal: "portal", pharmacy: "pharmacy", genome: "genome" };

  const mkRing = (color: number) => { const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); return m; };
  const selRing = mkRing(INK), hlRing = mkRing(TEAL), hlRing2 = mkRing(TEAL);

  let selected: Station | null = null, hovered: Station | null = null;
  const dotHtml = (c: string, dashed = false) => `<i style="width:7px;height:7px;border-radius:50%;flex:none;${dashed ? `border:1.5px dashed ${c};box-sizing:border-box` : `background:${c}`}"></i>`;
  function renderChip(s: Station) {
    const el = s.el; el.textContent = "";
    if (s.bottle) {
      const m = s.bottle.med, st = m?.status ?? "none";
      el.insertAdjacentHTML("beforeend", st === "review" ? dotHtml(C.amber) : st === "missing" ? dotHtml("#8a9099", true) : dotHtml("#c9cdd3"));
      const b = document.createElement("b"); b.style.fontWeight = "600"; b.textContent = m ? `${m.name} ${m.strength}`.trim() : `Prescription ${s.bottle.i + 1}`; el.append(b);
      const sp = document.createElement("span"); sp.style.color = st === "review" ? "#b45309" : C.mute; sp.textContent = m ? STATUS_TEXT[st] : "No record loaded"; el.append(sp);
    } else {
      const on = s.liveKey ? !!live[s.liveKey] : false;
      el.insertAdjacentHTML("beforeend", dotHtml(on ? C.teal : "#c9cdd3"));
      const b = document.createElement("b"); b.style.fontWeight = "600"; b.textContent = s.title; el.append(b);
      if (selected === s) { const sp = document.createElement("span"); sp.style.color = C.mute; sp.textContent = on ? "live" : "pending"; el.append(sp); }
    }
  }
  function refreshChips() {
    for (const s of stations) {
      const show = s.bottle ? s === selected || s === hovered : selected ? s === selected : true;
      s.el.style.opacity = show ? "1" : "0";
    }
  }

  // ---------- camera flights ----------
  type Leg = { pos: THREE.Vector3; target: THREE.Vector3; dur: number; lift: number };
  let flight: (Leg & { t: number; fp: THREE.Vector3; ft: THREE.Vector3 }) | null = null;
  const ease = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  function fly(pos: THREE.Vector3, target: THREE.Vector3, dur: number, lift: number) {
    if (reduced) { camera.position.copy(pos); controls.target.copy(target); controls.update(); return; }
    flight = { pos, target, dur, lift, t: 0, fp: camera.position.clone(), ft: controls.target.clone() };
  }
  function select(s: Station | null, notify = true) {
    const was = selected; selected = s; idleT = 0;
    stations.forEach(renderChip); refreshChips();
    if (!s) { fly(HOME.pos.clone(), HOME.target.clone(), 1.6, 0.6); if (was && notify) opts.onDeselect?.(); return; }
    fly(s.center.clone().add(s.view), s.center.clone(), 1.4, 0.35);
    if (notify) { const t: SceneTarget | null = s.bottle ? (s.bottle.med ? { kind: "medication", id: s.bottle.med.id } : null) : s.target; if (t) opts.onSelect?.(t); }
  }

  // ---------- picking ----------
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  function pick(x: number, y: number): Station | null {
    const r = renderer.domElement.getBoundingClientRect(); ptr.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera); const h = ray.intersectObjects(pickables, false)[0];
    return h ? (h.object.userData.station as Station) : null;
  }
  // bottles get pick proxies too (they have no SceneTarget until a medication is loaded)
  stations.filter((s) => s.bottle).forEach((s) => { const p = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.85, 0.6), proxyM); p.position.copy(s.center); p.userData.station = s; scene.add(p); pickables.push(p); s.proxy = p; });
  let down: { x: number; y: number; t: number } | null = null, idleT = 0;
  const dom = renderer.domElement;
  const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; idleT = 0; };
  const onUp = (e: PointerEvent) => {
    if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), quick = performance.now() - down.t < 500; down = null;
    if (moved > 7 || !quick) return;
    const s = pick(e.clientX, e.clientY);
    if (s) { if (s !== selected) select(s); } else if (selected) select(null);
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const s = pick(e.clientX, e.clientY); if (s !== hovered) { hovered = s; refreshChips(); }
    dom.style.cursor = s ? "pointer" : "grab";
  };
  const onLeave = () => { if (hovered) { hovered = null; refreshChips(); } };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && selected) select(null); };
  const onWheel = () => { idleT = 0; };
  if (opts.interactive) {
    dom.addEventListener("pointerdown", onDown); dom.addEventListener("pointerup", onUp); dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerleave", onLeave); dom.addEventListener("wheel", onWheel, { passive: true }); window.addEventListener("keydown", onKey);
  }

  // ---------- prop updates (no rebuild) ----------
  let medKey = "", liveKeyStr = "", refKey: string | null = null;
  function update(s: SceneState) {
    const m = (s.medications ?? []).slice(0, 5), mk = JSON.stringify(m);
    if (mk !== medKey) {
      medKey = mk; meds = m;
      bottles.forEach((b, i) => {
        b.med = meds[i] ?? null; b.label.draw(); b.coaster.draw();
        const st = b.med?.status ?? "none";
        b.light.color.setHex(st === "review" ? AMBER : st === "missing" ? 0xffffff : 0xd5d9de); b.light.emissiveIntensity = st === "review" ? 1.6 : 0;
      });
    }
    const lk = JSON.stringify(s.live ?? {});
    if (lk !== liveKeyStr) {
      liveKeyStr = lk; live = { ...(s.live ?? {}) };
      flows.forEach((f) => { const on = !!live[f.key]; f.mat.color.setHex(on ? TEAL : 0xd3d7dc); f.dots.forEach((d) => { d.visible = on; }); });
      vmLed.color.setHex(live.pharmcat ? TEAL : 0x6b7079);
      ringM.emissiveIntensity = live.pharmcat ? 1.2 : 0.15; rungGlow.emissiveIntensity = live.pharmcat ? 1.3 : 0.35;
      [vmT, browserT, phoneT, traceT].forEach((t) => t.draw());
    }
    const ref = s.disputeReference ?? null;
    if (ref !== refKey) { refKey = ref; disputeRef = ref; receiptT.draw(); }
    highlight = s.highlight ?? null;
    const hs = highlight ? byKey(HL[highlight]) : null;
    [hlRing, hlRing2].forEach((r) => { r.visible = !!hs; if (hs) r.position.copy(hs.ring).setY(hs.ring.y + 0.004); });
    stations.forEach(renderChip); refreshChips();
    placeDots(0); needsFrame = true;
  }
  const tmp = new THREE.Vector3();
  function placeDots(t: number) {
    for (const f of flows) { if (!live[f.key]) continue; f.dots.forEach((d, i) => { placeOnFlow(f, (reduced ? 0.5 : t * (0.55 / f.total)) + i / f.dots.length, tmp); d.position.copy(tmp); }); }
  }

  // ---------- loop ----------
  const clock = new THREE.Clock(); let t = 0, raf = 0, running = false, visible = true, onScreen = true, needsFrame = true, lastStep = -1, driftDir = 1;
  function frame() {
    raf = 0; if (disposed || !running) return; raf = requestAnimationFrame(frame);
    const raw = Math.min(0.1, clock.getDelta()); t += raw;
    if (flight) {
      flight.t += raw; const u = Math.min(1, flight.t / flight.dur), e = ease(u);
      camera.position.lerpVectors(flight.fp, flight.pos, e); camera.position.y += Math.sin(Math.PI * e) * flight.lift;
      controls.target.lerpVectors(flight.ft, flight.target, e); if (u >= 1) flight = null;
    } else if (!reduced && !selected && (!opts.interactive || (idleT += raw) > 5)) {
      // slow drift orbit, bouncing between the azimuth limits so nobody gets lost
      const dx = camera.position.x - controls.target.x, dz = camera.position.z - controls.target.z; let a = Math.atan2(dx, dz); const r = Math.hypot(dx, dz);
      if (a > 1.2) driftDir = -1; else if (a < 0.1) driftDir = 1; a += driftDir * raw * 0.035;
      camera.position.x = controls.target.x + Math.sin(a) * r; camera.position.z = controls.target.z + Math.cos(a) * r;
    }
    controls.update();
    if (!reduced) {
      helix.rotation.y = t * 0.35; placeDots(t);
      vmLed.emissiveIntensity = live.pharmcat ? (Math.sin(t * 5) > 0 ? 2.6 : 0.3) : 0;
      const step = Math.floor(t / 1.4) % STEPS.length; if (live.notte && step !== lastStep) { lastStep = step; agentStep = step; browserT.draw(); }
    } else vmLed.emissiveIntensity = live.pharmcat ? 2 : 0;
    // rings: selection (steady) and highlight (pulse)
    const sr = selected || hovered; selRing.visible = !!sr;
    if (sr) { selRing.position.copy(sr.ring); selRing.scale.setScalar(sr.ringR); (selRing.material as THREE.MeshBasicMaterial).opacity = sr === selected ? 0.5 : 0.22; }
    if (hlRing.visible && highlight) {
      const hs = byKey(HL[highlight]); if (hs) [hlRing, hlRing2].forEach((r, i) => { const p = reduced ? 0.5 * i : (t * 0.6 + i * 0.5) % 1; r.scale.setScalar(hs.ringR * (1 + p * 0.55)); (r.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - p); });
    }
    renderer.render(scene, camera); css.render(scene, camera); needsFrame = false;
  }
  function setRunning() {
    const want = visible && onScreen && !disposed;
    if (want && !running) { running = true; clock.getDelta(); if (!raf) raf = requestAnimationFrame(frame); }
    else if (!want && running) { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
  }
  const onVis = () => { visible = document.visibilityState !== "hidden"; setRunning(); };
  document.addEventListener("visibilitychange", onVis);
  const io = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => { onScreen = es.some((e) => e.isIntersecting); setRunning(); }) : null;
  io?.observe(host);
  const ro = new ResizeObserver(() => {
    if (disposed) return; const w = W(), h = H();
    camera.aspect = w / h; camera.fov = w / h < 0.8 ? 52 : w / h < 1.2 ? 44 : 36; camera.updateProjectionMatrix();
    renderer.setSize(w, h); css.setSize(w, h); needsFrame = true;
    if (running) { renderer.render(scene, camera); css.render(scene, camera); }
  });
  ro.observe(host);
  { const a = W() / H(); camera.fov = a < 0.8 ? 52 : a < 1.2 ? 44 : 36; camera.updateProjectionMatrix(); }

  // web fonts: redraw every canvas texture once they have loaded
  if (document.fonts?.load) {
    Promise.all([document.fonts.load(fMono(20)), document.fonts.load(fMono(20, 500)), document.fonts.load(fDisp(20, 700))])
      .then(() => { if (!disposed) texes.forEach((x) => x.draw()); }).catch(() => {});
  }

  stations.forEach(renderChip); refreshChips();
  onVis(); void needsFrame;

  function dispose() {
    if (disposed) return; disposed = true; running = false; if (raf) cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onVis); window.removeEventListener("keydown", onKey);
    dom.removeEventListener("pointerdown", onDown); dom.removeEventListener("pointerup", onUp); dom.removeEventListener("pointermove", onMove);
    dom.removeEventListener("pointerleave", onLeave); dom.removeEventListener("wheel", onWheel);
    io?.disconnect(); ro.disconnect(); controls.dispose();
    const mats = new Set<THREE.Material>();
    scene.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) { me.geometry.dispose(); (Array.isArray(me.material) ? me.material : [me.material]).forEach((m) => mats.add(m)); } });
    mats.forEach((m) => m.dispose()); Object.values(MAT).forEach((m) => m.dispose());
    [bottleBodyG, shoulderG, capG, labelG, coasterG, lightG, dotG, haloG].forEach((g) => g.dispose());
    texes.forEach((x) => x.tex.dispose()); envRT.dispose(); pmrem.dispose(); sun.shadow.map?.dispose();
    renderer.dispose(); renderer.forceContextLoss();
    dom.remove(); css.domElement.remove();
  }

  return { update, back: () => select(null), dispose };
}
