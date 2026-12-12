import * as THREE from 'three';
import type { Vehicle } from '../model/types';

/**
 * The load as Google would draw it: the container and the open crate as planes (a panelled floor and four ribbed walls,
 * facing in, no frame), crates as boxes painted in their layout's colour with their number and size printed on every
 * face. Textures are drawn on canvases; sizes are in metres.
 */

/** Pushes a surface's depth back a hair, so lines drawn on it (edges, seams) always win and never flicker. */
const backed = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };

/** A tiny seeded noise: the same grain every time. */
function grain(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

const textures = new Map<string, THREE.Texture>();
/** A canvas texture made once and kept (a colour map in sRGB; a normal map linear). */
function canvasTexture(key: string, size: number, draw: (x: CanvasRenderingContext2D, n: number) => void, color = true): THREE.Texture {
  let t = textures.get(key);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.userData.shared = true;
  textures.set(key, t);
  return t;
}

/** A normal map from a height function h(u, v) over the tile (0..1), for light to catch the relief. */
function normalTexture(key: string, size: number, h: (u: number, v: number) => number, strength: number): THREE.Texture {
  return canvasTexture(
    key,
    size,
    (x, n) => {
      const img = x.createImageData(n, n);
      const d = 1 / n;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const u = i / n;
          const v = j / n;
          const dx = (h((u + d) % 1, v) - h((u - d + 1) % 1, v)) * strength;
          const dy = (h(u, (v + d) % 1) - h(u, (v - d + 1) % 1)) * strength;
          const len = Math.hypot(dx, dy, 1);
          const o = (j * n + i) * 4;
          img.data[o] = (-dx / len) * 127.5 + 127.5;
          img.data[o + 1] = (dy / len) * 127.5 + 127.5;
          img.data[o + 2] = (1 / len) * 127.5 + 127.5;
          img.data[o + 3] = 255;
        }
      x.putImageData(img, 0, 0);
    },
    false,
  );
}

/**
 * The floor, as a game's level floor is drawn before it has its art: panels in a soft two-tone checker, two to a
 * tile's side, each with a bevelled joint and a fine grid of five cells on it, a little grain — in the theme's tones.
 * One texture: two panels by two.
 */
function floorMaps(tones: ContainerTones): { map: THREE.Texture; normalMap: THREE.Texture } {
  const map = canvasTexture(`floor/${tones.floor}/${tones.floor2}/${tones.grid}`, 1024, (x, n) => {
    const half = n / 2;
    const rnd = grain(7);
    for (let a = 0; a < 2; a++)
      for (let b = 0; b < 2; b++) {
        x.fillStyle = (a + b) % 2 ? tones.floor2 : tones.floor;
        x.fillRect(a * half, b * half, half, half);
      }
    // the fine grid: five cells to a panel
    x.strokeStyle = tones.grid;
    x.lineWidth = 2;
    x.globalAlpha = 0.55;
    for (let k = 1; k < 10; k++) {
      if (k === 5) continue;
      const v = (k * n) / 10;
      x.beginPath();
      x.moveTo(v, 0);
      x.lineTo(v, n);
      x.moveTo(0, v);
      x.lineTo(n, v);
      x.stroke();
    }
    // the joints between panels
    x.globalAlpha = 1;
    x.lineWidth = 5;
    for (const v of [0, half, n]) {
      x.beginPath();
      x.moveTo(v, 0);
      x.lineTo(v, n);
      x.moveTo(0, v);
      x.lineTo(n, v);
      x.stroke();
    }
    // grain
    for (let k = 0; k < 9000; k++) {
      x.globalAlpha = 0.035 + rnd() * 0.05;
      x.fillStyle = rnd() < 0.5 ? '#000000' : '#ffffff';
      x.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  });
  // a bevel round each panel: the height falls off over its last 3 %
  const bevel = (u: number) => {
    const f = (u * 2) % 1;
    const e = Math.min(f, 1 - f);
    return Math.min(1, e / 0.03);
  };
  const normalMap = normalTexture('floor/n', 512, (u, v) => Math.min(bevel(u), bevel(v)), 2.2);
  return { map, normalMap };
}

/** Walls ribbed as a container's are (`pitch` across a tile; the flat face, the slope, the rib), in the theme's tone with a little grain. */
function wallMaps(color: string): { map: THREE.Texture; normalMap: THREE.Texture } {
  const map = canvasTexture(`wall/${color}`, 256, (x, n) => {
    x.fillStyle = color;
    x.fillRect(0, 0, n, n);
    const rnd = grain(3);
    for (let k = 0; k < 1800; k++) {
      x.globalAlpha = 0.03 + rnd() * 0.04;
      x.fillStyle = rnd() < 0.5 ? '#000000' : '#ffffff';
      x.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  });
  // the profile across one rib: flat, up, flat, down (a container's trapezoid corrugation)
  const rib = (u: number) => (u < 0.3 ? 0 : u < 0.42 ? (u - 0.3) / 0.12 : u < 0.88 ? 1 : (1 - u) / 0.12);
  const normalMap = normalTexture('wall/n2', 256, (u) => rib(u), 3.2);
  return { map, normalMap };
}

/** A plane's UVs in metres over `tile` (a texture repeat every `tile` m). */
function tileUV(geo: THREE.BufferGeometry, w: number, h: number, tile: number) {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / tile);
  uv.needsUpdate = true;
}

/** A floor plane `L` × `W` m at height y (from its corner x0; its middle at z = 0), its panels `panel` m across. */
function gridFloor(L: number, W: number, x0: number, y: number, panel: number, tones: ContainerTones): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(L, W).rotateX(-Math.PI / 2).translate(x0 + L / 2, y, 0);
  tileUV(geo, L, W, 2 * panel);
  const { map, normalMap } = floorMaps(tones);
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.82, metalness: 0, ...backed }));
  m.receiveShadow = true;
  return m;
}

/**
 * Walls round a floor, each a plane facing in, ribbed (`rib` m from rib to rib): drawn from inside only, so those
 * between the camera and what is in drop away.
 */
function wallsRound(g: THREE.Group, x0: number, x1: number, z0: number, z1: number, y0: number, H: number, tones: ContainerTones, rib: number) {
  const wall = (w: number, turn: number, x: number, z: number, color: string) => {
    const geo = new THREE.PlaneGeometry(w, H);
    tileUV(geo, w, H, rib);
    geo.rotateY(turn).translate(x, y0 + H / 2, z);
    const { map, normalMap } = wallMaps(color);
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(1, 1), roughness: 0.7, metalness: 0, ...backed }));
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
  /** The floor's two panel tones, and its grid and joints. */
  floor: string;
  floor2: string;
  grid: string;
}
/** Google's tonal greys and blues: the walls a shade apart, the floor panels two close tones, the grid a little darker. */
export const CONTAINER_LIGHT: ContainerTones = { wall: '#e3e9f1', end: '#d5dee9', floor: '#d6dee9', floor2: '#cad4e1', grid: '#aebccd' };
export const CONTAINER_DARK: ContainerTones = { wall: '#30353b', end: '#2a2e34', floor: '#3b4047', floor2: '#353a40', grid: '#4d535b' };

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
  // (panels half a metre across; ribs as a container's, 278 mm apart)
  g.add(gridFloor(L, W, 0, deck, 0.5, tones));
  wallsRound(g, 0, L, -W / 2, W / 2, deck, H, tones, 0.278);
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
 * The open crate of the crate view, as the container is drawn: its floor (panels of 100 mm) and its four ribbed walls,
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
  // (panels 100 mm across; finer ribs, 60 mm apart)
  g.add(gridFloor(il, iw, -il / 2, floorY, 0.1, tones));
  wallsRound(g, -il / 2, il / 2, -iw / 2, iw / 2, floorY, h / 2 - floorY, tones, 0.06);
  return g;
}
