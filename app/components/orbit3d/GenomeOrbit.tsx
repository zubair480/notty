"use client";
// The product in one picture: your DNA in the centre, your medications orbiting it, and a line wherever
// a medication meets a gene (or another medication) that our fixed rules flag.
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";

export type OrbitMed = { id: string; name: string; status: "review" | "missing" | "none" };
export type OrbitGene = { gene: string; result: string; status: "review" | "missing" | "none" };
/** A flagged relationship: medication to gene, or medication to medication. */
export type OrbitLink = { from: string; toGene?: string; toMed?: string; status: "review" | "missing" };
export type GenomeOrbitProps = {
  medications?: OrbitMed[];
  genes?: OrbitGene[];
  links?: OrbitLink[];
  /** 0 genome only · 1 medications arrive · 2 links drawn (default) */
  stage?: 0 | 1 | 2;
  onPick?: (id: { med: string } | { gene: string }) => void;
  className?: string;
  style?: React.CSSProperties;
};

const TEAL = 0x14b8a6, AMBER = 0xe07b0a, GREY = 0x9aa1a9, INK = 0x16191d;
const tone = (s?: string) => (s === "review" ? AMBER : s === "missing" ? GREY : TEAL);
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const PILL_COLORS = [0xe4572e, 0x2e86de, 0x8e5bd9, 0x17a589, 0xd4a017];

function chip(text: string, sub: string, color: number) {
  // The label renderer owns the outer element's `display`, so the visible box is an inner element.
  const el = document.createElement("div");
  const box = document.createElement("div");
  box.style.cssText = `background:#fff;color:#16191d;padding:6px 10px 7px;border:1px solid #d9dce0;border-left:3px solid ${hex(color)};border-radius:5px;white-space:nowrap;box-shadow:0 2px 8px rgba(22,25,29,.10);text-align:left;pointer-events:none`;
  const name = document.createElement("div");
  name.textContent = text;
  name.style.cssText = `font:700 13px/1.15 "Chakra Petch","IBM Plex Sans",system-ui,sans-serif;letter-spacing:.01em`;
  const note = document.createElement("div");
  note.textContent = sub;
  note.style.cssText = `font:500 9.5px/1.2 "JetBrains Mono",ui-monospace,Menlo,monospace;letter-spacing:.09em;text-transform:uppercase;color:${color === TEAL ? "#5b626a" : hex(color === GREY ? 0x6b7178 : color)};margin-top:3px`;
  box.append(name, note);
  el.append(box);
  return new CSS2DObject(el);
}

export default function GenomeOrbit({ medications, genes, links, stage = 2, onPick, className, style }: GenomeOrbitProps) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef({ medications, genes, links, stage, onPick });
  live.current = { medications, genes, links, stage, onPick };
  const rebuild = useRef<() => void>(() => {});

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      el.textContent = "";
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y";
    el.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer();
    labels.domElement.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden";
    el.appendChild(labels.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(6, 10, 8);
    scene.add(key, new THREE.AmbientLight(0xffffff, 0.5));

    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(0, 1.2, 17);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.minPolarAngle = Math.PI * 0.3;
    controls.maxPolarAngle = Math.PI * 0.62;

    const garbage: { dispose: () => void }[] = [];
    const keep = <T extends { dispose: () => void }>(x: T) => (garbage.push(x), x);
    const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => keep(new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.15, ...extra }));

    // ---- The helix (the patient's genome) ----
    const H = 9, TURNS = 2.6, R = 1.15, N = 44;
    const helix = new THREE.Group();
    scene.add(helix);
    const at = (t: number, side: 1 | -1) => new THREE.Vector3(Math.cos(t * TURNS * Math.PI * 2) * R * side, (t - 0.5) * H, Math.sin(t * TURNS * Math.PI * 2) * R * side);
    for (const side of [1, -1] as const) {
      const curve = new THREE.CatmullRomCurve3(Array.from({ length: 90 }, (_, i) => at(i / 89, side)));
      helix.add(new THREE.Mesh(keep(new THREE.TubeGeometry(curve, 220, 0.13, 12)), mat(side === 1 ? INK : 0xcfd4da)));
    }
    const rungGeo = keep(new THREE.CylinderGeometry(0.045, 0.045, R * 2, 8));
    const rungMat = mat(0xb4bac1);
    const rungs: THREE.Mesh[] = [];
    for (let i = 0; i < N; i++) {
      const t = (i + 0.5) / N;
      const m = new THREE.Mesh(rungGeo, rungMat);
      m.position.y = (t - 0.5) * H;
      m.rotation.z = Math.PI / 2;
      m.rotation.y = -t * TURNS * Math.PI * 2;
      helix.add(m);
      rungs.push(m);
    }

    // ---- Atmosphere: base platform, orbit rings, drifting particles, faint base letters ----
    const atmo = new THREE.Group();
    scene.add(atmo);
    const base = new THREE.PolarGridHelper(8.4, 24, 7, 96, 0x9fb8b4, 0xc9d1d6);
    base.position.y = -H / 2 - 0.7;
    (base.material as THREE.Material).transparent = true;
    (base.material as THREE.Material).opacity = 0.55;
    const disc = new THREE.Mesh(keep(new THREE.CircleGeometry(8.4, 96)), keep(new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.07 })));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = base.position.y - 0.01;
    const plinth = new THREE.Mesh(keep(new THREE.CylinderGeometry(1.7, 1.9, 0.32, 64)), mat(INK, { roughness: 0.4, metalness: 0.3 }));
    plinth.position.y = -H / 2 - 0.5;
    const plinthGlow = new THREE.Mesh(keep(new THREE.TorusGeometry(1.75, 0.035, 12, 96)), keep(new THREE.MeshBasicMaterial({ color: TEAL })));
    plinthGlow.rotation.x = Math.PI / 2;
    plinthGlow.position.y = -H / 2 - 0.33;
    atmo.add(base, disc, plinth, plinthGlow);
    // Faint elliptical orbit paths the capsules travel on.
    const ringMat = keep(new THREE.LineBasicMaterial({ color: 0x8fa3a8, transparent: true, opacity: 0.45 }));
    for (const y of [-3.1, -1.55, 0, 1.55, 3.1]) {
      const pts = new THREE.EllipseCurve(0, 0, 6.1, 6.1 * 0.55, 0, Math.PI * 2).getPoints(120).map((q) => new THREE.Vector3(q.x, y, q.y));
      atmo.add(new THREE.LineLoop(keep(new THREE.BufferGeometry().setFromPoints(pts)), ringMat));
    }
    // Drifting particles for depth.
    const cloud = (count: number, color: number, size: number, opacity: number) => {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const r = 5 + Math.random() * 13, a = Math.random() * Math.PI * 2, y = (Math.random() - 0.5) * 16;
        pos.set([Math.cos(a) * r, y, Math.sin(a) * r - 3], i * 3);
      }
      const g = keep(new THREE.BufferGeometry());
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(g, keep(new THREE.PointsMaterial({ color, size, transparent: true, opacity, sizeAttenuation: true, depthWrite: false })));
      atmo.add(pts);
      return pts;
    };
    const dust = [cloud(420, TEAL, 0.07, 0.55), cloud(300, 0x7d8790, 0.05, 0.45), cloud(60, AMBER, 0.06, 0.35)];
    // Faint base letters floating in the background.
    const letters: THREE.Sprite[] = [];
    for (const ch of ["A", "C", "G", "T"]) {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 96;
      const c2 = cv.getContext("2d")!;
      c2.font = "700 72px 'Chakra Petch', 'JetBrains Mono', monospace";
      c2.textAlign = "center";
      c2.textBaseline = "middle";
      c2.fillStyle = "#0f766e";
      c2.fillText(ch, 48, 52);
      const tex = keep(new THREE.CanvasTexture(cv));
      const sm = keep(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.2, depthWrite: false }));
      for (let i = 0; i < 9; i++) {
        const sp = new THREE.Sprite(sm);
        const r = 7.5 + Math.random() * 8, a = Math.random() * Math.PI * 2;
        sp.position.set(Math.cos(a) * r, (Math.random() - 0.5) * 13, Math.sin(a) * r * 0.6 - 4);
        sp.scale.setScalar(0.5 + Math.random() * 0.7);
        sp.userData.seed = Math.random() * 10;
        atmo.add(sp);
        letters.push(sp);
      }
    }

    // ---- Dynamic parts: gene markers, capsules, links ----
    const dyn = new THREE.Group();
    scene.add(dyn);
    type Capsule = { id: string; group: THREE.Group; angle: number; status: string; body: THREE.Mesh; label: CSS2DObject };
    type GeneMark = { gene: string; node: THREE.Mesh; status: string };
    type Link = { line: THREE.Line; a: () => THREE.Vector3; b: () => THREE.Vector3; status: string; pulse: THREE.Mesh };
    let capsules: Capsule[] = [], geneMarks: GeneMark[] = [], linkObjs: Link[] = [];
    const dynGarbage: { dispose: () => void }[] = [];
    const dk = <T extends { dispose: () => void }>(x: T) => (dynGarbage.push(x), x);
    const ORBIT = 6.1;

    const build = () => {
      dyn.traverse((o) => { if (o instanceof CSS2DObject) o.element.remove(); });
      dyn.clear();
      helix.children.filter((c) => c.userData.gene).forEach((c) => { c.traverse((o) => { if (o instanceof CSS2DObject) o.element.remove(); }); helix.remove(c); });
      dynGarbage.splice(0).forEach((d) => d.dispose());
      capsules = []; geneMarks = []; linkObjs = [];
      const { medications: meds = [], genes: gs = [], links: ls = [] } = live.current;

      // Gene markers sit on rungs, spread along the helix.
      gs.forEach((g, i) => {
        const t = gs.length === 1 ? 0.5 : 0.18 + (i / (gs.length - 1)) * 0.64;
        const c = tone(g.status);
        const node = new THREE.Mesh(dk(new THREE.SphereGeometry(0.3, 24, 24)), dk(new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.9, roughness: 0.3 })));
        node.position.set(0, (t - 0.5) * H, 0);
        node.userData.gene = g.gene;
        const label = chip(g.gene, g.result, c);
        label.position.set(0, 0.75, 0);
        node.add(label);
        helix.add(node);
        geneMarks.push({ gene: g.gene, node, status: g.status });
      });

      // Capsules orbit the helix.
      meds.forEach((m, i) => {
        const group = new THREE.Group();
        const color = PILL_COLORS[i % PILL_COLORS.length];
        const half = dk(new THREE.CapsuleGeometry(0.36, 0.5, 8, 24));
        const a = new THREE.Mesh(half, dk(new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.05 })));
        const b = new THREE.Mesh(half, dk(new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.25, metalness: 0.05 })));
        a.position.y = 0.3;
        b.position.y = -0.3;
        const band = new THREE.Mesh(dk(new THREE.CylinderGeometry(0.365, 0.365, 0.05, 32)), dk(new THREE.MeshStandardMaterial({ color: INK })));
        const pill = new THREE.Group();
        pill.add(a, b, band);
        pill.rotation.z = 0.9;
        group.add(pill);
        if (m.status !== "none") {
          const ring = new THREE.Mesh(dk(new THREE.TorusGeometry(0.95, 0.035, 12, 64)), dk(new THREE.MeshBasicMaterial({ color: tone(m.status), transparent: true, opacity: 0.9 })));
          ring.userData.ring = true;
          group.add(ring);
        }
        const label = chip(m.name.split(" ")[0], m.status === "review" ? "doctor to review" : m.status === "missing" ? "not fully checked" : "no finding", tone(m.status));
        label.position.set(0, -1.5, 0);
        group.add(label);
        a.userData.med = b.userData.med = m.id;
        dyn.add(group);
        capsules.push({ id: m.id, group, angle: (i / meds.length) * Math.PI * 2, status: m.status, body: a, label });
      });

      // Links: a line from a capsule to a gene marker, or to another capsule.
      const world = (o: THREE.Object3D) => () => o.getWorldPosition(new THREE.Vector3());
      for (const l of ls) {
        const from = capsules.find((c) => c.id === l.from);
        const to = l.toGene ? geneMarks.find((g) => g.gene === l.toGene)?.node : capsules.find((c) => c.id === l.toMed)?.group;
        if (!from || !to) continue;
        const c = tone(l.status);
        const line = new THREE.Line(dk(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])), dk(l.status === "review" ? new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.95 }) : new THREE.LineDashedMaterial({ color: c, dashSize: 0.22, gapSize: 0.16, transparent: true, opacity: 0.9 })));
        const pulse = new THREE.Mesh(dk(new THREE.SphereGeometry(0.11, 12, 12)), dk(new THREE.MeshBasicMaterial({ color: c })));
        dyn.add(line, pulse);
        linkObjs.push({ line, a: world(from.group), b: world(to), status: l.status, pulse });
      }
    };
    rebuild.current = build;
    build();

    // ---- Picking ----
    const ray = new THREE.Raycaster();
    let down = { x: 0, y: 0 };
    const pointer = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    const hitTest = (e: PointerEvent) => {
      ray.setFromCamera(pointer(e), camera);
      const hit = ray.intersectObjects([...capsules.flatMap((c) => c.group.children[0].children), ...geneMarks.map((g) => g.node)], false)[0];
      return hit?.object.userData as { med?: string; gene?: string } | undefined;
    };
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const h = hitTest(e);
      if (h?.med) live.current.onPick?.({ med: h.med });
      else if (h?.gene) live.current.onPick?.({ gene: h.gene });
    };
    const onMove = (e: PointerEvent) => { const h = hitTest(e); renderer.domElement.style.cursor = h?.med || h?.gene ? "pointer" : "grab"; };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointermove", onMove);

    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      labels.setSize(w, h);
      camera.aspect = w / h;
      camera.position.setLength(w / h < 0.75 ? 31 : w / h < 1.35 ? 22.5 : 20);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let raf = 0, last = performance.now(), time = 0, shown = 0, seen = true;
    const io = new IntersectionObserver(([e]) => (seen = e.isIntersecting));
    io.observe(el);
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!seen || document.hidden) return void (last = now);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!reduced) time += dt;
      const { stage: st } = live.current;
      // `shown` eases 0..2 towards the requested stage, so parts arrive rather than pop.
      shown += (st - shown) * Math.min(1, dt * (reduced ? 60 : 2.4));
      const medsIn = THREE.MathUtils.clamp(shown, 0, 1), linksIn = THREE.MathUtils.clamp(shown - 1, 0, 1);
      helix.rotation.y = time * 0.35;
      dust.forEach((d, i) => (d.rotation.y = time * (0.02 + i * 0.012)));
      letters.forEach((l) => (l.position.y += Math.sin(time * 0.5 + l.userData.seed) * 0.0025));
      plinthGlow.scale.setScalar(1 + Math.sin(time * 1.6) * 0.02);
      capsules.forEach((c, i) => {
        const a = c.angle + time * 0.16;
        const r = ORBIT + (1 - medsIn) * 9;
        c.group.position.set(Math.cos(a) * r, (i - (capsules.length - 1) / 2) * 1.4 + 0.5 + Math.sin(a * 2 + i) * 0.2, Math.sin(a) * r * 0.55);
        c.group.scale.setScalar(0.001 + medsIn * 1.45);
        // Labels sit on the outer side of each capsule, so they never cover the helix.
        c.label.position.set(Math.cos(a) >= 0 ? 1.75 : -1.75, -0.05, 0);
        c.group.children[0].rotation.y = time * 0.9 + i;
        const ring = c.group.children.find((k) => k.userData.ring);
        if (ring) { ring.lookAt(camera.position); ring.scale.setScalar(1 + (c.status === "review" ? (Math.sin(time * 3.4 + i) + 1) * 0.09 : 0)); }
      });
      geneMarks.forEach((g, i) => g.node.scale.setScalar(1 + (g.status === "review" ? (Math.sin(time * 3.4 + i) + 1) * 0.12 : 0)));
      linkObjs.forEach((l, i) => {
        const a = l.a(), b = l.b();
        const end = a.clone().lerp(b, linksIn);
        (l.line.geometry as THREE.BufferGeometry).setFromPoints([a, end]);
        l.line.computeLineDistances();
        l.line.visible = linksIn > 0.01;
        l.pulse.visible = linksIn > 0.95;
        l.pulse.position.lerpVectors(a, b, (time * 0.55 + i * 0.3) % 1);
      });
      controls.update();
      renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointermove", onMove);
      controls.dispose();
      [...garbage, ...dynGarbage].forEach((d) => d.dispose());
      scene.environment?.dispose();
      pmrem.dispose();
      renderer.dispose();
      el.replaceChildren();
    };
  }, []);

  useEffect(() => rebuild.current(), [medications, genes, links]);

  return <div ref={host} className={className} style={{ position: "relative", width: "100%", height: "100%", minHeight: 320, ...style }} role="img" aria-label="Your DNA with your medications orbiting it. Lines mark where a medication meets a gene that our rules flag." />;
}
