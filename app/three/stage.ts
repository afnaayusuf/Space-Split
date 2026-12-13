import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Crate, Load, Settings } from '../model/types';
import { Contents, LoadXray, ShapeCache, type TiltPose } from './contents';
import type { TiltResult, TStack } from '../pack/tilt';
import { columnOf, columnsOf } from '../pack/column';
import { dressTruck } from './custom';
import { buildVehicle, contactShadow, CRATE_COLORS, DARK, LIGHT, M, placeAt, squareTag, type Palette } from './models';
import { buildContainer, buildCratePlanes, buildLabelledCrate, CONTAINER_DARK, CONTAINER_LIGHT, type LabelledCrate } from './realism';

export type ViewName = '3d' | 'side' | 'top' | 'rear';

interface Shown {
  id: string;
  step: number;
  mesh: LabelledCrate;
  home: THREE.Vector3;
  full: Contents | null; // every square on its own, shown in place through the see-through crate when it is picked
  out: boolean;
  turned: boolean;
  crate: Crate;
}

interface Tween {
  obj: THREE.Object3D;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t0: number;
  ms: number;
  done?: () => void;
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
/** Order tags are drawn on crates with up to this many squares; more would hide one another. */
const TAGGED = 40;
/** Pixels drawn per CSS pixel, at most: sharp on a laptop, a quarter of the work of 3× on a phone. */
const MAX_DPR = 1.5;

/**
 * One WebGL context for the whole page. Only one 3D view is on screen at a
 * time, so each view borrows it rather than opening (and later throwing away)
 * a context of its own, which is slow and holds GPU memory.
 */
let shared: THREE.WebGLRenderer | null = null;
let borrowed = false;
function takeRenderer(): { renderer: THREE.WebGLRenderer; own: boolean } {
  if (shared && !borrowed) {
    borrowed = true;
    return { renderer: shared, own: false };
  }
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_DPR));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.localClippingEnabled = true; // an uploaded truck model is clipped to its tractor
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if (!shared) {
    shared = renderer;
    borrowed = true;
    return { renderer, own: false };
  }
  return { renderer, own: true };
}

/**
 * The 3D view. One per canvas: either a vehicle with its load (`showLoad`) or
 * one open crate with its stacks (`showCrate`). Lit softly from the sky with
 * one sun that casts shadows on the ground and the floor, no highlights.
 *
 * It draws only when something changes — the camera moves, a crate is picked,
 * an animation runs — and is idle otherwise.
 */
export class Stage {
  private renderer: THREE.WebGLRenderer;
  private ownRenderer: boolean;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 1200);
  private controls: OrbitControls;
  private root = new THREE.Group();
  private shapes = new ShapeCache();
  private shown: Shown[] = [];
  private shadow: THREE.Mesh | null = null;
  /** The sun: its shadow is fitted to what is shown. */
  private key = new THREE.DirectionalLight('#ffffff', 0.9);
  /** The ground under it all, which shows only the shadows that fall on it. */
  private floorShade: THREE.Mesh | null = null;
  /** Counts the loads shown, so a late repaint (the font arriving) touches only the one still on screen. */
  private shownGen = 0;
  private frame = 0;
  private fly: { from: THREE.Vector3; to: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; fov0: number; fov1: number; t0: number; ms: number } | null = null;
  private drop: { obj: THREE.Object3D; home: THREE.Vector3; t0: number } | null = null;
  private tweens: Tween[] = [];
  /** Instanced contents that move while tweens run, and need their instances moved with them. */
  private live = new Set<Contents>();
  /** The whole load's X-ray, one set of instanced meshes; built when first asked for. */
  private xrayMesh: LoadXray | null = null;
  private holder: THREE.Group | null = null;
  private deckL = 0;
  private size = new THREE.Vector3(14, 4, 3);
  private centre = new THREE.Vector3(0, 2, 0);
  private view: ViewName = '3d';
  private palette: Palette = LIGHT;
  private dark = false;
  private xray = false;
  private selected: string | null = null;
  private step = Infinity;
  /** The open crate's contents and its squares' tags, and how far apart they are pulled. */
  private open: Contents | null = null;
  private openGroup: THREE.Group | null = null;
  /** The open crate's settings, and the tilt test's arrow on the ground. */
  private openSettings: Settings | null = null;
  private tiltArrow: THREE.ArrowHelper | null = null;
  /** The way the open crate is tilted (radians), or null: upright. */
  private tiltDir: number | null = null;
  private tags: THREE.Sprite[] = [];
  private tierOf: number[] = [];
  /** The square shown on its own in the crate view, and the labels of its sizes. */
  private focused: number | null = null;
  private focusTags: THREE.Sprite[] = [];
  /** A card kept beside the stack shown on its own, and the point it stands by (in the open crate's frame). */
  private callout: HTMLElement | null = null;
  private calloutAt: THREE.Vector3 | null = null;
  private explode = 0;
  private ro: ResizeObserver;
  private down = { x: 0, y: 0 };
  private disposed = false;
  private settings: Settings | null = null;
  private colorOf: (line: string) => string = () => '#9aa';
  private onDown = (e: PointerEvent) => (this.down = { x: e.clientX, y: e.clientY });
  private onUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 5) return;
    this.onPick(this.pick(e.clientX, e.clientY));
  };

  constructor(
    private host: HTMLElement,
    private onPick: (crate: string | null) => void = () => undefined,
  ) {
    ({ renderer: this.renderer, own: this.ownRenderer } = takeRenderer());
    const el = this.renderer.domElement;
    host.appendChild(el);
    el.className = 'stage-canvas';
    // for measuring: triangles and draw calls of the last frame
    (el as HTMLCanvasElement & { stats?: () => object }).stats = () => ({
      tris: this.renderer.info.render.triangles,
      calls: this.renderer.info.render.calls,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      frames: this.frames,
    });
    // for measuring: milliseconds per frame, drawing n frames back to back while the camera turns
    (el as HTMLCanvasElement & { bench?: (n: number) => number }).bench = (n: number) => {
      const gl = this.renderer.getContext();
      const px = new Uint8Array(4);
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        this.camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.02);
        this.camera.lookAt(this.controls.target);
        this.renderer.render(this.scene, this.camera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // wait for the GPU
      }
      return (performance.now() - t0) / n;
    };

    // soft light: sky and ground, ambient, and a sun strong enough that faces, corrugations and shadows read
    // (matte surfaces return light ÷ π, so a white top needs the intensities to add up to about π)
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#b9c2cc', 1.45));
    this.scene.add(new THREE.AmbientLight('#ffffff', 0.85));
    const key = this.key;
    key.intensity = 1.45;
    key.position.set(-4, 10, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 3;
    const fill = new THREE.DirectionalLight('#ffffff', 0.35);
    fill.position.set(6, 4, -5);
    this.scene.add(key, key.target, fill, this.root);
    // keep the canvas labels in the app's own type once it has loaded
    void document.fonts?.load('700 40px "Google Sans"');
    void document.fonts?.load('500 24px "Google Sans"');

    this.controls = new OrbitControls(this.camera, el);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 1;
    this.controls.maxDistance = 400;
    this.controls.addEventListener('start', () => (this.fly = null));
    this.controls.addEventListener('change', () => this.invalidate());

    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
  }

  private frames = 0;

  /** Asks for one frame; frames keep coming only while something moves. */
  invalidate() {
    if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(this.tick);
  }

  setTheme(dark: boolean) {
    this.dark = dark;
    this.palette = dark ? DARK : LIGHT;
    if (this.shadow) (this.shadow.material as THREE.MeshBasicMaterial).opacity = dark ? 0.3 : 0.14;
    if (this.floorShade) (this.floorShade.material as THREE.ShadowMaterial).opacity = dark ? 0.3 : 0.13;
    this.invalidate();
  }

  // ---------------------------------------------------------------- content

  private clear() {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (o instanceof Contents || o instanceof LoadXray) o.dispose();
      if (m.geometry && !m.userData.shared) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else if (mat) {
        const map = (mat as THREE.MeshBasicMaterial).map;
        if (map && !map.userData.shared) map.dispose();
        mat.dispose();
      }
    });
    this.root.clear();
    this.shown = [];
    this.open = null;
    this.openGroup = null;
    this.tiltArrow = null;
    this.tags = [];
    this.focused = null;
    this.focusTags = [];
    this.live.clear();
    this.xrayMesh = null;
    this.holder = null;
    this.shadow = null;
    this.floorShade = null;
    this.shownGen++;
    this.drop = null;
    this.tweens = [];
  }

  private ground(L: number, W: number, x: number) {
    this.shadow = contactShadow(L, W, this.dark ? 0.3 : 0.14);
    this.shadow.position.set(x, 0.004, 0);
    this.root.add(this.shadow);
    // a ground that takes the sun's shadows and is otherwise unseen
    const shade = new THREE.Mesh(new THREE.PlaneGeometry(L * 2.4, W * 4).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: this.dark ? 0.3 : 0.13, depthWrite: false }));
    shade.position.set(x, 0.002, 0);
    shade.receiveShadow = true;
    this.floorShade = shade;
    this.root.add(shade);
    // the sun's shadow camera round it all: the light comes down from up and to the front-left, as before
    const r = Math.hypot(L, W) / 2 + 1;
    const cam = this.key.shadow.camera;
    cam.left = cam.bottom = -r;
    cam.right = cam.top = r;
    cam.near = 0.5;
    cam.far = 60;
    cam.updateProjectionMatrix();
    this.key.target.position.set(x, 0, 0);
    this.key.position.set(x - 7, 30, 10);
    this.key.target.updateMatrixWorld();
  }

  /** A vehicle and its load. Crates are coloured by layout; `step` hides those not yet loaded. An uploaded `truck` replaces the built-in tractor. */
  showLoad(load: Load | null, vehicle: Load['vehicle'], crates: Map<string, Crate>, s: Settings, colorOf: (line: string) => string, truck: THREE.Object3D | null = null) {
    this.clear();
    const tractor = truck && vehicle.kind !== 'rigid' ? dressTruck(truck, this.palette, s.truckTurn, M(vehicle.front.x)) : null;
    // a container stands on the ground on its own, as it is loaded at the works; anything with a tractor is the truck
    const box = vehicle.kind === 'container' && !tractor;
    const { group, deck } = box ? buildContainer(vehicle, this.dark ? CONTAINER_DARK : CONTAINER_LIGHT) : buildVehicle(vehicle, this.palette, tractor);
    const L = M(vehicle.L);
    const holder = new THREE.Group();
    holder.position.x = -L / 2;
    holder.add(group);
    this.root.add(holder);
    this.holder = holder;

    const colors = new Map<string, string>();
    for (const c of crates.values()) if (!colors.has(c.name)) colors.set(c.name, CRATE_COLORS[colors.size % CRATE_COLORS.length]);

    for (const p of load?.placed ?? []) {
      const c = crates.get(p.crate);
      if (!c) continue;
      const inch = (mm: number) => Math.round((mm / 25.4) * 2) / 2;
      const size = `${inch(c.outer.L)} × ${inch(c.outer.W)} × ${inch(c.outer.H)} in`;
      const mesh = buildLabelledCrate(p.L, p.W, p.H, { no: c.no, size, color: colors.get(c.name)! });
      const home = placeAt(p, vehicle, deck);
      mesh.group.position.copy(home);
      mesh.body.userData.crate = c.id;
      holder.add(mesh.group);
      this.shown.push({ id: c.id, step: p.step, mesh, home, full: null, out: false, turned: p.turned, crate: c });
    }
    // the crates' print is set in the app's font: if it is still loading, paint them again when it comes
    const face = '700 20px "Google Sans"';
    if (document.fonts && !document.fonts.check(face)) {
      const gen = this.shownGen;
      void document.fonts.load(face).then(() => {
        if (gen !== this.shownGen || this.disposed) return;
        for (const it of this.shown) it.mesh.repaint();
        this.invalidate();
      });
    }
    const front = box ? 0.6 : vehicle.kind === 'rigid' ? 3.5 : 6.5;
    this.ground(L + front + 3, M(vehicle.W) + 3, -front / 2 + 0.6);

    this.deckL = L;
    this.size.set(L + front + 1.5, M(vehicle.H) + deck + 1, Math.max(M(vehicle.W), 2.6));
    this.centre.set(-front / 2 + 0.5, (deck + M(vehicle.H)) / 2, 0);
    this.settings = s;
    this.colorOf = colorOf;
    this.applyXray();
    this.applySelection();
    this.setStep(this.step === Infinity ? Infinity : this.step, false);
    this.invalidate();
  }

  /** One crate, open, every cardboard layer with its gaskets, coloured by line; the squares can be pulled apart. */
  showCrate(c: Crate, s: Settings, colorOf: (line: string) => string) {
    this.clear();
    const g = new THREE.Group();
    const H = M(c.outer.H);
    g.position.y = H / 2;
    g.add(buildCratePlanes(c.outer.L, c.outer.W, c.outer.H, c.board ?? s.board, c.skid ?? s.skid, this.dark ? CONTAINER_DARK : CONTAINER_LIGHT));
    const contents = new Contents(c, s, colorOf, this.palette, this.shapes);
    g.add(contents);
    this.open = contents;
    this.live.add(contents);
    this.openGroup = g;
    this.openSettings = s;
    this.focusTags = [];
    // one order tag to a stack (a column of squares), on its top square, with the stack's pieces; and only where
    // they can be read: a crate of hundreds of small stacks would be a wall of them
    const stacks = columnsOf(c);
    this.tags = [];
    this.tierOf = [];
    stacks.forEach((col, n) => {
      const top = col[col.length - 1];
      for (const j of col) this.tierOf[j] = contents.squares[col[0]].userData.tier;
      if (stacks.length > TAGGED) return;
      const tag = squareTag(n + 1, col.reduce((a, j) => a + contents.squares[j].userData.pieces, 0), this.palette.accent);
      this.tags[top] = tag;
      g.add(tag);
    });
    this.root.add(g);
    this.ground(M(c.outer.L) * 2.2, M(c.outer.W) * 2.2, 0);
    this.frameCrate(c);
    this.layoutSquares();
    this.invalidate();
  }

  private frameCrate(c: Crate) {
    const H = M(c.outer.H);
    const tiers = Math.max(0, ...(this.open?.squares ?? []).map((s) => s.userData.tier));
    const lift = this.explode * (0.3 + 0.5 * tiers + 0.6);
    const spread = 1 + this.explode * 0.45;
    this.size.set(M(c.outer.L) * 1.6 * spread, H * 1.6 + lift, M(c.outer.W) * 1.6 * spread);
    this.centre.set(0, H * 0.4 + lift * 0.45, 0);
  }

  /**
   * The tilt test on the open crate: tilted `angle` degrees toward `dir` (radians in its floor: 0 along its length, π/2
   * along its width) over its downhill bottom edge; each stack's free wraps tinted by their strain (tan θ over tan of
   * the angle they go at), and those past it shown going — tipping over their ring's edge, or sliding off — a little
   * further the further past. Null: upright, as packed.
   */
  setTilt(t: { dir: number; angle: number; result: TiltResult; stacks: TStack[] } | null) {
    const g = this.openGroup;
    const contents = this.open;
    const s = this.openSettings;
    if (!g || !contents || !s) return;
    const c = contents.crate;
    const H = M(c.outer.H);
    for (const tag of this.tags) if (tag) tag.visible = !t && this.explode > 0.01 && this.focused === null;
    if (!t) {
      if (this.tiltArrow) {
        this.root.remove(this.tiltArrow);
        this.tiltArrow.dispose();
        this.tiltArrow = null;
      }
      g.quaternion.identity();
      g.position.set(0, H / 2, 0);
      contents.setTilt(null);
      if (this.tiltDir !== null) {
        this.tiltDir = null;
        this.frameCrate(c);
        this.setView(this.view);
      }
      this.invalidate();
      return;
    }
    const ux = Math.cos(t.dir);
    const uy = Math.sin(t.dir);
    // (the crate's frame here: x along its length, y up, its width along −z)
    const u3 = new THREE.Vector3(ux, 0, -uy);
    const axis = new THREE.Vector3(0, 1, 0).cross(u3).normalize();
    const th = THREE.MathUtils.degToRad(t.angle);
    // over its downhill bottom edge, or corner
    const sx = Math.abs(ux) > 1e-6 ? Math.sign(ux) : 0;
    const sy = Math.abs(uy) > 1e-6 ? Math.sign(uy) : 0;
    const pivot = new THREE.Vector3((sx * M(c.outer.L)) / 2, 0, (-sy * M(c.outer.W)) / 2);
    const q = new THREE.Quaternion().setFromAxisAngle(axis, th);
    g.quaternion.copy(q);
    g.position.copy(new THREE.Vector3(0, H / 2, 0).sub(pivot).applyQuaternion(q).add(pivot));
    // (a new way: the view framed round the crate as it leans that way, half way over)
    if (this.tiltDir !== t.dir) {
      this.tiltDir = t.dir;
      const half = new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(25));
      const mid = new THREE.Vector3(0, H / 2, 0).sub(pivot).applyQuaternion(half).add(pivot);
      const span = Math.max(M(c.outer.L), M(c.outer.W), H) * 1.9;
      this.size.set(span, span * 0.8, span);
      // (looked at a little below its middle: it stands clear of the panel at the foot of the view)
      this.centre.copy(mid).add(new THREE.Vector3(0, -span * 0.16, 0));
      this.setView(this.view);
    }
    // the way it is tilted, on the ground
    const reach = Math.max(M(c.outer.L), M(c.outer.W));
    if (!this.tiltArrow) {
      this.tiltArrow = new THREE.ArrowHelper(u3, undefined, reach * 1.5, this.palette.accent, reach * 0.18, reach * 0.09);
      this.root.add(this.tiltArrow);
    }
    this.tiltArrow.setDirection(u3);
    this.tiltArrow.position.copy(u3.clone().multiplyScalar(-reach * 0.75).setY(0.002));

    // each stack's parts as they go, in the contents' frame
    const bd = c.board ?? s.board;
    const skid = c.skid ?? s.skid;
    const local = (x: number, y: number, z: number) => new THREE.Vector3(M(-c.outer.L / 2 + bd + x), M(-c.outer.H / 2 + skid + z), M(c.outer.W / 2 - bd - y));
    const tanT = Math.tan(th);
    const moves = t.stacks.map((st, i) => {
      const r = t.result.stacks[i];
      if (r.mode === 'none' || t.angle <= r.angle) return null;
      const p = Math.min(1, (t.angle - r.angle) / 6);
      const at = local(st.x + r.a * ux, st.y + r.a * uy, r.z);
      const m = new THREE.Matrix4();
      if (r.mode === 'tip') m.makeRotationAxis(axis, THREE.MathUtils.degToRad(75) * p);
      else m.makeRotationAxis(axis, THREE.MathUtils.degToRad(18) * p).setPosition(u3.clone().multiplyScalar(M(st.r * 1.6) * p));
      return new THREE.Matrix4().makeTranslation(at.x, at.y, at.z).multiply(m).multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z));
    });
    // which stack and wrap each drawn gasket is
    const byPile = new Map<string, { s: number; wraps: { k0: number; k1: number; i: number }[] }>();
    const rootOf = new Map<number, number>();
    t.stacks.forEach((st, i) => {
      if (st.depth === 0) rootOf.set(st.g, i);
      st.wraps.forEach((w, j) => {
        const key = `${st.g}/${w.pile}`;
        const e = byPile.get(key) ?? { s: i, wraps: [] };
        e.wraps.push({ k0: w.k0, k1: w.k1, i: j });
        byPile.set(key, e);
      });
    });
    // (a part that may go: its strain to 1 as it nears going, past 1 as it goes; a held stack, how hard it leans on what
    // holds it — the tilt over the one it would go at with nothing beside it — short of going)
    const ratio = (a: number) => (a >= 90 ? 0 : tanT / Math.tan(THREE.MathUtils.degToRad(a)));
    const strainOf = (i: number, free: boolean) => {
      const r = t.result.stacks[i];
      if (free && r.mode !== 'none') return t.angle >= r.angle ? 1 : ratio(r.angle);
      return Math.min(0.9, ratio(r.alone));
    };
    const pose: TiltPose = (sq, part, k, y) => {
      if (part < 0) {
        // a sheet goes with its column's part that goes, from the sheet under that part up
        const i = rootOf.get(sq);
        if (i === undefined || !moves[i]) return null;
        const floor = c.groups[sq].z;
        return y * 1000 + floor >= t.result.stacks[i].z - 2 ? { strain: 1, move: moves[i] } : null;
      }
      const e = byPile.get(`${sq}/${part}`);
      if (!e) return null;
      const r = t.result.stacks[e.s];
      // (a stack drawn as one: tinted if any of its wraps is free, moved if all are)
      const w = k >= 0 ? e.wraps.find((x) => k >= x.k0 && k < x.k1) : null;
      const first = w ? w.i : e.wraps[0].i;
      const last = w ? w.i : e.wraps[e.wraps.length - 1].i;
      const free = r.mode !== 'none' && last >= r.from;
      return { strain: strainOf(e.s, free), move: free && first >= r.from ? moves[e.s] : null };
    };
    contents.setTilt(pose);
    this.invalidate();
  }

  /** Pulls the squares of the open crate apart (0 = packed, 1 = fully apart) and floats a tag over each. */
  setExplode(f: number, c?: Crate) {
    const was = this.explode;
    this.explode = f;
    this.layoutSquares();
    if (c && Math.abs(was - f) > 1e-6) {
      this.frameCrate(c);
      this.setView(this.view);
    }
    this.invalidate();
  }

  /**
   * Opens up the column a square of the open crate stands in (the square and every square above or below it):
   * each of its squares rises above the one below, its cardboard set aside and its gaskets one level per size,
   * the widest at the bottom (named in the crate's pane). The rest of the crate stays as packed. Null closes it again.
   */
  focusSquare(i: number | null) {
    if (!this.open || !this.openGroup) return;
    for (const t of this.focusTags) {
      this.openGroup.remove(t);
      t.material.map?.dispose();
      t.material.dispose();
    }
    this.focusTags = [];
    const c = this.open.crate;
    if (i === null || !c.groups[i]) {
      this.focused = null;
      this.calloutAt = null;
      this.open.setFocus(null);
      this.layoutSquares();
      this.frameCrate(c);
      this.setView(this.view);
      this.invalidate();
      return;
    }
    this.focused = i;
    for (const sq of this.open.squares) sq.position.copy(sq.userData.home);
    const sheet = this.settings?.sheet ?? 1;
    const col = columnOf(c, i); // bottom up
    // every stack of the column: its gasket, the place it stands in (plan), and how tall it is drawn (m)
    const parts: { j: number; k: number; od: number; bore: number; n: number; line: string; place: string; height: number; bottom: number }[] = [];
    for (const j of col) {
      const pg = c.groups[j];
      const g = pg.group;
      const tops: number[] = [];
      let y = 0;
      for (const l of g.layers) {
        tops.push(y + sheet);
        y += l;
      }
      g.piles.forEach((q, k) =>
        parts.push({
          ...{ j, k, od: q.od, bore: q.bore, n: q.n, line: q.line },
          place: `${Math.round((pg.x + g.side / 2 + q.x) / 10)},${Math.round((pg.y + g.side / 2 + q.y) / 10)}`,
          // (the tube engine: each stack its own height, from its base)
          height: g.tubes ? M(q.h) : M(tops[(q.from ?? 0) + q.n - 1] + q.thk - tops[q.from ?? 0]),
          bottom: g.tubes ? M(q.base ?? 0) : M(tops[q.from ?? 0]),
        }),
      );
    }
    // one level to a gasket size, widest lowest: the same gasket from every square of the column is one block with
    // one label, its stacks one on another in each place
    const bySize = new Map<string, typeof parts>();
    for (const q of parts) {
      const key = `${q.od.toFixed(1)}x${q.bore.toFixed(1)}`;
      bySize.set(key, [...(bySize.get(key) ?? []), q]);
    }
    const widest = Math.max(...col.map((j) => c.groups[j].group.side));
    const gapLevel = Math.max(0.04, M(widest) * 0.06);
    const lifts = new Map<number, number[]>(col.map((j) => [j, new Array<number>(c.groups[j].group.piles.length).fill(0)]));
    const first = this.open.squares[col[0]].position;
    let at = Math.min(...col.map((j) => M(c.groups[j].z)));
    let top = at;
    for (const level of [...bySize.values()].sort((a, b) => b[0].od - a[0].od || b[0].bore - a[0].bore)) {
      const places = new Map<string, number>(); // how high each place stands so far
      for (const q of level) {
        const h = places.get(q.place) ?? 0;
        lifts.get(q.j)![q.k] = at + h - M(c.groups[q.j].z) - q.bottom;
        places.set(q.place, h + q.height + M(sheet));
      }
      // (each size's name and count are in the crate's pane, one list for the stack: no labels in the view)
      const height = Math.max(...places.values()) - M(sheet);
      top = at + height;
      at += height + gapLevel;
    }
    this.tags.forEach((t) => (t.visible = false));
    // (the card stands beside the stack's top, on its right)
    const sq0 = this.open.squares[col[0]].position;
    this.calloutAt = new THREE.Vector3(sq0.x + M(widest) / 2, first.y + top * 0.75, sq0.z);
    this.open.setFocus(lifts);
    // the camera: the whole crate, and the opened column above it
    const H = M(c.outer.H);
    this.size.set(M(c.outer.L) * 1.6, Math.max(H, top) * 1.25 + 0.3, M(c.outer.W) * 1.6);
    this.centre.set(first.x * 0.4, Math.max(H, top) * 0.5, first.z * 0.4);
    this.setView(this.view);
    this.invalidate();
  }

  private layoutSquares() {
    if (!this.open) return;
    const f = this.explode;
    this.open.squares.forEach((sq, i) => {
      const at = sq.userData.home.clone();
      at.x *= 1 + f * 0.45;
      at.z *= 1 + f * 0.45;
      // a stack moves as one: its squares keep together, as far up as its bottom square
      at.y += f * (0.3 + 0.5 * (this.tierOf[i] ?? sq.userData.tier));
      sq.userData.at = at;
      sq.position.copy(at);
      const tag = this.tags[i];
      if (tag) {
        tag.position.set(at.x, at.y + M(sq.userData.h) + 0.2, at.z);
        tag.visible = f > 0.01 && this.focused === null;
      }
    });
    this.open.sync();
  }

  /** The card to keep beside the stack shown on its own (null: none). */
  setCallout(el: HTMLElement | null) {
    this.callout = el;
    this.invalidate();
  }

  /** Puts the card by the stack: where its point falls on the screen, kept inside the view. */
  private placeCallout() {
    const el = this.callout;
    if (!el) return;
    if (!this.calloutAt || !this.openGroup || this.focused === null) {
      el.style.visibility = 'hidden';
      return;
    }
    const p = this.openGroup.localToWorld(this.calloutAt.clone()).project(this.camera);
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const x = Math.min(w - el.offsetWidth - 12, Math.max(12, ((p.x + 1) / 2) * w + 16));
    const y = Math.min(h - el.offsetHeight - 12, Math.max(12, ((1 - p.y) / 2) * h - el.offsetHeight / 2));
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    el.style.visibility = 'visible';
  }

  // ---------------------------------------------------------------- state

  /** Shows crates loaded up to step n (all when n is Infinity); the newest drops in. */
  setStep(n: number, animate = true) {
    const prev = this.step;
    this.step = n;
    for (const it of this.shown) {
      it.mesh.group.visible = it.step <= n;
      it.mesh.group.position.copy(it.home);
    }
    if (animate && n !== Infinity && n > prev) {
      const it = this.shown.find((x) => x.step === n);
      if (it) this.drop = { obj: it.mesh.group, home: it.home, t0: performance.now() };
    }
    this.xrayMesh?.setStep(n);
    this.invalidate();
  }

  setXray(on: boolean) {
    this.xray = on;
    this.applyXray();
    this.invalidate();
  }

  private applyXray() {
    if (this.xray && !this.xrayMesh && this.settings && this.holder && this.shown.length) {
      this.xrayMesh = new LoadXray(
        this.shown.map((it) => ({ crate: it.crate, at: it.home, turned: it.turned, step: it.step })),
        this.settings,
        this.colorOf,
        this.palette,
        this.shapes,
      );
      this.holder.add(this.xrayMesh);
      this.shown.forEach((it, i) => this.xrayMesh!.setHidden(this.xrayIndex(i), it.out));
    }
    if (this.xrayMesh) {
      this.xrayMesh.visible = this.xray;
      this.xrayMesh.setStep(this.step);
    }
    for (const it of this.shown) this.dressBody(it);
  }

  /** A crate's place in the X-ray, which orders crates by loading step. */
  private xrayIndex(i: number) {
    const step = this.shown[i].step;
    return this.shown.filter((x) => x.step < step).length;
  }

  /** The crate body: solid and printed, or see-through when the load is X-rayed or the crate's stacks are lifted out; lit blue when picked. */
  private dressBody(it: Shown) {
    const on = it.id === this.selected;
    const clear = this.xray || (on && it.out);
    // (the others, while one is picked: faint, so it shows wherever it stands)
    const faint = !clear && !!this.selected && !on;
    for (const mat of it.mesh.faces) {
      mat.opacity = clear ? 0.1 : faint ? 0.22 : 1;
      mat.depthWrite = !clear && !faint;
      mat.emissive.set(on ? this.palette.accent : '#000000');
      mat.emissiveIntensity = on ? (clear ? 0.12 : 0.22) : 0;
    }
    it.mesh.body.castShadow = !clear && !faint;
    const edge = it.mesh.edges.material as THREE.LineBasicMaterial;
    edge.color.set(on ? this.palette.accent : clear ? this.palette.edge : '#1f1f1f');
    edge.opacity = on || clear ? 0.95 : 0.55;
    edge.linewidth = on ? 2 : 1;
  }

  /** Picks a crate: its walls go see-through, its stacks show where they stand, and the camera closes in. `null` closes it and returns to the set view. */
  select(id: string | null) {
    const was = this.selected;
    this.selected = id;
    this.applySelection();
    if (id !== was) {
      const it = id ? this.shown.find((s) => s.id === id) : null;
      if (it) this.flyToCrate(it);
      else if (was && this.shown.length) this.setView(this.view);
    }
    this.invalidate();
  }

  private applySelection() {
    for (const it of this.shown) {
      if (it.id === this.selected) this.liftOut(it);
      else if (it.out) this.putBack(it);
      this.dressBody(it);
    }
  }

  /** The picked crate's stacks, every gasket, where they stand in it: its walls go see-through over them (`dressBody`), nothing moves. */
  private liftOut(it: Shown) {
    if (!this.settings || it.out) return;
    if (!it.full) {
      const full = new Contents(it.crate, this.settings, this.colorOf, this.palette, this.shapes);
      if (it.turned) full.rotation.y = Math.PI / 2;
      it.mesh.group.add(full);
      it.full = full;
    }
    const full = it.full;
    it.out = true;
    for (const sq of full.squares) sq.position.copy(sq.userData.home);
    full.sync();
    full.visible = true;
    // (its stacks drawn in full in place of the X-ray's)
    this.xrayMesh?.setHidden(this.xrayIndex(this.shown.indexOf(it)), true);
  }

  /** The crate closes again. */
  private putBack(it: Shown) {
    const full = it.full;
    if (!full || !it.out) return;
    it.out = false;
    full.visible = false;
    this.xrayMesh?.setHidden(this.xrayIndex(this.shown.indexOf(it)), false);
    this.invalidate();
  }

  /** Closes in on a crate from the direction the camera is already looking, far enough to take the crate and what is round it. */
  private flyToCrate(it: Shown) {
    const H = M(it.crate.outer.H);
    const target = it.home.clone();
    target.x -= this.deckL / 2;
    target.y += H * 0.5;
    const span = Math.max(M(it.crate.outer.L), M(it.crate.outer.W), H) * 2.4 + 0.8;
    const dist = (span / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.1;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.y < 0.3) dir.y = 0.3;
    dir.normalize();
    this.fly = { from: this.camera.position.clone(), to: target.clone().add(dir.multiplyScalar(dist)), fromT: this.controls.target.clone(), toT: target, fov0: this.camera.fov, fov1: this.camera.fov, t0: performance.now(), ms: 650 };
    this.invalidate();
  }

  private pick(cx: number, cy: number): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    if (this.open) {
      // the crate view: the square (stack) under the pointer, as "square:<index>"
      const hit = ray.intersectObjects(this.open.meshList, false).find((h) => h.instanceId !== undefined);
      const i = hit ? this.open.squareOf(hit.object, hit.instanceId!) : null;
      return i === null ? null : `square:${i}`;
    }
    const hits = ray.intersectObjects(
      this.shown.filter((s) => s.mesh.group.visible).map((s) => s.mesh.body),
      false,
    );
    return (hits[0]?.object.userData.crate as string | undefined) ?? null;
  }

  // ---------------------------------------------------------------- camera

  /** Moves the camera to one of the set views of what is shown. */
  setView(v: ViewName, instant = false) {
    this.view = v;
    const c = this.centre.clone();
    const sx = this.size.x;
    const sy = this.size.y;
    const sz = this.size.z;
    const aspect = this.camera.aspect || 1.6;
    // the flat views use a long lens from far off, so they read like drawings
    const fov = v === '3d' ? 32 : 10;
    const fit = (span: number) => (span / 2 / Math.tan(THREE.MathUtils.degToRad(fov / 2))) * 1.1;
    let pos: THREE.Vector3;
    if (v === 'side') pos = c.clone().add(new THREE.Vector3(0, sy * 0.05, fit(Math.max(sx / aspect, sy)) + sz / 2));
    else if (v === 'top') pos = c.clone().add(new THREE.Vector3(0, fit(Math.max(sx / aspect, sz)) + sy, 0.004));
    else if (v === 'rear') pos = c.clone().add(new THREE.Vector3(sx / 2 + fit(Math.max(sz / aspect, sy) * 1.3), sy * 0.06, 0));
    else {
      const d = fit(Math.max(sx / aspect, sy)) * 1.02;
      pos = c.clone().add(new THREE.Vector3(d * 0.5, d * 0.44, d * 0.74));
    }
    if (instant) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(pos);
      this.controls.target.copy(c);
      this.fly = null;
      this.controls.update();
    } else this.fly = { from: this.camera.position.clone(), to: pos, fromT: this.controls.target.clone(), toT: c, fov0: this.camera.fov, fov1: fov, t0: performance.now(), ms: 700 };
    this.invalidate();
  }

  resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_DPR));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** PNG of the current view. */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  /** One frame: step the animations, draw, and ask for another only while something is still moving. */
  private tick = () => {
    this.frame = 0;
    if (this.disposed) return;
    const now = performance.now();
    let moving = false;
    if (this.fly) {
      const t = Math.min(1, (now - this.fly.t0) / this.fly.ms);
      const k = ease(t);
      this.camera.position.lerpVectors(this.fly.from, this.fly.to, k);
      this.controls.target.lerpVectors(this.fly.fromT, this.fly.toT, k);
      // keep the framing steady while the lens changes: distance and field of view move together
      this.camera.fov = this.fly.fov0 + (this.fly.fov1 - this.fly.fov0) * k;
      this.camera.updateProjectionMatrix();
      if (t >= 1) this.fly = null;
      moving = true;
    }
    if (this.drop) {
      const t = Math.min(1, (now - this.drop.t0) / 420);
      const { obj, home } = this.drop;
      obj.position.copy(home);
      obj.position.y += (1 - ease(t)) * 0.9;
      obj.position.x += (1 - ease(t)) * 0.6;
      if (t >= 1) this.drop = null;
      moving = true;
    }
    if (this.tweens.length) {
      const left: Tween[] = [];
      for (const tw of this.tweens) {
        const t = Math.min(1, (now - tw.t0) / tw.ms);
        tw.obj.position.lerpVectors(tw.from, tw.to, ease(t));
        if (t >= 1) tw.done?.();
        else left.push(tw);
      }
      this.tweens = left;
      for (const c of this.live) if (c.visible) c.sync();
      moving = true;
    }
    // with damping the camera glides on after the mouse lets go: keep drawing until it stops
    if (this.controls.update()) moving = true;
    this.placeCallout();
    this.renderer.render(this.scene, this.camera);
    this.frames++;
    if (moving || this.fly || this.drop || this.tweens.length) this.invalidate();
  };

  dispose() {
    this.disposed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    this.clear();
    this.shapes.dispose();
    this.controls.dispose();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointerup', this.onUp);
    el.remove();
    if (this.ownRenderer) this.renderer.dispose();
    else {
      // hand the shared context back clean: no leftover programs or buffers from this view
      this.renderer.renderLists.dispose();
      borrowed = false;
    }
  }
}
