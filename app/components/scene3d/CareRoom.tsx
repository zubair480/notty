"use client";
// The 3D "care room": a real-time three.js scene that shows what GenomeCare is made of.
// A shelf with the patient's five prescriptions, a DNA helix (genome, PharmCAT), the smol microVM,
// the Notte browser kiosk with the two portals, and the patient's phone, joined by live data-flow lines.
// Scene set-up and click-to-fly interaction follow the control room in MongoMation (same author, MIT).
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";

export type CareRoomMed = { id: string; name: string; strength: string; status: "review" | "missing" | "none" };
export type CareRoomTarget = { kind: "medication"; id: string } | { kind: "genome" | "microvm" | "browser" | "portal" | "pharmacy" | "phone" };
export type CareRoomProps = {
  medications?: CareRoomMed[];
  live?: Partial<Record<"pharmcat" | "notte" | "portal" | "pharmacy" | "traceroot" | "phone", boolean>>;
  highlight?: "phone" | "agent" | "portal" | "pharmacy" | "genome" | null;
  disputeReference?: string | null;
  onSelect?: (target: CareRoomTarget) => void;
  className?: string;
  style?: React.CSSProperties;
  interactive?: boolean;
};

const TEAL = 0x14b8a6;
const AMBER = 0xd97706;
const INK = 0x16191d;
const std = (color: number, roughness = 0.5, metalness = 0.1, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function chip(text: string, tone: "ink" | "teal" | "amber" | "muted" = "ink") {
  const el = document.createElement("div");
  el.textContent = text;
  const dot = tone === "teal" ? "#14b8a6" : tone === "amber" ? "#d97706" : tone === "muted" ? "#9aa1a9" : "#16191d";
  el.style.cssText = `font:600 10.5px/1 "JetBrains Mono",ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;background:#fff;color:#16191d;padding:6px 9px 6px 8px;border:1px solid #d9dce0;border-radius:4px;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.06);border-left:3px solid ${dot};pointer-events:none`;
  return new CSS2DObject(el);
}

const medTone = (s: CareRoomMed["status"]) => (s === "review" ? AMBER : s === "missing" ? 0x9aa1a9 : TEAL);
const medWord = (s: CareRoomMed["status"]) => (s === "review" ? "for review" : s === "missing" ? "could not check" : "no finding");

export default function CareRoom({ medications, live, highlight, disputeReference, onSelect, className, style, interactive = true }: CareRoomProps) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ setMeds: (m?: CareRoomMed[]) => void; setLive: (l: CareRoomProps["live"]) => void; setHighlight: (h: CareRoomProps["highlight"]) => void; setDispute: (r?: string | null) => void } | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    } catch {
      el.dataset.fallback = "1";
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
    el.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer();
    labels.domElement.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden";
    el.appendChild(labels.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf1f2f4);
    scene.fog = new THREE.Fog(0xf1f2f4, 26, 58);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120);
    const HOME = { pos: new THREE.Vector3(11.5, 9.2, 13.5), look: new THREE.Vector3(0, 1.1, 0) };
    camera.position.copy(HOME.pos);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(HOME.look);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 5;
    controls.maxDistance = 30;
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.enablePan = false;
    controls.enabled = interactive;
    controls.autoRotate = !reduced;
    controls.autoRotateSpeed = 0.35;

    const sun = new THREE.DirectionalLight(0xffffff, 2.1);
    sun.position.set(9, 16, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 50 });
    sun.shadow.bias = -0.0004;
    sun.shadow.radius = 5;
    scene.add(sun, new THREE.HemisphereLight(0xffffff, 0xdfe3e8, 0.55));

    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(x: T) => (disposables.push(x), x);
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, shadow = true) => {
      const o = new THREE.Mesh(track(g), track(m));
      o.position.set(x, y, z);
      o.castShadow = shadow;
      o.receiveShadow = true;
      return o;
    };
    const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, r = 0.06) => mesh(new RoundedBoxGeometry(w, h, d, 3, r), m, x, y, z);

    // Room: floor with tiles, two low walls, a teal floor stripe.
    const floor = mesh(new THREE.PlaneGeometry(60, 60), std(0xf6f7f8, 0.95, 0), 0, 0, 0, false);
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);
    const grid = new THREE.GridHelper(60, 40, 0xdfe2e6, 0xe9ebee);
    grid.position.y = 0.003;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.9;
    scene.add(grid);
    scene.add(box(22, 5, 0.3, std(0xfbfbfc, 0.9, 0), 0, 2.5, -6.2, 0.02), box(0.3, 5, 14, std(0xf4f5f7, 0.9, 0), -11, 2.5, 0.6, 0.02));
    scene.add(box(22, 0.35, 0.32, std(INK, 0.6, 0.1), 0, 0.18, -6.19, 0.02), box(0.32, 0.35, 14, std(INK, 0.6, 0.1), -10.99, 0.18, 0.6, 0.02));

    const pickable: THREE.Object3D[] = [];
    const targets = new Map<THREE.Object3D, { target: CareRoomTarget; focus: THREE.Vector3; from: THREE.Vector3 }>();
    const register = (o: THREE.Object3D, target: CareRoomTarget, focus: THREE.Vector3, from: THREE.Vector3) => {
      pickable.push(o);
      targets.set(o, { target, focus, from });
    };

    // 1. Medicine shelf with five bottles.
    const shelf = new THREE.Group();
    shelf.position.set(-0.5, 0, -3.2);
    shelf.add(box(8.4, 1.05, 1.7, std(0xeef0f2, 0.45, 0.2), 0, 0.53, 0), box(8.6, 0.12, 1.9, std(INK, 0.5, 0.2), 0, 1.11, 0, 0.03), box(8.4, 0.16, 1.7, std(INK, 0.6, 0.1), 0, 0.08, 0, 0.02));
    const sign = mesh(new THREE.PlaneGeometry(3.6, 0.5), new THREE.MeshBasicMaterial({ map: track(canvasTexture(720, 100, (c, w, h) => { c.fillStyle = "#16191d"; c.fillRect(0, 0, w, h); c.fillStyle = "#fff"; c.font = "600 46px 'Chakra Petch', system-ui, sans-serif"; c.textBaseline = "middle"; c.fillText("YOUR PRESCRIPTIONS", 28, h / 2 + 2); c.fillStyle = "#14b8a6"; c.fillRect(w - 46, h / 2 - 9, 18, 18); })) }), 0, 0.56, 0.86, false);
    shelf.add(sign);
    scene.add(shelf);
    type Bottle = { group: THREE.Group; label: THREE.Mesh; light: THREE.Mesh; chip: CSS2DObject; ring: THREE.Mesh };
    const bottles: Bottle[] = [];
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      g.position.set(-3.2 + i * 1.6, 1.17, 0);
      const body = mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.95, 40), std(0xf2a23a, 0.25, 0, { transparent: true, opacity: 0.9 }), 0, 0.475, 0);
      const cap = mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.24, 40), std(0xfdfdfd, 0.5, 0.05), 0, 1.07, 0);
      const label = mesh(new THREE.CylinderGeometry(0.365, 0.365, 0.6, 40, 1, true, -1.25, 2.5), new THREE.MeshStandardMaterial({ roughness: 0.7 }), 0, 0.46, 0, false);
      label.rotation.y = Math.PI / 2 - 0.0;
      const light = mesh(new THREE.SphereGeometry(0.085, 20, 20), std(TEAL, 0.3, 0, { emissive: TEAL, emissiveIntensity: 1.6 }), 0, 1.36, 0, false);
      const ring = mesh(new THREE.RingGeometry(0.5, 0.58, 48), new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0 }), 0, 0.01, 0, false);
      ring.rotation.x = -Math.PI / 2;
      const c = chip("—");
      // Alternate heights so neighbouring labels never overlap.
      c.position.set(0, i % 2 ? 2.25 : 1.72, 0);
      g.add(body, cap, label, light, ring, c);
      shelf.add(g);
      bottles.push({ group: g, label, light, chip: c, ring });
      const world = new THREE.Vector3(shelf.position.x + g.position.x, 1.75, shelf.position.z);
      register(body, { kind: "medication", id: "" }, world, world.clone().add(new THREE.Vector3(1.6, 1.5, 4.6)));
      register(cap, { kind: "medication", id: "" }, world, world.clone().add(new THREE.Vector3(1.6, 1.5, 4.6)));
    }
    const drawLabel = (m: CareRoomMed | undefined) =>
      canvasTexture(512, 256, (c, w, h) => {
        c.fillStyle = "#ffffff";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#16191d";
        c.fillRect(0, 0, w, 34);
        c.fillStyle = "#ffffff";
        c.font = "600 20px 'JetBrains Mono', ui-monospace, monospace";
        c.fillText("Rx · TIDEWATER PHARMACY", 18, 24);
        c.fillStyle = "#16191d";
        const name = m?.name ?? "";
        c.font = `700 ${name.length > 12 ? 44 : 58}px 'Chakra Petch', system-ui, sans-serif`;
        c.fillText(name.split(" ")[0], 18, 112);
        c.font = "500 34px 'IBM Plex Sans', system-ui, sans-serif";
        c.fillStyle = "#4a5058";
        c.fillText(m?.strength ?? "", 18, 162);
        if (m) {
          c.fillStyle = m.status === "review" ? "#d97706" : m.status === "missing" ? "#9aa1a9" : "#14b8a6";
          c.fillRect(18, 196, 26, 26);
          c.fillStyle = "#16191d";
          c.font = "600 22px 'JetBrains Mono', ui-monospace, monospace";
          c.fillText(medWord(m.status).toUpperCase(), 56, 217);
        }
      });
    let medIds: string[] = [];
    const setMeds = (meds?: CareRoomMed[]) => {
      medIds = (meds ?? []).map((m) => m.id);
      bottles.forEach((b, i) => {
        const m = meds?.[i];
        const mat = b.label.material as THREE.MeshStandardMaterial;
        mat.map?.dispose();
        mat.map = drawLabel(m);
        mat.needsUpdate = true;
        const tone = m ? medTone(m.status) : 0xc4c9cf;
        const lm = b.light.material as THREE.MeshStandardMaterial;
        lm.color.setHex(tone);
        lm.emissive.setHex(tone);
        (b.ring.material as THREE.MeshBasicMaterial).opacity = m?.status === "review" ? 0.9 : 0;
        b.chip.element.textContent = m ? m.name.split(" ")[0] : "prescription";
        b.chip.element.style.borderLeftColor = `#${tone.toString(16).padStart(6, "0")}`;
        b.chip.visible = Boolean(m);
        b.group.userData.status = m?.status;
      });
    };

    // 2. DNA helix on a plinth.
    const genome = new THREE.Group();
    genome.position.set(-7, 0, 1.4);
    genome.add(box(2.2, 0.5, 2.2, std(INK, 0.5, 0.2), 0, 0.25, 0, 0.05), box(1.9, 0.08, 1.9, std(TEAL, 0.4, 0.2, { emissive: TEAL, emissiveIntensity: 0.35 }), 0, 0.53, 0, 0.02));
    const helix = new THREE.Group();
    helix.position.y = 0.75;
    const strandA = std(0x16191d, 0.35, 0.3), strandB = std(0xdfe3e8, 0.3, 0.4), rung = std(0xb9c0c8, 0.5, 0.1), rungHot = std(TEAL, 0.3, 0.1, { emissive: TEAL, emissiveIntensity: 1.1 });
    [strandA, strandB, rung, rungHot].forEach(track);
    const ball = track(new THREE.SphereGeometry(0.13, 16, 16));
    const N = 26;
    for (let i = 0; i < N; i++) {
      const a = i * 0.52, y = i * 0.16, r = 0.62;
      const p1 = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), p2 = p1.clone().multiply(new THREE.Vector3(-1, 1, -1));
      const s1 = new THREE.Mesh(ball, strandA), s2 = new THREE.Mesh(ball, strandB);
      s1.position.copy(p1);
      s2.position.copy(p2);
      s1.castShadow = s2.castShadow = true;
      const bar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.035, 0.035, r * 2, 8)), i % 6 === 2 ? rungHot : rung);
      bar.position.set(0, y, 0);
      bar.rotation.z = Math.PI / 2;
      bar.rotation.y = -a;
      helix.add(s1, s2, bar);
    }
    genome.add(helix);
    const genomeChip = chip("Genome · PharmCAT", "teal");
    genomeChip.position.set(0, 5.3, 0);
    genome.add(genomeChip);
    scene.add(genome);
    const genomeHit = mesh(new THREE.CylinderGeometry(0.95, 0.95, 4.4, 12), new THREE.MeshBasicMaterial({ visible: false }), genome.position.x, 2.9, genome.position.z, false);
    scene.add(genomeHit);
    register(genomeHit, { kind: "genome" }, new THREE.Vector3(-7, 2.6, 1.4), new THREE.Vector3(-2.2, 4.6, 8.2));

    // 3. smol microVM: an isolated sandbox box with a blinking LED.
    const vm = new THREE.Group();
    vm.position.set(6.4, 0, -3.4);
    const vmBody = box(2.2, 2.6, 1.6, std(0x24282d, 0.45, 0.35), 0, 1.3, 0, 0.08);
    vm.add(vmBody);
    for (let i = 0; i < 5; i++) vm.add(box(1.8, 0.06, 0.02, std(0x3a4047, 0.5, 0.3), 0, 0.5 + i * 0.42, 0.81, 0.01));
    const led = mesh(new THREE.SphereGeometry(0.07, 16, 16), std(TEAL, 0.3, 0, { emissive: TEAL, emissiveIntensity: 2 }), 0.82, 2.35, 0.82, false);
    const cage = new THREE.LineSegments(track(new THREE.EdgesGeometry(new THREE.BoxGeometry(2.9, 3.2, 2.3))), track(new THREE.LineBasicMaterial({ color: TEAL, transparent: true, opacity: 0.75 })));
    cage.position.y = 1.6;
    const vmChip = chip("smol microVM · sandbox", "teal");
    vmChip.position.set(0, 3.7, 0);
    vm.add(led, cage, vmChip);
    scene.add(vm);
    register(vmBody, { kind: "microvm" }, new THREE.Vector3(6.4, 1.6, -3.4), new THREE.Vector3(10.2, 4.4, 4.2));

    // 4. Notte browser kiosk with the two portals.
    const kiosk = new THREE.Group();
    kiosk.position.set(6.2, 0, 2.6);
    kiosk.rotation.y = -0.55;
    kiosk.add(box(3.2, 0.1, 1.4, std(0xfafafa, 0.5, 0.1), 0, 1.0, 0, 0.03), box(0.14, 1.0, 0.14, std(INK), -1.4, 0.5, 0.5), box(0.14, 1.0, 0.14, std(INK), 1.4, 0.5, 0.5), box(0.14, 1.0, 0.14, std(INK), -1.4, 0.5, -0.5), box(0.14, 1.0, 0.14, std(INK), 1.4, 0.5, -0.5));
    const screenTex = (title: string, lines: string[], accent: string, footer?: string) =>
      canvasTexture(640, 400, (c, w, h) => {
        c.fillStyle = "#ffffff";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#16191d";
        c.fillRect(0, 0, w, 54);
        c.fillStyle = "#ff5f57"; c.beginPath(); c.arc(26, 27, 8, 0, 7); c.fill();
        c.fillStyle = "#febc2e"; c.beginPath(); c.arc(52, 27, 8, 0, 7); c.fill();
        c.fillStyle = "#28c840"; c.beginPath(); c.arc(78, 27, 8, 0, 7); c.fill();
        c.fillStyle = "#ffffff";
        c.font = "600 22px 'JetBrains Mono', ui-monospace, monospace";
        c.fillText(title, 108, 35);
        c.fillStyle = accent;
        c.fillRect(0, 54, w, 10);
        c.fillStyle = "#16191d";
        c.font = "500 26px 'IBM Plex Sans', system-ui, sans-serif";
        lines.forEach((l, i) => { c.fillStyle = "#eef0f2"; c.fillRect(28, 92 + i * 52, w - 56, 38); c.fillStyle = "#16191d"; c.fillText(l, 40, 120 + i * 52); });
        if (footer) { c.fillStyle = accent; c.fillRect(28, h - 70, w - 56, 46); c.fillStyle = "#fff"; c.font = "600 24px 'JetBrains Mono', ui-monospace, monospace"; c.fillText(footer, 44, h - 39); }
      });
    const monitor = (x: number, tex: THREE.Texture) => {
      const g = new THREE.Group();
      g.position.set(x, 1.05, -0.2);
      g.add(box(1.5, 1.0, 0.07, std(INK, 0.4, 0.3), 0, 0.72, 0, 0.03), box(0.12, 0.3, 0.1, std(INK), 0, 0.15, 0), box(0.6, 0.04, 0.34, std(INK), 0, 0.02, 0, 0.01));
      const face = mesh(new THREE.PlaneGeometry(1.4, 0.9), new THREE.MeshBasicMaterial({ map: track(tex) }), 0, 0.72, 0.04, false);
      g.add(face);
      kiosk.add(g);
      return { g, face };
    };
    const portalMon = monitor(-0.8, screenTex("PATIENT PORTAL", ["Medications · 5", "Lab results · 4", "Message care team"], "#0b4f6c"));
    const pharmMon = monitor(0.8, screenTex("PHARMACY BILLING", ["Clopidogrel   $38.40", "Clopidogrel   $38.40", "Possible duplicate"], "#7a1f3d"));
    const kioskChip = chip("Notte · browser agent", "teal");
    kioskChip.position.set(0, 2.75, -0.2);
    kiosk.add(kioskChip);
    scene.add(kiosk);
    const kioskWorld = new THREE.Vector3(6.2, 1.8, 2.6);
    register(portalMon.g.children[0], { kind: "portal" }, kioskWorld, new THREE.Vector3(3.2, 3.2, 7.4));
    register(pharmMon.g.children[0], { kind: "pharmacy" }, kioskWorld, new THREE.Vector3(3.6, 3.2, 7.8));
    const setDispute = (ref?: string | null) => {
      const m = pharmMon.face.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.map = ref ? screenTex("PHARMACY BILLING", ["Clopidogrel   $38.40", "Clopidogrel   disputed"], "#7a1f3d", `DISPUTE FILED · ${ref}`) : screenTex("PHARMACY BILLING", ["Clopidogrel   $38.40", "Clopidogrel   $38.40", "Possible duplicate"], "#7a1f3d");
      m.needsUpdate = true;
    };

    // 5. The patient's phone on a stand.
    const phone = new THREE.Group();
    phone.position.set(0.2, 0, 4.6);
    const phoneBody = box(0.95, 1.85, 0.1, std(INK, 0.3, 0.5), 0, 1.75, 0, 0.09);
    phoneBody.rotation.x = -0.28;
    const phoneFace = mesh(new THREE.PlaneGeometry(0.82, 1.68), new THREE.MeshBasicMaterial({ map: track(canvasTexture(328, 672, (c, w, h) => { c.fillStyle = "#f6f4ef"; c.fillRect(0, 0, w, h); c.fillStyle = "#16191d"; c.fillRect(0, 0, w, 96); c.fillStyle = "#fff"; c.font = "700 34px 'Chakra Petch', system-ui, sans-serif"; c.fillText("GENOME", 22, 62); c.fillStyle = "#14b8a6"; c.fillText("CARE", 176, 62); c.fillStyle = "#16191d"; c.font = "700 40px 'Chakra Petch', system-ui, sans-serif"; c.fillText("Authorize?", 22, 190); c.fillStyle = "#e3e5e8"; c.fillRect(22, 230, w - 44, 150); c.fillStyle = "#16191d"; c.fillRect(22, 430, w - 44, 76); c.fillStyle = "#fff"; c.font = "600 30px 'IBM Plex Sans', system-ui, sans-serif"; c.fillText("Authorize", 96, 479); c.strokeStyle = "#16191d"; c.lineWidth = 3; c.strokeRect(22, 530, w - 44, 76); c.fillStyle = "#16191d"; c.fillText("Deny", 128, 579); })) }), 0, 1.75, 0.062, false);
    phoneFace.rotation.x = -0.28;
    phoneFace.position.z = 0.062 + 0.0;
    phone.add(phoneBody, phoneFace, box(0.16, 0.95, 0.16, std(0xb9c0c8, 0.3, 0.8), 0, 0.5, -0.24), mesh(new THREE.CylinderGeometry(0.55, 0.6, 0.08, 40), std(INK, 0.5, 0.2), 0, 0.04, -0.2));
    const phoneChip = chip("You · authorization", "ink");
    phoneChip.position.set(0, 3.05, 0);
    phone.add(phoneChip);
    scene.add(phone);
    register(phoneBody, { kind: "phone" }, new THREE.Vector3(0.2, 1.7, 4.6), new THREE.Vector3(1.8, 3.2, 9.4));

    // 6. Data-flow lines on the floor, with dots that travel along the live ones.
    type Flow = { key: keyof NonNullable<CareRoomProps["live"]>; curve: THREE.CatmullRomCurve3; line: THREE.Line; dots: THREE.Mesh[]; on: boolean };
    const dotGeo = track(new THREE.SphereGeometry(0.09, 12, 12));
    const dotMat = track(new THREE.MeshBasicMaterial({ color: TEAL }));
    const flow = (key: Flow["key"], pts: [number, number][]): Flow => {
      const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0.03, z)), false, "catmullrom", 0.12);
      const line = new THREE.Line(track(new THREE.BufferGeometry().setFromPoints(curve.getPoints(80))), track(new THREE.LineDashedMaterial({ color: 0xb4bac1, dashSize: 0.22, gapSize: 0.16 })));
      line.computeLineDistances();
      const dots = [0, 1, 2].map(() => { const d = new THREE.Mesh(dotGeo, dotMat); d.visible = false; scene.add(d); return d; });
      scene.add(line);
      return { key, curve, line, dots, on: false };
    };
    const flows: Flow[] = [
      flow("phone", [[0.2, 4.0], [0.2, 2.4], [3.0, 2.2], [5.2, 2.5]]),
      flow("notte", [[5.4, 1.4], [5.9, -0.6], [6.2, -2.4]]),
      flow("pharmcat", [[5.2, -3.4], [0, -1.6], [-4.6, 0.2], [-6.2, 1.2]]),
      flow("portal", [[5.0, 2.2], [1.0, 0.8], [-0.5, -1.9]]),
      flow("pharmacy", [[-0.5, -1.9], [-0.2, 1.2], [0.2, 3.9]]),
      flow("traceroot", [[6.4, -2.2], [8.6, 0.2], [7.4, 2.2]]),
    ];
    const setLive = (l: CareRoomProps["live"]) => {
      for (const f of flows) {
        f.on = Boolean(l?.[f.key]);
        (f.line.material as THREE.LineDashedMaterial).color.setHex(f.on ? TEAL : 0xb4bac1);
        f.dots.forEach((d) => (d.visible = f.on));
      }
      (led.material as THREE.MeshStandardMaterial).emissive.setHex(l?.pharmcat ? TEAL : 0x70767d);
      (cage.material as THREE.LineBasicMaterial).color.setHex(l?.pharmcat ? TEAL : 0xa7adb4);
    };
    let highlighted: CareRoomProps["highlight"] = null;
    const haloFor: Record<string, THREE.Vector3> = { phone: new THREE.Vector3(0.2, 0.02, 4.4), agent: new THREE.Vector3(6.4, 0.02, -3.4), portal: new THREE.Vector3(6.2, 0.02, 2.6), pharmacy: new THREE.Vector3(6.2, 0.02, 2.6), genome: new THREE.Vector3(-7, 0.02, 1.4) };
    const halo = mesh(new THREE.RingGeometry(1.5, 1.72, 64), new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0 }), 0, 0.02, 0, false);
    halo.rotation.x = -Math.PI / 2;
    scene.add(halo);
    const setHighlight = (h: CareRoomProps["highlight"]) => {
      highlighted = h ?? null;
      if (h) halo.position.copy(haloFor[h]);
      (halo.material as THREE.MeshBasicMaterial).opacity = h ? 0.9 : 0;
    };

    api.current = { setMeds, setLive, setHighlight, setDispute };
    setMeds(medications);
    setLive(live);
    setHighlight(highlight);
    setDispute(disputeReference);

    // Click to fly in; click empty floor or press Esc to fly home.
    const ray = new THREE.Raycaster();
    const fly = { active: false, t: 0, fromPos: new THREE.Vector3(), toPos: new THREE.Vector3(), fromLook: new THREE.Vector3(), toLook: new THREE.Vector3() };
    const flyTo = (pos: THREE.Vector3, look: THREE.Vector3) => {
      fly.fromPos.copy(camera.position);
      fly.fromLook.copy(controls.target);
      fly.toPos.copy(pos);
      fly.toLook.copy(look);
      fly.t = 0;
      fly.active = true;
      controls.autoRotate = false;
    };
    let downAt = { x: 0, y: 0 };
    const onDown = (e: PointerEvent) => { downAt = { x: e.clientX, y: e.clientY }; controls.autoRotate = false; };
    const onUp = (e: PointerEvent) => {
      if (!interactive || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(pickable, false)[0];
      if (!hit) return flyTo(HOME.pos, HOME.look);
      const t = targets.get(hit.object)!;
      let target = t.target;
      if (target.kind === "medication") {
        const idx = bottles.findIndex((b) => b.group === hit.object.parent);
        if (!medIds[idx]) return;
        target = { kind: "medication", id: medIds[idx] };
      }
      flyTo(t.from, t.focus);
      select.current?.(target);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && flyTo(HOME.pos, HOME.look);
    const onMove = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      renderer.domElement.style.cursor = interactive && ray.intersectObjects(pickable, false).length ? "pointer" : "grab";
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointermove", onMove);
    window.addEventListener("keydown", onKey);

    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      labels.setSize(w, h);
      camera.aspect = w / h;
      // Pull the camera back on narrow (phone) viewports so the whole room stays in frame.
      camera.fov = w / h < 0.8 ? 58 : w / h < 1.3 ? 46 : 38;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let raf = 0, visible = true, last = performance.now(), time = 0;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(el);
    const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) return (last = now), undefined;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      if (!reduced) {
        helix.rotation.y += dt * 0.6;
        (led.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2 + Math.sin(time * 5) * 1.0;
        bottles.forEach((b, i) => {
          if (b.group.userData.status === "review") {
            (b.light.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.4 + Math.sin(time * 3.2 + i) * 1.1;
            b.ring.scale.setScalar(1 + (Math.sin(time * 3.2 + i) + 1) * 0.07);
          }
        });
        for (const f of flows) if (f.on) f.dots.forEach((d, i) => d.position.copy(f.curve.getPointAt((time * 0.22 + i / 3) % 1)));
        if (highlighted) halo.scale.setScalar(1 + (Math.sin(time * 4) + 1) * 0.05);
      } else {
        for (const f of flows) if (f.on) f.dots.forEach((d, i) => d.position.copy(f.curve.getPointAt((i + 0.5) / 3)));
      }
      if (fly.active) {
        fly.t = Math.min(1, fly.t + dt / (reduced ? 0.01 : 1.1));
        const k = ease(fly.t);
        camera.position.lerpVectors(fly.fromPos, fly.toPos, k);
        controls.target.lerpVectors(fly.fromLook, fly.toLook, k);
        if (fly.t >= 1) fly.active = false;
      }
      controls.update();
      renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("keydown", onKey);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointermove", onMove);
      controls.dispose();
      bottles.forEach((b) => (b.label.material as THREE.MeshStandardMaterial).map?.dispose());
      (pharmMon.face.material as THREE.MeshBasicMaterial).map?.dispose();
      disposables.forEach((d) => d.dispose());
      scene.environment?.dispose();
      pmrem.dispose();
      renderer.dispose();
      el.replaceChildren();
      api.current = null;
    };
    // The scene is built once; props are pushed in by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  useEffect(() => api.current?.setMeds(medications), [medications]);
  useEffect(() => api.current?.setLive(live), [live]);
  useEffect(() => api.current?.setHighlight(highlight), [highlight]);
  useEffect(() => api.current?.setDispute(disputeReference), [disputeReference]);

  return <div ref={host} className={className} style={{ position: "relative", width: "100%", height: "100%", minHeight: 280, background: "#f1f2f4", ...style }} aria-label="3D care room: your prescriptions, your genome, the agent's sandbox and browser" role="img" />;
}
