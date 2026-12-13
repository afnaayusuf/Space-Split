import * as THREE from 'three';
import type { Crate, Pile, Settings } from '../model/types';
import { M, type Palette } from './models';
import { topLayer } from '../pack/nest';

/**
 * What is inside the crates, drawn with instancing: every gasket of one size
 * is one copy of a single ring shape, every cardboard layer one copy of a
 * single box, so twenty thousand gaskets are a few dozen draw calls.
 *
 * Detail: `layers` draws each gasket on its own cardboard; past a few
 * thousand gaskets (and for the X-ray of a whole load) `stacks` draws each
 * stack as one ring through its cardboard, which looks the same at a glance.
 */

/** Gaskets in one crate drawn one by one, at most. */
const MAX_RINGS = 2500;
const TMP = new THREE.Matrix4();
/** The tilt test's colours (linear RGB, as instance colours are kept): a stack under strain, and the part that goes. */
const STRAIN = new THREE.Color('#f2a600').toArray() as [number, number, number];
const GOES = new THREE.Color('#e5484d').toArray() as [number, number, number];
const GREY = new THREE.Color('#c9ced6').toArray() as [number, number, number];

/** Ring and board shapes, shared by everything on the stage: built once, kept until the stage goes. */
export class ShapeCache {
  private rings = new Map<string, THREE.BufferGeometry>();
  readonly box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0); // stands on y = 0
  readonly sheet = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 1, 0); // a top face, 1 m up

  /**
   * A ring of the given diameters (mm, rounded to 2 mm), 1 m deep, standing
   * on y = 0. Fewer sides for small rings, and fewer again for the X-ray of a
   * whole load, where each ring is a few pixels across.
   */
  ring(od: number, bore: number, coarse = false): { geometry: THREE.BufferGeometry; scale: number } {
    if (coarse) {
      // one ring 1 m across per bore-to-OD ratio (in 2 % steps), scaled to size: a whole load's X-ray is a few dozen shapes
      const ratio = bore > 2 ? Math.min(0.98, Math.round((bore / od) * 50) / 50) : 0;
      return { geometry: this.make(`u${ratio}`, 0.5, ratio * 0.5, 12), scale: M(od) };
    }
    const o = Math.max(2, Math.round(od / 2) * 2);
    const b = bore > 2 ? Math.min(o - 2, Math.round(bore / 2) * 2) : 0;
    return { geometry: this.make(`${o}/${b}`, M(o / 2), M(b / 2), Math.max(24, Math.min(96, Math.round(o / 16)))), scale: 1 };
  }

  private gaskets = new Map<string, THREE.BufferGeometry>();
  /**
   * One gasket as it is: a ring of the given diameters and height (mm), round to the eye (many sides), its edges
   * softly rounded, standing on y = 0. Drawn at its size: not scaled.
   */
  gasket(od: number, bore: number, h: number): THREE.BufferGeometry {
    const o = Math.max(2, Math.round(od));
    const b = bore > 2 ? Math.min(o - 2, Math.round(bore)) : 0;
    const t = Math.max(0.2, Math.round(h * 10) / 10);
    const key = `${o}/${b}/${t}`;
    let g = this.gaskets.get(key);
    if (!g) {
      const ro = M(o / 2);
      const ri = M(b / 2);
      const H = M(t);
      // the cross-section: a rectangle from the bore to the OD, its corners rounded by a little under half its height
      const r = Math.min(H * 0.42, (ro - ri) * 0.25, M(3));
      const pts: THREE.Vector2[] = [];
      const arc = (cx: number, cy: number, a0: number) => {
        for (let k = 0; k <= 3; k++) {
          const a = a0 + (k / 3) * (Math.PI / 2);
          pts.push(new THREE.Vector2(cx + r * Math.cos(a), cy + r * Math.sin(a)));
        }
      };
      // (counter-clockwise round the section, so the faces point out: bottom, outside, top, inside)
      arc(ro - r, r, -Math.PI / 2);
      arc(ro - r, H - r, 0);
      arc(ri + r, H - r, Math.PI / 2);
      arc(ri + r, r, Math.PI);
      pts.push(pts[0].clone());
      g = new THREE.LatheGeometry(pts, Math.max(40, Math.min(128, Math.round(o / 14))));
      g.deleteAttribute('uv');
      this.gaskets.set(key, g);
    }
    return g;
  }

  private sheets = new Map<string, THREE.BufferGeometry>();
  /**
   * A cardboard sheet: a square as wide as the column (mm), `thk` thick, with a hole for each bore that has nothing on
   * that plane in it (x, y from the square's middle; r, mm). Full corners: the square is the biggest gasket's.
   */
  cardSheet(side: number, thk: number, holes: { x: number; y: number; r: number }[]): THREE.BufferGeometry {
    const a = Math.max(1, Math.round(side / 2));
    const hs = holes.map((h) => ({ x: Math.round(h.x), y: Math.round(h.y), r: Math.max(1, Math.round(h.r)) })).filter((h) => h.r > 1);
    const key = `${a}/${thk}/${hs.map((h) => `${h.x},${h.y},${h.r}`).join(';')}`;
    let g = this.sheets.get(key);
    if (!g) {
      const A = M(a);
      const shape = new THREE.Shape();
      shape.moveTo(-A, -A);
      shape.lineTo(A, -A);
      shape.lineTo(A, A);
      shape.lineTo(-A, A);
      shape.closePath();
      for (const h of hs) {
        const hole = new THREE.Path();
        hole.absarc(M(h.x), M(h.y), M(h.r), 0, Math.PI * 2, true);
        shape.holes.push(hole);
      }
      g = new THREE.ExtrudeGeometry(shape, { depth: M(thk), bevelEnabled: false, curveSegments: Math.max(24, Math.min(96, Math.round(a / 8))) }).rotateX(-Math.PI / 2);
      g.deleteAttribute('uv');
      this.sheets.set(key, g);
    }
    return g;
  }

  private make(key: string, ro: number, ri: number, segs: number): THREE.BufferGeometry {
    let g = this.rings.get(key);
    if (!g) {
      const shape = new THREE.Shape();
      shape.absarc(0, 0, ro, 0, Math.PI * 2, false);
      if (ri > 0) {
        const hole = new THREE.Path();
        hole.absarc(0, 0, ri, 0, Math.PI * 2, true);
        shape.holes.push(hole);
      }
      g = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: segs }).rotateX(-Math.PI / 2);
      g.deleteAttribute('uv');
      this.rings.set(key, g);
    }
    return g;
  }

  dispose() {
    for (const g of this.rings.values()) g.dispose();
    this.rings.clear();
    for (const g of this.gaskets.values()) g.dispose();
    this.gaskets.clear();
    for (const g of this.sheets.values()) g.dispose();
    this.sheets.clear();
    this.box.dispose();
    this.sheet.dispose();
  }
}

export interface SquareProxy extends THREE.Object3D {
  userData: { index: number; home: THREE.Vector3; side: number; h: number; pieces: number; tier: number; at?: THREE.Vector3; tag?: THREE.Sprite };
}

/** Collects instances by shape: per instance its matrix, its owner and its colour. */
class Batches {
  private map = new Map<THREE.BufferGeometry, { base: number[]; owner: number[]; part: number[]; k: number[]; color: number[] }>();
  private col = new THREE.Color();
  /** `part`: -1 for cardboard, k for the square's k-th stack of gaskets; `k`: the gasket in that stack (-1: the whole stack). */
  add(geometry: THREE.BufferGeometry, owner: number, m: ArrayLike<number>, hex: string, part = -1, k = -1) {
    let b = this.map.get(geometry);
    if (!b) this.map.set(geometry, (b = { base: [], owner: [], part: [], k: [], color: [] }));
    for (let i = 0; i < 16; i++) b.base.push(m[i]);
    b.owner.push(owner);
    b.part.push(part);
    b.k.push(k);
    this.col.set(hex);
    b.color.push(this.col.r, this.col.g, this.col.b);
  }
  /** One instanced mesh per shape, sharing one material. */
  build(): Batch[] {
    // (soft, a little glossy: the rounded edges catch the light)
    const material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55, metalness: 0 });
    return [...this.map].map(([geometry, b]) => {
      const mesh = new THREE.InstancedMesh(geometry, material, b.owner.length);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(b.color), 3);
      mesh.frustumCulled = false; // instances spread past the shape's own bounds
      mesh.userData.shared = true; // the geometry belongs to the cache
      return { mesh, base: new Float32Array(b.base), owner: new Uint32Array(b.owner), part: new Int32Array(b.part), k: new Int32Array(b.k), color: new Float32Array(b.color) };
    });
  }
}

/** One instanced shape: per instance its matrix in its square, its square, its stack and gasket there, its own colour. */
interface Batch {
  mesh: THREE.InstancedMesh;
  base: Float32Array;
  owner: Uint32Array;
  part: Int32Array;
  k: Int32Array;
  color: Float32Array;
}

/**
 * How the tilt test shows one instance: `strain` 0 (held) to 1 and over (it goes), and where it is moved to as it
 * goes (a matrix in the crate's frame), or null. Asked of every gasket (`part` its stack in the square, `k` the gasket,
 * -1 for a whole stack drawn as one) and every sheet (`part` -1, `y` its height in the square, m).
 */
export type TiltPose = (square: number, part: number, k: number, y: number) => { strain: number; move: THREE.Matrix4 | null } | null;

// column-major matrix: scale (sx, sy, sz), then move to (x, y, z)
const mat = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, x, y, z, 1];

/**
 * Walks one crate: a proxy per square (where it stands, centred in the crate),
 * and for each square its cardboard and its gaskets, relative to the square.
 */
function walk(
  c: Crate,
  s: Settings,
  colorOf: (line: string) => string,
  p: Palette,
  shapes: ShapeCache,
  detail: 'layers' | 'stacks',
  lite: boolean,
  add: (geometry: THREE.BufferGeometry, square: SquareProxy, m: number[], hex: string, part?: number, k?: number) => void,
): SquareProxy[] {
  const { L, W, H } = c.outer;
  const board = lite ? shapes.sheet : shapes.box;
  return c.groups.map((pg, index) => {
    const g = pg.group;
    const sq = new THREE.Object3D() as SquareProxy;
    const bd = c.board ?? s.board;
    sq.position.set(M(-L / 2 + bd + pg.x + g.side / 2), M(-H / 2 + (c.skid ?? s.skid) + pg.z), M(W / 2 - bd - pg.y - g.side / 2));
    const scx = pg.x + g.side / 2;
    const scy = pg.y + g.side / 2;
    const tier = c.groups.filter((q) => q.z < pg.z - 1e-6 && Math.abs(q.x + q.group.side / 2 - scx) < 1 && Math.abs(q.y + q.group.side / 2 - scy) < 1).length;
    sq.userData = { index, home: sq.position.clone(), side: g.side, h: g.h, pieces: g.piles.reduce((a, q) => a + q.n, 0), tier };

    if (g.tubes && g.card) {
      // the column's cardboard planes: a sheet as wide as the square under each `every` gaskets of every stack, the
      // stacks' gaskets on them in order; holes where a bore has nothing on that plane
      const card = g.card;
      const every = card.every;
      // (where each plane starts, counted in gaskets; older plans: every `every`)
      const from = card.from ?? card.at.map((_, k) => k * every);
      const part = new Map(g.piles.map((q, i) => [q, i]));
      const tubes = new Map<string, Pile[]>();
      for (const q of g.piles) {
        const key = `${q.depth}/${q.x.toFixed(2)}/${q.y.toFixed(2)}`;
        tubes.set(key, [...(tubes.get(key) ?? []), q]);
      }
      const list = [...tubes.values()].map((ps) => ps.sort((a, b) => (a.k0 ?? 0) - (b.k0 ?? 0)));
      const countOf = (ps: Pile[]) => ps.reduce((a, q) => a + q.n, 0);
      for (const ps of list) {
        // the gaskets: each on its plane's sheet, after its stack's gaskets already on that plane
        let j = 0;
        let on = 0;
        let plane = 0;
        for (const q of ps) {
          const body = q.body ?? q.thk;
          const hex = colorOf(q.line);
          if (detail === 'layers' && !lite) {
            const geo = shapes.gasket(q.od, q.bore, body);
            for (let k = 0; k < q.n; k++, j++) {
              while (plane + 1 < from.length && from[plane + 1] <= j) plane++;
              if (from[plane] === j) on = 0;
              const y = card.at[plane] + card.thk + on;
              on += body;
              add(geo, sq, mat(1, 1, 1, M(q.x), M(y), M(-q.y)), hex, part.get(q)!, k);
            }
          } else {
            // (many gaskets, or the X-ray of a load: the stack as one ring through its sheets)
            const { geometry: geo, scale: k1 } = shapes.ring(q.od, q.bore, lite);
            add(geo, sq, mat(k1, M(Math.max(q.h, q.thk)), k1, M(q.x), M(q.base ?? 0), M(-q.y)), hex, part.get(q)!);
            j += q.n;
          }
        }
      }
      // the sheets
      const holder = (ps: Pile[]) => list.find((o) => o[0].depth === ps[0].depth - 1 && Math.hypot(o[0].x - ps[0].x, o[0].y - ps[0].y) + ps[0].od / 2 <= o[0].bore / 2 + 0.5);
      const kidsOf = new Map<Pile[], Pile[][]>();
      for (const ps of list) {
        if (ps[0].depth === 0) continue;
        const h = holder(ps);
        if (h) kidsOf.set(h, [...(kidsOf.get(h) ?? []), ps]);
      }
      const counts = new Map(list.map((ps) => [ps, countOf(ps)]));
      const bodyAt = (ps: Pile[], j: number) => {
        // (the bore of the stack's gasket at index j)
        let k = 0;
        for (const q of ps) {
          if (j < k + q.n) return q;
          k += q.n;
        }
        return ps[ps.length - 1];
      };
      card.at.forEach((z, plane) => {
        const lo = from[plane];
        const hi = plane + 1 < from.length ? from[plane + 1] : Infinity;
        const holes: { x: number; y: number; r: number }[] = [];
        for (const ps of list) {
          if (counts.get(ps)! <= lo) continue;
          const kidsHere = (kidsOf.get(ps) ?? []).some((k) => counts.get(k)! > lo);
          if (kidsHere) continue;
          // (the narrowest bore of its gaskets on this plane)
          let r = Infinity;
          for (let j = lo; j < Math.min(counts.get(ps)!, hi); j++) r = Math.min(r, bodyAt(ps, j).bore / 2);
          if (r > 1 && r < Infinity) holes.push({ x: ps[0].x, y: ps[0].y, r });
        }
        // (the X-ray of a whole load: plain sheets, one shape for all)
        if (lite) add(shapes.box, sq, mat(M(g.side), M(card.thk), M(g.side), 0, M(z), 0), p.board);
        else add(shapes.cardSheet(g.side, card.thk, holes), sq, mat(1, 1, 1, 0, M(z), 0), p.board);
      });
      return sq;
    }
    // the cardboard: a board under every layer, or for the X-ray just its top face
    const side = M(g.side);
    const tops: number[] = [];
    let y = 0;
    const own = g.piles[0]?.n ?? 0;
    for (let k = 0; k < g.layers.length; k++) {
      if (k < own) {
        if (lite) add(board, sq, mat(side, M(y + s.sheet), side, 0, 0, 0), p.board);
        else add(board, sq, mat(side, M(s.sheet), side, 0, M(y), 0), p.board);
      } else {
        // above the square's own stack only the stacks nested in it go on: a board as wide as each of them, not the
        // square's (the outermost ones still standing; what is nested in them shares their board)
        const up = g.piles.filter((q) => (q.from ?? 0) <= k && topLayer(q) > k);
        for (const q of up) {
          if (up.some((o) => o !== q && Math.hypot(q.x - o.x, q.y - o.y) + q.od / 2 <= o.bore / 2 + 0.5)) continue;
          const w = M(q.od);
          if (lite) add(board, sq, mat(w, M(s.sheet), w, M(q.x), M(y), M(-q.y)), p.board);
          else add(board, sq, mat(w, M(s.sheet), w, M(q.x), M(y), M(-q.y)), p.board);
        }
      }
      tops.push(y + s.sheet);
      y += g.layers[k];
    }
    // the gaskets
    g.piles.forEach((q, part) => {
      const { geometry: geo, scale: k1 } = shapes.ring(q.od, q.bore, lite);
      const hex = colorOf(q.line);
      const f = q.from ?? 0; // (a line on another of its size: from the layer it starts on)
      if (detail === 'layers') for (let k = 0; k < q.n; k++) add(geo, sq, mat(k1, M(q.thk), k1, M(q.x), M(tops[f + k]), M(-q.y)), hex, part);
      else add(geo, sq, mat(k1, M(tops[f + q.n - 1] + q.thk - tops[f]), k1, M(q.x), M(tops[f]), M(-q.y)), hex, part);
    });
    return sq;
  });
}

/** One crate's contents, in the crate's own frame (centred, length along x, width along −z). Squares can be moved, then `sync()`. */
export class Contents extends THREE.Group {
  /** One per square, in packing order. */
  readonly squares: SquareProxy[];
  readonly detail: 'layers' | 'stacks';
  readonly crate: Crate;
  private meshes: Batch[];
  /** The tilt test's view of each instance (null: as packed). */
  private pose: TiltPose | null = null;
  /** Squares opened up: their cardboard hidden and each of their stacks lifted by `lifts[k]` (m); the rest as packed. */
  private focus: Map<number, number[]> | null = null;

  constructor(c: Crate, s: Settings, colorOf: (line: string) => string, p: Palette, shapes: ShapeCache) {
    super();
    this.crate = c;
    const rings = c.groups.reduce((a, pg) => a + pg.group.piles.reduce((b, q) => b + q.n, 0), 0);
    this.detail = rings > MAX_RINGS ? 'stacks' : 'layers';
    const batches = new Batches();
    this.squares = walk(c, s, colorOf, p, shapes, this.detail, false, (geo, sq, m, hex, part, k) => batches.add(geo, sq.userData.index, m, hex, part, k));
    this.meshes = batches.build();
    for (const m of this.meshes) this.add(m.mesh);
    // the plywood decks between layers: across the crate's inside, on its battens
    for (const d of c.decks ?? []) {
      const bd = c.board ?? s.board;
      const deck = new THREE.Mesh(shapes.box, new THREE.MeshStandardMaterial({ color: p.plywood, roughness: 0.85 }));
      deck.scale.set(M(c.inner.L), M(d.thk), M(c.inner.W));
      deck.position.set(M(-c.outer.L / 2 + bd + c.inner.L / 2), M(-c.outer.H / 2 + (c.skid ?? s.skid) + d.z), M(c.outer.W / 2 - bd - c.inner.W / 2));
      deck.userData.deck = true;
      this.add(deck);
    }
    this.sync();
  }

  /** Opens up some squares: for each, the lift of each of its stacks (m); the other squares stay as packed. Null closes them. */
  setFocus(open: Map<number, number[]> | null) {
    this.focus = open && open.size ? open : null;
    this.sync();
  }

  /** Shows the tilt test: each gasket tinted by its strain, the parts that go moved as they go (null: as packed). */
  setTilt(pose: TiltPose | null) {
    this.pose = pose;
    this.sync();
  }

  /** The square an instance belongs to, from a ray hit on one of the meshes. */
  squareOf(mesh: THREE.Object3D, instance: number): number | null {
    const m = this.meshes.find((x) => x.mesh === mesh);
    return m ? m.owner[instance] : null;
  }

  get meshList(): THREE.InstancedMesh[] {
    return this.meshes.map((m) => m.mesh);
  }

  /** Moves every instance with its square. Squares only move, so this adds each square's position to its instances. */
  sync() {
    const f = this.focus;
    const pose = this.pose;
    for (const { mesh, base, owner, part, k, color } of this.meshes) {
      const out = mesh.instanceMatrix.array as Float32Array;
      out.set(base);
      const tint = mesh.instanceColor!.array as Float32Array;
      tint.set(color);
      for (let i = 0; i < owner.length; i++) {
        const o = i * 16;
        const lifts = f?.get(owner[i]);
        // an opened square's cardboard: collapsed to nothing, so its nested rings show
        if (lifts && part[i] < 0) {
          out.fill(0, o, o + 16);
          continue;
        }
        const y = base[o + 13];
        const sq = this.squares[owner[i]].position;
        out[o + 12] += sq.x;
        out[o + 13] += sq.y + (lifts ? lifts[part[i]] ?? 0 : 0);
        out[o + 14] += sq.z;
        if (pose) {
          // (under the tilt test the gaskets go grey, so strain reads whatever their lines' colours)
          if (part[i] >= 0) for (let j = 0; j < 3; j++) tint[i * 3 + j] += (GREY[j] - tint[i * 3 + j]) * 0.8;
          const at = pose(owner[i], part[i], k[i], y);
          if (at?.move) {
            TMP.fromArray(out, o).premultiply(at.move);
            TMP.toArray(out, o);
          }
          // (a sheet only as it goes with its part: red too, so the part reads as one)
          if (at && at.strain > 0 && (part[i] >= 0 || at.strain >= 1)) {
            // held: its own colour; under strain, warming to amber; going, red
            const goes = at.strain >= 1;
            const w = goes ? 0.9 : 0.2 + 0.7 * at.strain * at.strain;
            const to = goes ? GOES : STRAIN;
            for (let j = 0; j < 3; j++) tint[i * 3 + j] += (to[j] - tint[i * 3 + j]) * w;
          }
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  dispose() {
    for (const { mesh } of this.meshes) mesh.dispose();
    (this.meshes[0]?.mesh.material as THREE.Material | undefined)?.dispose();
  }
}

/**
 * The X-ray of a whole load: every crate's stacks in one set of instanced
 * meshes, in the vehicle's frame, so a full trailer is a few dozen draw
 * calls. Instances are ordered by loading step, so showing the load up to a
 * step is just drawing the first so many; a crate can be hidden (its stacks
 * lifted out) by collapsing its instances.
 */
export class LoadXray extends THREE.Group {
  private meshes: { mesh: THREE.InstancedMesh; base: Float32Array; owner: Uint32Array; upTo: number[] }[];
  private steps: number[];
  private hidden = new Set<number>();

  /** `crates` in loading order, each with where it stands and whether it is turned. */
  constructor(crates: { crate: Crate; at: THREE.Vector3; turned: boolean; step: number }[], s: Settings, colorOf: (line: string) => string, p: Palette, shapes: ShapeCache) {
    super();
    const order = [...crates].sort((a, b) => a.step - b.step);
    this.steps = order.map((o) => o.step);
    const batches = new Batches();
    const world = new THREE.Matrix4();
    const local = new THREE.Matrix4();
    order.forEach((o, n) => {
      const crateM = new THREE.Matrix4().makeRotationY(o.turned ? Math.PI / 2 : 0).setPosition(o.at);
      walk(o.crate, s, colorOf, p, shapes, 'stacks', true, (geo, sq, m, hex) => {
        local.fromArray(m);
        local.elements[12] += sq.position.x;
        local.elements[13] += sq.position.y;
        local.elements[14] += sq.position.z;
        world.multiplyMatrices(crateM, local);
        batches.add(geo, n, world.elements, hex);
      });
    });
    this.meshes = batches.build().map((m) => {
      // how many instances belong to crates loaded up to each step (owners are already in loading order)
      const upTo = order.map((_, n) => {
        let k = 0;
        while (k < m.owner.length && m.owner[k] <= n) k++;
        return k;
      });
      (m.mesh.instanceMatrix.array as Float32Array).set(m.base);
      this.add(m.mesh);
      return { ...m, upTo };
    });
  }

  /** Draws the crates loaded up to step n. */
  setStep(n: number) {
    const last = this.steps.filter((x) => x <= n).length - 1;
    for (const m of this.meshes) m.mesh.count = last < 0 ? 0 : m.upTo[last];
  }

  /** Hides one crate's stacks (they are lifted out), or brings them back. */
  setHidden(index: number, hide: boolean) {
    if (hide === this.hidden.has(index)) return;
    if (hide) this.hidden.add(index);
    else this.hidden.delete(index);
    for (const { mesh, base, owner } of this.meshes) {
      const out = mesh.instanceMatrix.array as Float32Array;
      let touched = false;
      for (let i = 0; i < owner.length; i++) {
        if (owner[i] !== index) continue;
        touched = true;
        if (hide) out.fill(0, i * 16, i * 16 + 16);
        else out.set(base.subarray(i * 16, i * 16 + 16), i * 16);
      }
      if (touched) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    for (const { mesh } of this.meshes) mesh.dispose();
    (this.meshes[0]?.mesh.material as THREE.Material | undefined)?.dispose();
  }
}
