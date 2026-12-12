import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vehicle } from '../model/types';

/**
 * The load as it looks on the dock: a steel ISO container (corrugated walls, posts and castings, a plank floor, the
 * doors swung open) and plywood crates with battens on their edges and a shipping label on their sides. Textures are
 * drawn on canvases once and shared; sizes are in metres.
 */

const shared = <T extends THREE.Texture>(t: T) => {
  t.userData.shared = true;
  return t;
};

/** Plywood: pale pine with long grain, tiling every 0.8 m. */
let plywood: THREE.CanvasTexture | null = null;
export function plywoodTexture(): THREE.CanvasTexture {
  if (plywood) return plywood;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const x = c.getContext('2d')!;
  x.fillStyle = '#d9bd8e';
  x.fillRect(0, 0, 512, 512);
  // a seeded scatter of grain lines, darker and lighter, gently waving
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 140; i++) {
    const y0 = rnd() * 512;
    const amp = 2 + rnd() * 6;
    const k = 0.004 + rnd() * 0.012;
    const dark = rnd() < 0.7;
    x.strokeStyle = dark ? `rgba(120, 82, 40, ${0.05 + rnd() * 0.12})` : `rgba(255, 238, 205, ${0.06 + rnd() * 0.1})`;
    x.lineWidth = 0.6 + rnd() * 2.2;
    x.beginPath();
    for (let px = 0; px <= 512; px += 8) {
      const y = y0 + Math.sin(px * k + i) * amp;
      if (px === 0) x.moveTo(px, y);
      else x.lineTo(px, y);
    }
    x.stroke();
  }
  // a few knots
  for (let i = 0; i < 5; i++) {
    const kx = rnd() * 512;
    const ky = rnd() * 512;
    const g = x.createRadialGradient(kx, ky, 0, kx, ky, 9);
    g.addColorStop(0, 'rgba(110, 70, 30, 0.45)');
    g.addColorStop(1, 'rgba(110, 70, 30, 0)');
    x.fillStyle = g;
    x.beginPath();
    x.ellipse(kx, ky, 12, 5, 0, 0, Math.PI * 2);
    x.fill();
  }
  plywood = shared(new THREE.CanvasTexture(c));
  plywood.colorSpace = THREE.SRGBColorSpace;
  plywood.wrapS = plywood.wrapT = THREE.RepeatWrapping;
  plywood.anisotropy = 4;
  return plywood;
}

/** The container floor: hardwood boards along its length, tiling every 2.4 m. */
let planks: THREE.CanvasTexture | null = null;
function plankTexture(): THREE.CanvasTexture {
  if (planks) return planks;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const x = c.getContext('2d')!;
  let seed = 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rows = 8;
  for (let r = 0; r < rows; r++) {
    const y = (r * 512) / rows;
    const l = 30 + rnd() * 10;
    x.fillStyle = `hsl(${24 + rnd() * 8}, ${34 + rnd() * 10}%, ${l}%)`;
    x.fillRect(0, y, 512, 512 / rows);
    for (let i = 0; i < 18; i++) {
      x.strokeStyle = `rgba(30, 16, 6, ${0.08 + rnd() * 0.12})`;
      x.lineWidth = 1;
      const yy = y + rnd() * (512 / rows);
      x.beginPath();
      x.moveTo(0, yy);
      x.lineTo(512, yy + (rnd() - 0.5) * 4);
      x.stroke();
    }
    // board joints across, staggered
    x.fillStyle = 'rgba(20, 10, 4, 0.55)';
    const j = rnd() * 512;
    x.fillRect(j, y, 2, 512 / rows);
    x.fillRect(0, y, 512, 1.5);
  }
  planks = shared(new THREE.CanvasTexture(c));
  planks.colorSpace = THREE.SRGBColorSpace;
  planks.wrapS = planks.wrapT = THREE.RepeatWrapping;
  planks.anisotropy = 4;
  return planks;
}

/** UVs in metres over `tile`: every face of a box shows the texture at one scale, whatever its size. */
function metricUV(geo: THREE.BufferGeometry, tile: number) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    // grain along the longest way of each face: x on the sides and the top, z on the ends
    if (ny > 0.5) uv.setXY(i, px / tile, pz / tile);
    else if (nx > 0.5) uv.setXY(i, pz / tile, py / tile);
    else uv.setXY(i, px / tile, py / tile);
  }
  uv.needsUpdate = true;
}

/** One corrugated steel panel `len` long and `h` high, its profile across z (outward −z), standing on y = 0. */
function corrugated(len: number, h: number, pitch = 0.278, depth = 0.036, sheet = 0.004): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = Math.max(1, Math.round(len / pitch));
  const p = len / n;
  // a trapezoid wave: flat out, slope, flat in, slope
  const wave: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const x0 = i * p;
    wave.push([x0, 0], [x0 + p * 0.3, 0], [x0 + p * 0.42, depth], [x0 + p * 0.88, depth], [x0 + p, 0]);
  }
  s.moveTo(wave[0][0], wave[0][1]);
  for (const [x, y] of wave.slice(1)) s.lineTo(x, y);
  for (const [x, y] of [...wave].reverse()) s.lineTo(x, y + sheet);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); // extrusion up the wall, the waves outward along −z
  g.deleteAttribute('uv');
  return g;
}

/** A wall hidden while the camera is outside it: the cut-away cargo programs show, whichever way the view turns. */
export interface Cull {
  obj: THREE.Object3D;
  normal: THREE.Vector3; // outward, in the container's frame (it is never turned)
}

export interface ContainerTones {
  steel: string;
  steelDark: string;
  casting: string;
}
export const STEEL_LIGHT: ContainerTones = { steel: '#5d7e9b', steelDark: '#3e566c', casting: '#2c3640' };
export const STEEL_DARK: ContainerTones = { steel: '#4e6b85', steelDark: '#33475a', casting: '#1d252c' };

/**
 * An ISO container round the load space of `v` (inside L × W × H, mm), its floor at `deck`, the front end at x = 0 and
 * the doors at x = L, standing on the ground.
 */
export function buildContainer(v: Vehicle, tones: ContainerTones): { group: THREE.Group; deck: number; culls: Cull[] } {
  const g = new THREE.Group();
  const L = v.L / 1000;
  const W = v.W / 1000;
  const H = v.H / 1000;
  const deck = 0.16;
  const steel = new THREE.MeshLambertMaterial({ color: tones.steel, side: THREE.DoubleSide });
  const dark = new THREE.MeshLambertMaterial({ color: tones.steelDark });
  const cast = new THREE.MeshLambertMaterial({ color: tones.casting });
  const culls: Cull[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    b.castShadow = true;
    b.receiveShadow = true;
    return b;
  };

  // the floor: boards on cross members, the bottom rails along the sides
  const fgeo = new THREE.BoxGeometry(L, 0.03, W);
  metricUV(fgeo, 2.4);
  const floor = new THREE.Mesh(fgeo, new THREE.MeshLambertMaterial({ map: plankTexture() }));
  floor.position.set(L / 2, deck - 0.015, 0);
  floor.receiveShadow = true;
  g.add(floor);
  for (let x = 0.3; x < L; x += 0.6) g.add(box(0.06, deck - 0.03, W, x, (deck - 0.03) / 2, 0, cast));

  // the side walls (each its own, hidden from outside, with the door leaf on that side), with their rails
  const walls = new Map<number, THREE.Group>();
  for (const side of [-1, 1]) {
    const wall = new THREE.Group();
    walls.set(side, wall);
    const panel = new THREE.Mesh(corrugated(L, H), steel);
    // (the waves face out: the far side's outward is −z, the near side's +z)
    if (side > 0) panel.scale.z = -1;
    panel.position.set(0, deck, side * (W / 2 + 0.005));
    panel.receiveShadow = true;
    wall.add(panel);
    g.add(wall);
    culls.push({ obj: wall, normal: new THREE.Vector3(0, 0, side) });
    g.add(box(L, 0.16, 0.12, L / 2, deck - 0.06, side * (W / 2 + 0.06), dark));
    g.add(box(L, 0.1, 0.12, L / 2, deck + H + 0.05, side * (W / 2 + 0.06), dark));
  }
  // the front end: corrugated across, hidden from outside it
  {
    const wall = new THREE.Group();
    const panel = new THREE.Mesh(corrugated(W, H), steel);
    panel.rotation.y = -Math.PI / 2;
    panel.position.set(-0.005, deck, -W / 2);
    panel.scale.z = -1;
    wall.add(panel);
    g.add(wall);
    culls.push({ obj: wall, normal: new THREE.Vector3(-1, 0, 0) });
    g.add(box(0.12, 0.1, W + 0.24, -0.06, deck + H + 0.05, 0, dark));
    g.add(box(0.12, 0.12, W + 0.24, -0.06, deck - 0.06, 0, dark));
  }
  // corner posts, the door frame's header and sill, and the eight castings
  for (const x of [-0.07, L + 0.07])
    for (const z of [-1, 1]) {
      g.add(box(0.14, H + 0.16, 0.14, x, deck + H / 2, z * (W / 2 + 0.07), dark));
      g.add(box(0.18, 0.12, 0.17, x, 0.06, z * (W / 2 + 0.07), cast));
      g.add(box(0.18, 0.12, 0.17, x, deck + H + 0.1, z * (W / 2 + 0.07), cast));
    }
  g.add(box(0.14, 0.18, W + 0.28, L + 0.07, deck + H + 0.07, 0, dark));
  g.add(box(0.14, 0.12, W + 0.28, L + 0.07, deck - 0.06, 0, dark));

  // the doors, swung open on their hinges at the corner posts: corrugated leaves with their locking bars
  for (const side of [-1, 1]) {
    const leaf = new THREE.Group();
    const w = W / 2;
    const panel = new THREE.Mesh(corrugated(w, H, 0.25, 0.03), steel);
    panel.position.set(0, 0, 0);
    leaf.add(panel);
    for (const t of [0.28, 0.72]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, H + 0.12, 8), cast);
      bar.position.set(w * t, H / 2, -0.05);
      leaf.add(bar);
    }
    // hinge at the post, the leaf turned out past square to lie off the side
    leaf.position.set(L + 0.14, deck, side * (W / 2 + 0.1));
    leaf.rotation.y = side > 0 ? -Math.PI * 0.62 : Math.PI * 0.62;
    if (side < 0) leaf.scale.z = -1;
    leaf.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o as THREE.Mesh).castShadow = true) : null));
    walls.get(side)!.add(leaf);
  }
  return { group: g, deck, culls };
}

export interface CrateLook {
  no: number;
  /** The crate's size, as on its label ("86 × 54 × 10 in"). */
  name: string;
  /** Gross weight, kg. */
  kg: number;
  /** Its type's colour, a stripe on the label. */
  tint: string;
}

/** A shipping label for a crate's side: its number large, its size and weight, a stripe in its type's colour. */
function labelTexture(look: CrateLook): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 384;
  c.height = 192;
  const x = c.getContext('2d')!;
  x.fillStyle = '#f7f4ec';
  x.fillRect(0, 0, 384, 192);
  x.fillStyle = look.tint;
  x.fillRect(0, 0, 26, 192);
  x.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  x.lineWidth = 3;
  x.strokeRect(1.5, 1.5, 381, 189);
  x.fillStyle = '#1d232a';
  x.textBaseline = 'alphabetic';
  x.font = '700 92px "IBM Plex Mono", Consolas, monospace';
  x.fillText(String(look.no), 46, 100);
  x.font = '600 24px "IBM Plex Sans", "Segoe UI", sans-serif';
  x.fillText('CRATE', 48, 30);
  x.font = '500 26px "IBM Plex Mono", Consolas, monospace';
  x.fillText(look.name.replace(/ in$/, '"'), 46, 142);
  x.fillText(`${Math.round(look.kg)} kg gross`, 46, 176);
  // "this way up": two arrows at the right
  x.strokeStyle = '#1d232a';
  x.fillStyle = '#1d232a';
  x.lineWidth = 6;
  for (const ax of [318, 352]) {
    x.beginPath();
    x.moveTo(ax, 104);
    x.lineTo(ax, 58);
    x.stroke();
    x.beginPath();
    x.moveTo(ax - 13, 66);
    x.lineTo(ax, 44);
    x.lineTo(ax + 13, 66);
    x.closePath();
    x.fill();
  }
  x.fillRect(304, 112, 62, 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export interface WoodCrate {
  group: THREE.Group;
  body: THREE.Mesh;
  edges: THREE.LineSegments;
  label: THREE.Mesh;
  /** The battens and the side labels: hidden with the label when the crate is seen through. */
  dress: THREE.Object3D[];
}

/** A closed plywood crate of the given outer size (mm, as placed), centred on its group's origin. */
export function buildWoodCrate(L: number, W: number, H: number, look: CrateLook, lid: THREE.Texture): WoodCrate {
  const l = L / 1000;
  const w = W / 1000;
  const h = H / 1000;
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(l, h, w);
  metricUV(geo, 0.8);
  const body = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: plywoodTexture(), transparent: true, opacity: 1 }));
  body.castShadow = true;
  body.receiveShadow = true;
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: '#6e5233', transparent: true, opacity: 0.55 }));
  // battens along the twelve edges, a little proud of the faces
  const b = Math.max(0.012, Math.min(0.05, Math.min(l, w, h) / 6));
  const bars: THREE.BufferGeometry[] = [];
  const bar = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
    const bg = new THREE.BoxGeometry(sx, sy, sz);
    bg.translate(x, y, z);
    bars.push(bg);
  };
  for (const y of [-1, 1])
    for (const z of [-1, 1]) bar(l + 0.004, b, b, 0, (y * (h - b)) / 2, (z * (w - b + 0.004)) / 2);
  for (const y of [-1, 1])
    for (const x of [-1, 1]) bar(b, b, w + 0.004, (x * (l - b + 0.004)) / 2, (y * (h - b)) / 2, 0);
  for (const x of [-1, 1])
    for (const z of [-1, 1]) bar(b, h, b, (x * (l - b + 0.004)) / 2, 0, (z * (w - b + 0.004)) / 2);
  const merged = mergeGeometries(bars);
  bars.forEach((x) => x.dispose());
  metricUV(merged, 0.8);
  const battens = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ map: plywoodTexture(), color: '#b98d57' }));
  battens.castShadow = true;
  // the crate number on the lid
  const size = Math.min(l, w) * 0.42;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: lid, transparent: true, depthWrite: false }));
  label.rotation.x = -Math.PI / 2;
  label.position.y = h / 2 + 0.002;
  // the shipping label on both long sides, as big as the side allows
  const dress: THREE.Object3D[] = [battens];
  const lw = Math.min(l * 0.55, 0.42, (h - 2 * b) * 0.9 * 2);
  if (lw > 0.06) {
    const tex = labelTexture(look);
    const lm = new THREE.MeshLambertMaterial({ map: tex });
    for (const z of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(lw, lw / 2), lm);
      plate.position.set(0, 0, z * (w / 2 + 0.002));
      if (z < 0) plate.rotation.y = Math.PI;
      dress.push(plate);
      g.add(plate);
    }
  }
  g.add(body, battens, edges, label);
  return { group: g, body, edges, label, dress };
}

/** The open crate of the crate view: a plywood floor on skids, a batten frame round see-through plywood sides. */
export function buildWoodOpenCrate(L: number, W: number, H: number, board: number, skid: number): THREE.Group {
  const l = L / 1000;
  const w = W / 1000;
  const h = H / 1000;
  const g = new THREE.Group();
  const base = Math.max(skid, board) / 1000;
  const fgeo = new THREE.BoxGeometry(l, base, w);
  metricUV(fgeo, 0.8);
  const floor = new THREE.Mesh(fgeo, new THREE.MeshLambertMaterial({ map: plywoodTexture() }));
  floor.position.y = -h / 2 + base / 2;
  floor.receiveShadow = true;
  floor.castShadow = true;
  g.add(floor);
  const t = board / 1000;
  const wallH = h - skid / 1000;
  const y = -h / 2 + skid / 1000 + wallH / 2;
  const side = new THREE.MeshLambertMaterial({ map: plywoodTexture(), transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
  for (const [sx, sz, x, z] of [
    [l, t, 0, w / 2 - t / 2],
    [l, t, 0, -w / 2 + t / 2],
    [t, w, l / 2 - t / 2, 0],
    [t, w, -l / 2 + t / 2, 0],
  ] as [number, number, number, number][]) {
    const geo = new THREE.BoxGeometry(sx, wallH, sz);
    metricUV(geo, 0.8);
    const m = new THREE.Mesh(geo, side);
    m.position.set(x, y, z);
    m.renderOrder = 2;
    g.add(m);
  }
  // the frame: battens up the corners and round the top
  const b = Math.max(0.02, Math.min(0.05, Math.min(l, w) / 14));
  const bars: THREE.BufferGeometry[] = [];
  const bar = (sx: number, sy: number, sz: number, x: number, yy: number, z: number) => {
    const bg = new THREE.BoxGeometry(sx, sy, sz);
    bg.translate(x, yy, z);
    bars.push(bg);
  };
  const top = y + wallH / 2 - b / 2;
  for (const x of [-1, 1]) for (const z of [-1, 1]) bar(b, wallH, b, (x * (l - b)) / 2, y, (z * (w - b)) / 2);
  for (const z of [-1, 1]) bar(l, b, b, 0, top, (z * (w - b)) / 2);
  for (const x of [-1, 1]) bar(b, b, w, (x * (l - b)) / 2, top, 0);
  const merged = mergeGeometries(bars);
  bars.forEach((x) => x.dispose());
  metricUV(merged, 0.8);
  const frame = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ map: plywoodTexture(), color: '#b98d57' }));
  frame.castShadow = true;
  g.add(frame);
  return g;
}
