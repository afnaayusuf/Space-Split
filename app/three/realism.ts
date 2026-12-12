import * as THREE from 'three';
import type { Vehicle } from '../model/types';

/**
 * The load as Google would draw it: the container and the open crate as plain planes (a floor with a faint grid and
 * four walls, facing in), crates as boxes painted in their layout's colour with their number and size printed on every
 * face. Textures are drawn on canvases; sizes are in metres.
 */

/** Pushes a surface's depth back a hair, so lines drawn on it (edges, seams) always win and never flicker. */
const backed = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };

/**
 * A floor as Google draws a canvas: a soft tonal surface with a faint grid, a line every `cell` metres and a stronger
 * one every five. One texture per tone, tiled; kept for the page's life.
 */
const grids = new Map<string, THREE.CanvasTexture>();
function gridTexture(base: string, line: string): THREE.CanvasTexture {
  const key = `${base}/${line}`;
  let t = grids.get(key);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 640;
  const x = c.getContext('2d')!;
  x.fillStyle = base;
  x.fillRect(0, 0, 640, 640);
  x.strokeStyle = line;
  for (let k = 0; k <= 5; k++) {
    const v = k * 128;
    x.globalAlpha = k % 5 === 0 ? 1 : 0.7;
    x.lineWidth = k % 5 === 0 ? 6 : 3;
    x.beginPath();
    x.moveTo(v, 0);
    x.lineTo(v, 640);
    x.moveTo(0, v);
    x.lineTo(640, v);
    x.stroke();
  }
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.userData.shared = true;
  grids.set(key, t);
  return t;
}

/** A floor plane `L` × `W` m at height y, its grid a line every `cell` m (from its corner x0, z0 = its middle in z). */
function gridFloor(L: number, W: number, x0: number, y: number, cell: number, tones: ContainerTones): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(L, W).rotateX(-Math.PI / 2).translate(x0 + L / 2, y, 0);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  // (a tile is five cells)
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * L) / (5 * cell), (uv.getY(i) * W) / (5 * cell));
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: gridTexture(tones.floor, tones.grid), ...backed }));
  m.receiveShadow = true;
  return m;
}

/** Walls round a floor, each a plane facing in: drawn from inside only, so those between the camera and what is in drop away. */
function wallsRound(g: THREE.Group, x0: number, x1: number, z0: number, z1: number, y0: number, H: number, tones: ContainerTones) {
  const wall = (w: number, turn: number, x: number, z: number, color: string) => {
    const geo = new THREE.PlaneGeometry(w, H).rotateY(turn).translate(x, y0 + H / 2, z);
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, ...backed }));
    m.receiveShadow = true;
    g.add(m);
  };
  const L = x1 - x0;
  const W = z1 - z0;
  wall(L, 0, (x0 + x1) / 2, z0, tones.wall); // the far side, facing +z
  wall(L, Math.PI, (x0 + x1) / 2, z1, tones.wall); // the near side, facing −z
  wall(W, Math.PI / 2, x0, (z0 + z1) / 2, tones.end); // the front end, facing +x
  wall(W, -Math.PI / 2, x1, (z0 + z1) / 2, tones.end); // the far end, facing −x
}

export interface ContainerTones {
  wall: string;
  end: string;
  floor: string;
  grid: string;
}
/** Google's tonal greys and blues: the walls a shade apart, the floor lighter, its grid a little darker. */
export const CONTAINER_LIGHT: ContainerTones = { wall: '#e6ebf2', end: '#d8e0ea', floor: '#e4e9f0', grid: '#c3cedb' };
export const CONTAINER_DARK: ContainerTones = { wall: '#2f3338', end: '#292c31', floor: '#3a3e44', grid: '#4a4f56' };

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
  g.add(gridFloor(L, W, 0, deck, 0.1, tones));
  wallsRound(g, 0, L, -W / 2, W / 2, deck, H, tones);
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

/**
 * The open crate of the crate view, as the container is drawn: its floor (a grid of 100 mm cells) and its four walls,
 * plain planes facing in, no frame; the walls between the camera and the stacks drop away. Centred on its group's
 * origin; sizes in mm.
 */
export function buildCratePlanes(L: number, W: number, H: number, board: number, skid: number, tones: ContainerTones): THREE.Group {
  const l = L / 1000;
  const w = W / 1000;
  const h = H / 1000;
  const b = board / 1000;
  const floorY = -h / 2 + skid / 1000;
  const g = new THREE.Group();
  const il = l - 2 * b;
  const iw = w - 2 * b;
  g.add(gridFloor(il, iw, -il / 2, floorY, 0.1, tones));
  wallsRound(g, -il / 2, il / 2, -iw / 2, iw / 2, floorY, h / 2 - floorY, tones);
  return g;
}
