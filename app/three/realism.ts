import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vehicle } from '../model/types';

/**
 * The load as a planner draws it: the container as plain planes (a floor and four walls), crates as boxes painted in
 * their layout's colour with their number and size printed on every face, and the open crate of the crate view in
 * plywood. Textures are drawn on canvases; sizes are in metres.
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
    const l = 60 + rnd() * 9;
    x.fillStyle = `hsl(${30 + rnd() * 6}, ${26 + rnd() * 10}%, ${l}%)`;
    x.fillRect(0, y, 512, 512 / rows);
    for (let i = 0; i < 18; i++) {
      x.strokeStyle = `rgba(90, 60, 30, ${0.05 + rnd() * 0.08})`;
      x.lineWidth = 1;
      const yy = y + rnd() * (512 / rows);
      x.beginPath();
      x.moveTo(0, yy);
      x.lineTo(512, yy + (rnd() - 0.5) * 4);
      x.stroke();
    }
    // board joints across, staggered
    x.fillStyle = 'rgba(80, 52, 26, 0.35)';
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

export interface ContainerTones {
  wall: string;
  end: string;
  floor: string;
}
export const CONTAINER_LIGHT: ContainerTones = { wall: '#eef2f6', end: '#dfe6ed', floor: '#ffffff' };
export const CONTAINER_DARK: ContainerTones = { wall: '#3b4450', end: '#333b46', floor: '#b9b0a4' };

/** Pushes a surface's depth back a hair, so lines drawn on it (edges, seams) always win and never flicker. */
const backed = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };

/**
 * The container as five planes: the floor and four walls, each facing in. A wall is drawn only from its inner side, so
 * the walls between the camera and the load drop out by themselves from any angle; nothing overlaps, nothing flickers.
 * The front end is at x = 0, the doors at x = L; the floor is just off the ground.
 */
export function buildContainer(v: Vehicle, tones: ContainerTones): { group: THREE.Group; deck: number } {
  const g = new THREE.Group();
  const L = v.L / 1000;
  const W = v.W / 1000;
  const H = v.H / 1000;
  const deck = 0.02;
  const fgeo = new THREE.PlaneGeometry(L, W).rotateX(-Math.PI / 2).translate(L / 2, deck, 0);
  const uv = fgeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * L) / 2.4, (uv.getY(i) * W) / 2.4);
  const floor = new THREE.Mesh(fgeo, new THREE.MeshLambertMaterial({ map: plankTexture(), color: tones.floor, ...backed }));
  floor.receiveShadow = true;
  g.add(floor);
  const wall = (w: number, turn: number, x: number, z: number, color: string) => {
    const geo = new THREE.PlaneGeometry(w, H).rotateY(turn).translate(x, deck + H / 2, z);
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, ...backed }));
    m.receiveShadow = true;
    g.add(m);
  };
  wall(L, 0, L / 2, -W / 2, tones.wall); // far side, facing +z
  wall(L, Math.PI, L / 2, W / 2, tones.wall); // near side, facing −z
  wall(W, Math.PI / 2, 0, 0, tones.end); // front end, facing +x
  wall(W, -Math.PI / 2, L, 0, tones.end); // doors, facing −x
  return { group: g, deck };
}

export interface CrateLook {
  no: number;
  /** The crate's size as printed on it ("91 × 70 × 10 in"). */
  size: string;
  /** Its layout's colour: the whole crate is painted in it. */
  color: string;
}

/** The ink for text on a colour: near-black on light colours, white on dark ones. */
function inkOn(hex: string): string {
  const c = new THREE.Color(hex);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; // linear
  return lum > 0.18 ? '#1f1f1f' : '#ffffff';
}

const FACE_FONT = '"Google Sans", "Google Sans Text", "Segoe UI", system-ui, sans-serif';

/** An up-arrow pair, the "this way up" mark, in a box `s` high with its top-left at (x, y). */
function thisWayUp(c: CanvasRenderingContext2D, x: number, y: number, s: number, ink: string) {
  c.save();
  c.strokeStyle = ink;
  c.fillStyle = ink;
  c.lineWidth = Math.max(1.5, s * 0.09);
  for (const ax of [x + s * 0.28, x + s * 0.72]) {
    c.beginPath();
    c.moveTo(ax, y + s * 0.8);
    c.lineTo(ax, y + s * 0.3);
    c.stroke();
    c.beginPath();
    c.moveTo(ax - s * 0.14, y + s * 0.36);
    c.lineTo(ax, y + s * 0.12);
    c.lineTo(ax + s * 0.14, y + s * 0.36);
    c.closePath();
    c.fill();
  }
  c.fillRect(x + s * 0.1, y + s * 0.88, s * 0.8, c.lineWidth);
  c.restore();
}

/**
 * One face of a crate, drawn on its canvas: its colour, a fine border, and the crate's number and size, repeated along a
 * long face as on a printed carton. The top carries the number large.
 */
function paintFace(cv: HTMLCanvasElement, look: CrateLook, top: boolean) {
  const c = cv.getContext('2d')!;
  const W = cv.width;
  const H = cv.height;
  const ink = inkOn(look.color);
  c.fillStyle = look.color;
  c.fillRect(0, 0, W, H);
  const b = Math.max(2, Math.min(W, H) * 0.025);
  c.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  c.lineWidth = b;
  c.strokeRect(b / 2, b / 2, W - b, H - b);
  c.fillStyle = ink;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const no = String(look.no);
  if (top) {
    // the number as large as the lid allows, the size under it
    const big = Math.min(H * 0.42, (W * 0.5) / Math.max(1, no.length * 0.6));
    c.font = `700 ${big}px ${FACE_FONT}`;
    c.fillText(no, W / 2, H / 2 - big * 0.18);
    const small = Math.min(big * 0.3, (W * 0.8) / (look.size.length * 0.52));
    c.font = `500 ${small}px ${FACE_FONT}`;
    c.fillText(look.size, W / 2, H / 2 + big * 0.5);
    return;
  }
  // a side: "Crate 7" over the size in a block, the arrows beside it; as many blocks as fit along the face
  const two = H / W > 0.2;
  const big = two ? H * 0.3 : H * 0.48;
  const small = two ? big * 0.48 : big * 0.62;
  c.font = `700 ${big}px ${FACE_FONT}`;
  const label = `Crate ${no}`;
  const tw = c.measureText(label).width;
  c.font = `500 ${small}px ${FACE_FONT}`;
  const sw = c.measureText(look.size).width;
  const arrows = big * 1.05;
  const block = two ? Math.max(tw, sw) + arrows * 1.3 : tw + sw + big * 0.8 + arrows * 1.3;
  const n = Math.max(1, Math.min(4, Math.floor(W / (block * 1.5))));
  if (block > W * 0.94) {
    // too narrow for the words: the number alone
    const fit = Math.min(H * 0.6, W * 0.7);
    c.font = `700 ${fit}px ${FACE_FONT}`;
    c.fillText(no, W / 2, H / 2);
    return;
  }
  for (let i = 0; i < n; i++) {
    const cx = (W * (i + 0.5)) / n;
    const x0 = cx - block / 2;
    thisWayUp(c, x0, H / 2 - arrows / 2, arrows, ink);
    const tx = x0 + arrows * 1.3;
    c.textAlign = 'left';
    if (two) {
      c.font = `700 ${big}px ${FACE_FONT}`;
      c.fillText(label, tx, H / 2 - big * 0.42);
      c.font = `500 ${small}px ${FACE_FONT}`;
      c.fillText(look.size, tx, H / 2 + big * 0.55);
    } else {
      c.font = `700 ${big}px ${FACE_FONT}`;
      c.fillText(label, tx, H / 2);
      c.font = `500 ${small}px ${FACE_FONT}`;
      c.fillText(look.size, tx + tw + big * 0.8, H / 2 + big * 0.04);
    }
  }
}

/** A canvas for a face `w` × `h` m at about 360 px a metre, its long side at most 1024 px. */
function faceCanvas(w: number, h: number): HTMLCanvasElement {
  const k = Math.min(360, 1024 / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.max(16, Math.round(w * k));
  cv.height = Math.max(16, Math.round(h * k));
  return cv;
}

export interface LabelledCrate {
  group: THREE.Group;
  body: THREE.Mesh;
  edges: THREE.LineSegments;
  /** One material a face: +x, −x, top, bottom, +z, −z. */
  faces: THREE.MeshLambertMaterial[];
  /** Paints the faces again: once the app's font has loaded, the text is set in it. */
  repaint: () => void;
}

/** A closed crate of the given outer size (mm, as placed), centred on its group's origin, painted in its colour with its number and size on every face. */
export function buildLabelledCrate(L: number, W: number, H: number, look: CrateLook): LabelledCrate {
  const l = L / 1000;
  const w = W / 1000;
  const h = H / 1000;
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(l, h, w);
  // the ends (±x) are w × h, the lid l × w, the sides (±z) l × h
  const parts: [HTMLCanvasElement, number, number, boolean][] = [
    [faceCanvas(w, h), w, h, false],
    [faceCanvas(l, w), l, w, true],
    [faceCanvas(l, h), l, h, false],
  ];
  const tex = parts.map(([cv]) => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  });
  const repaint = () => {
    parts.forEach(([cv, , , top], i) => {
      paintFace(cv, look, top);
      tex[i].needsUpdate = true;
    });
  };
  repaint();
  const mat = (map: THREE.Texture | null) => new THREE.MeshLambertMaterial({ map, color: map ? '#ffffff' : look.color, transparent: true, opacity: 1, ...backed });
  const faces = [mat(tex[0]), mat(tex[0]), mat(tex[1]), mat(null), mat(tex[2]), mat(tex[2])];
  const body = new THREE.Mesh(geo, faces);
  body.castShadow = true;
  body.receiveShadow = true;
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: '#1f1f1f', transparent: true, opacity: 0.55 }));
  g.add(body, edges);
  return { group: g, body, edges, faces, repaint };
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
