/**
 * A force-directed layout, the kind Obsidian's graph view floats: every
 * node pushes the others away, every link pulls its two ends towards a
 * rest length, and a weak pull keeps the whole thing near the middle.
 *
 * It follows d3-force's model, so it settles the way people expect:
 *
 *   - forces change velocities, scaled by `alpha`, the "temperature";
 *   - velocities decay by `velocityDecay` every tick, then move the nodes;
 *   - `alpha` cools towards `alphaTarget` and the layout is still once it
 *     falls under `alphaMin`. Dragging sets `alphaTarget` above zero so
 *     the graph stays warm (neighbours follow); letting go sets it back
 *     to zero and it settles.
 *
 * Repulsion is the costly part: every pair of nodes. A Barnes-Hut
 * quadtree makes it O(n log n): a far-away cell of nodes pushes as one
 * body at its centre of mass. `theta` (0.9 by default) says how far is
 * far; `theta = 0` visits every node, which is the exact sum.
 *
 * Positions and velocities are typed arrays indexed by node number, so
 * a thousand nodes and a few thousand links run in well under a
 * millisecond a tick. Randomness (only used to split two nodes that sit
 * on exactly the same point) comes from a seeded generator, so a run is
 * repeatable. DOM-free: the graph view and the tests share it.
 */

/** The four sliders of the graph's "Forces" section. */
export interface ForceParams {
  /** Pull towards the middle, 0–1 (Obsidian's "Center force"). */
  centre: number;
  /** How hard nodes push each other away, 0–20 ("Repel force"). */
  repel: number;
  /** How hard links pull, 0–1 ("Link force"). */
  link: number;
  /** A link's rest length in pixels, 30–500 ("Link distance"). */
  distance: number;
}

export const DEFAULT_FORCES: ForceParams = { centre: 0.5, repel: 10, link: 1, distance: 100 };

export const FORCE_LIMITS: Record<keyof ForceParams, { min: number; max: number; step: number }> = {
  centre: { min: 0, max: 1, step: 0.01 },
  repel: { min: 0, max: 20, step: 0.1 },
  link: { min: 0, max: 1, step: 0.01 },
  distance: { min: 30, max: 500, step: 1 },
};

/** Clamps stored or typed values into range; anything missing takes its default. */
export function normalizeForces(raw: unknown): ForceParams {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_FORCES };
  for (const key of Object.keys(FORCE_LIMITS) as (keyof ForceParams)[]) {
    const n = Number(value[key]);
    if (value[key] !== undefined && value[key] !== null && Number.isFinite(n)) {
      out[key] = Math.min(FORCE_LIMITS[key].max, Math.max(FORCE_LIMITS[key].min, n));
    }
  }
  return out;
}

export interface SimLink {
  source: number;
  target: number;
  /** Multiplies the rest length (`ForceParams.distance`); 1 by default. */
  distance?: number;
  /** Multiplies the pull; 1 by default. */
  strength?: number;
}

export interface SimOptions {
  /** Seeds the generator that splits coincident nodes. */
  seed?: number;
  params?: Partial<ForceParams>;
  /** Barnes-Hut accuracy: smaller is closer to the exact sum and slower. */
  theta?: number;
  /** Start positions; left out, nodes start on a phyllotaxis spiral. */
  x?: ArrayLike<number>;
  y?: ArrayLike<number>;
}

/** mulberry32: a tiny, good-enough seeded generator in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ *
 * The quadtree
 *
 * Cells live in flat arrays and are reused between ticks. A cell is
 * empty, a leaf holding one or more points (several only when they sit
 * on the same spot, or the tree is too deep), or internal with up to
 * four children. Each keeps its point count and the sum of their
 * positions, so its centre of mass is (sx / m, sy / m).
 * ------------------------------------------------------------------ */

const EMPTY = 0;
const LEAF = 1;
const INTERNAL = 2;
const MAX_DEPTH = 48;

class QuadTree {
  kind = new Uint8Array(0);
  child = new Int32Array(0);
  head = new Int32Array(0);
  mass = new Float64Array(0);
  sx = new Float64Array(0);
  sy = new Float64Array(0);
  x0 = new Float64Array(0);
  y0 = new Float64Array(0);
  size = new Float64Array(0);
  next = new Int32Array(0);
  count = 0;

  private grow(cap: number): void {
    const copy = <T extends Uint8Array | Int32Array | Float64Array>(old: T, make: (n: number) => T): T => {
      const fresh = make(cap);
      fresh.set(old);
      return fresh;
    };
    this.kind = copy(this.kind, (n) => new Uint8Array(n));
    this.child = (() => {
      const fresh = new Int32Array(cap * 4).fill(-1);
      fresh.set(this.child);
      return fresh;
    })();
    this.head = copy(this.head, (n) => new Int32Array(n));
    this.mass = copy(this.mass, (n) => new Float64Array(n));
    this.sx = copy(this.sx, (n) => new Float64Array(n));
    this.sy = copy(this.sy, (n) => new Float64Array(n));
    this.x0 = copy(this.x0, (n) => new Float64Array(n));
    this.y0 = copy(this.y0, (n) => new Float64Array(n));
    this.size = copy(this.size, (n) => new Float64Array(n));
  }

  private cell(x0: number, y0: number, size: number): number {
    if (this.count >= this.kind.length) this.grow(Math.max(64, this.kind.length * 2));
    const c = this.count++;
    this.kind[c] = EMPTY;
    this.child[c * 4] = this.child[c * 4 + 1] = this.child[c * 4 + 2] = this.child[c * 4 + 3] = -1;
    this.head[c] = -1;
    this.mass[c] = 0;
    this.sx[c] = 0;
    this.sy[c] = 0;
    this.x0[c] = x0;
    this.y0[c] = y0;
    this.size[c] = size;
    return c;
  }

  /** The child of `c` that (x, y) falls in, made if need be. */
  private childFor(c: number, x: number, y: number): number {
    const half = this.size[c]! / 2;
    const right = x >= this.x0[c]! + half ? 1 : 0;
    const below = y >= this.y0[c]! + half ? 1 : 0;
    const slot = c * 4 + right + below * 2;
    let k = this.child[slot]!;
    if (k < 0) {
      k = this.cell(this.x0[c]! + right * half, this.y0[c]! + below * half, half);
      this.child[slot] = k;
    }
    return k;
  }

  build(xs: Float64Array, ys: Float64Array, n: number): void {
    this.count = 0;
    if (this.next.length < n) this.next = new Int32Array(Math.max(n, 16));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i += 1) {
      const x = xs[i]!;
      const y = ys[i]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!n) {
      minX = minY = 0;
      maxX = maxY = 1;
    }
    const size = Math.max(maxX - minX, maxY - minY, 1) * 1.0001;
    this.cell(minX, minY, size);
    for (let i = 0; i < n; i += 1) this.insert(i, xs[i]!, ys[i]!, xs, ys);
  }

  private insert(i: number, x: number, y: number, xs: Float64Array, ys: Float64Array): void {
    let c = 0;
    let depth = 0;
    for (;;) {
      const kind = this.kind[c]!;
      if (kind === INTERNAL) {
        this.mass[c]! += 1;
        this.sx[c]! += x;
        this.sy[c]! += y;
        c = this.childFor(c, x, y);
        depth += 1;
        continue;
      }
      if (kind === EMPTY) {
        this.kind[c] = LEAF;
        this.head[c] = i;
        this.next[i] = -1;
        this.mass[c] = 1;
        this.sx[c] = x;
        this.sy[c] = y;
        return;
      }
      // A leaf: share it if the point coincides (or the tree is deep enough), else split.
      const j = this.head[c]!;
      if (depth >= MAX_DEPTH || (xs[j] === x && ys[j] === y)) {
        this.next[i] = j;
        this.head[c] = i;
        this.mass[c]! += 1;
        this.sx[c]! += x;
        this.sy[c]! += y;
        return;
      }
      // The leaf's points (all on one spot) move down into one child, as a chain.
      const k = this.childFor(c, xs[j]!, ys[j]!);
      this.kind[k] = LEAF;
      this.head[k] = j;
      this.mass[k] = this.mass[c]!;
      this.sx[k] = this.sx[c]!;
      this.sy[k] = this.sy[c]!;
      this.kind[c] = INTERNAL;
      this.head[c] = -1;
      // Loop again at c, now internal: it adds i and walks down.
    }
  }
}

/**
 * The repulsion on every node, added into fx/fy: Barnes-Hut with
 * `theta`, or the exact sum when theta is 0. `strength` is positive
 * for repulsion; the force falls off as 1/d (d3's many-body). Exposed
 * so the tests can hold the approximation against the exact sum.
 */
export function repulsion(
  xs: Float64Array,
  ys: Float64Array,
  n: number,
  strength: number,
  theta: number,
  fx: Float64Array,
  fy: Float64Array,
  tree: QuadTreeHandle = new QuadTree(),
  jiggle: () => number = seededRandom(1),
): void {
  const t = tree as QuadTree;
  t.build(xs, ys, n);
  const theta2 = theta * theta;
  const stack = new Int32Array(Math.max(64, t.count * 4 + 4));
  // Two nodes closer than this push as if this far apart, so nothing explodes.
  const near2 = 1;
  for (let i = 0; i < n; i += 1) {
    const xi = xs[i]!;
    const yi = ys[i]!;
    let ax = 0;
    let ay = 0;
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const c = stack[--top]!;
      const m = t.mass[c]!;
      if (!m) continue;
      if (t.kind[c] === INTERNAL) {
        const dx = xi - t.sx[c]! / m;
        const dy = yi - t.sy[c]! / m;
        const w = t.size[c]!;
        const d2 = dx * dx + dy * dy;
        if (theta2 > 0 && w * w < theta2 * d2) {
          // Far enough: the whole cell pushes as one body.
          const l = d2 < near2 ? Math.sqrt(near2 * d2) || near2 : d2;
          ax += (dx * strength * m) / l;
          ay += (dy * strength * m) / l;
          continue;
        }
        for (let q = 0; q < 4; q += 1) {
          const k = t.child[c * 4 + q]!;
          if (k >= 0) stack[top++] = k;
        }
        continue;
      }
      for (let j = t.head[c]!; j >= 0; j = t.next[j]!) {
        if (j === i) continue;
        let dx = xi - xs[j]!;
        let dy = yi - ys[j]!;
        if (dx === 0 && dy === 0) {
          dx = (jiggle() - 0.5) * 1e-3;
          dy = (jiggle() - 0.5) * 1e-3;
        }
        let d2 = dx * dx + dy * dy;
        if (d2 < near2) d2 = Math.sqrt(near2 * d2);
        ax += (dx * strength) / d2;
        ay += (dy * strength) / d2;
      }
    }
    fx[i]! += ax;
    fy[i]! += ay;
  }
}

/** A reusable quadtree, so a running simulation does not allocate every tick. */
export type QuadTreeHandle = object;
export function makeQuadTree(): QuadTreeHandle {
  return new QuadTree();
}

/* ------------------------------------------------------------------ *
 * The simulation
 * ------------------------------------------------------------------ */

/**
 * What the graph view drives: the script simulation (`ForceSim`) and the
 * WebAssembly one (`shared/forcesimwasm.ts`, the same numbers) both are.
 */
export interface Simulation {
  readonly n: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  /** 1 for a node held in place (being dragged): forces leave it alone. */
  readonly fixed: Uint8Array;
  params: ForceParams;
  theta: number;
  alpha: number;
  alphaMin: number;
  alphaDecay: number;
  alphaTarget: number;
  velocityDecay: number;
  readonly linkCount: number;
  readonly settled: boolean;
  reheat(alpha?: number): void;
  tick(): void;
  settle(maxTicks?: number): number;
  energy(): number;
}

/** Start positions: the given ones, else a phyllotaxis spiral (even and repeatable). */
export function startPositions(n: number, options: SimOptions, x: Float64Array, y: Float64Array): void {
  for (let i = 0; i < n; i += 1) {
    const sx = options.x?.[i];
    const sy = options.y?.[i];
    if (sx !== undefined && sy !== undefined && Number.isFinite(sx) && Number.isFinite(sy)) {
      x[i] = sx;
      y[i] = sy;
    } else {
      const radius = 10 * Math.sqrt(0.5 + i);
      const angle = i * Math.PI * (3 - Math.sqrt(5));
      x[i] = radius * Math.cos(angle);
      y[i] = radius * Math.sin(angle);
    }
  }
}

/** The links in typed form: self links and out-of-range ends dropped; d3's default strength and bias from the degrees. */
export function prepareLinks(n: number, links: SimLink[]): { ls: Int32Array; lt: Int32Array; lrest: Float64Array; lstrength: Float64Array; lbias: Float64Array } {
  const kept = links.filter((link) => link.source !== link.target && link.source >= 0 && link.target >= 0 && link.source < n && link.target < n);
  const degree = new Float64Array(n);
  for (const link of kept) {
    degree[link.source]! += 1;
    degree[link.target]! += 1;
  }
  const m = kept.length;
  const out = { ls: new Int32Array(m), lt: new Int32Array(m), lrest: new Float64Array(m), lstrength: new Float64Array(m), lbias: new Float64Array(m) };
  kept.forEach((link, k) => {
    const ds = degree[link.source]!;
    const dt = degree[link.target]!;
    out.ls[k] = link.source;
    out.lt[k] = link.target;
    out.lrest[k] = link.distance ?? 1;
    // d3's default: a link to a busy node pulls more gently.
    out.lstrength[k] = (link.strength ?? 1) / Math.min(ds, dt);
    out.lbias[k] = ds / (ds + dt);
  });
  return out;
}

/** Scales the 0–20 repel slider to d3 many-body strength. */
export const REPEL_SCALE = 30;
/** Scales the 0–1 centre slider to a per-tick pull. */
export const CENTRE_SCALE = 0.1;

export class ForceSim implements Simulation {
  readonly n: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  /** 1 for a node held in place (being dragged): forces leave it alone. */
  readonly fixed: Uint8Array;
  params: ForceParams;
  theta: number;
  alpha = 1;
  alphaMin = 0.001;
  alphaDecay = 1 - Math.pow(0.001, 1 / 300);
  alphaTarget = 0;
  velocityDecay = 0.4;
  /** Links in typed form. */
  private ls: Int32Array;
  private lt: Int32Array;
  private lrest: Float64Array;
  private lstrength: Float64Array;
  private lbias: Float64Array;
  private fx: Float64Array;
  private fy: Float64Array;
  private tree = new QuadTree();
  private random: () => number;

  constructor(n: number, links: SimLink[], options: SimOptions = {}) {
    this.n = n;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.fixed = new Uint8Array(n);
    this.fx = new Float64Array(n);
    this.fy = new Float64Array(n);
    this.params = { ...DEFAULT_FORCES, ...options.params };
    this.theta = options.theta ?? 0.9;
    this.random = seededRandom(options.seed ?? 1);
    startPositions(n, options, this.x, this.y);
    const prepared = prepareLinks(n, links);
    this.ls = prepared.ls;
    this.lt = prepared.lt;
    this.lrest = prepared.lrest;
    this.lstrength = prepared.lstrength;
    this.lbias = prepared.lbias;
  }

  get linkCount(): number {
    return this.ls.length;
  }

  /** Whether it has cooled enough to stop drawing frames. */
  get settled(): boolean {
    return this.alpha < this.alphaMin && this.alphaTarget < this.alphaMin;
  }

  /** Warms it up again, to at least `alpha`. */
  reheat(alpha = 0.3): void {
    this.alpha = Math.max(this.alpha, alpha);
  }

  /** One step: cool, apply the forces, move. */
  tick(): void {
    const { n, x, y, vx, vy, fixed, fx, fy } = this;
    this.alpha += (this.alphaTarget - this.alpha) * this.alphaDecay;
    const alpha = this.alpha;
    const { centre, repel, link, distance } = this.params;

    // Links first (d3 order), from where the ends are about to be.
    if (link > 0) {
      const { ls, lt, lrest, lstrength, lbias } = this;
      for (let k = 0; k < ls.length; k += 1) {
        const s = ls[k]!;
        const t = lt[k]!;
        let dx = x[t]! + vx[t]! - x[s]! - vx[s]!;
        let dy = y[t]! + vy[t]! - y[s]! - vy[s]!;
        if (dx === 0 && dy === 0) {
          dx = (this.random() - 0.5) * 1e-3;
          dy = (this.random() - 0.5) * 1e-3;
        }
        const d = Math.sqrt(dx * dx + dy * dy);
        const pull = ((d - distance * lrest[k]!) / d) * alpha * link * lstrength[k]!;
        dx *= pull;
        dy *= pull;
        const b = lbias[k]!;
        vx[t]! -= dx * b;
        vy[t]! -= dy * b;
        vx[s]! += dx * (1 - b);
        vy[s]! += dy * (1 - b);
      }
    }

    // Repulsion, Barnes-Hut.
    fx.fill(0);
    fy.fill(0);
    if (repel > 0 && n > 1) repulsion(x, y, n, repel * REPEL_SCALE, this.theta, fx, fy, this.tree, this.random);

    const pull = centre * CENTRE_SCALE;
    for (let i = 0; i < n; i += 1) {
      if (fixed[i]) {
        vx[i] = 0;
        vy[i] = 0;
        continue;
      }
      vx[i]! += fx[i]! * alpha - x[i]! * pull * alpha;
      vy[i]! += fy[i]! * alpha - y[i]! * pull * alpha;
      vx[i]! *= 1 - this.velocityDecay;
      vy[i]! *= 1 - this.velocityDecay;
      x[i]! += vx[i]!;
      y[i]! += vy[i]!;
    }
  }

  /** Runs until still, or `maxTicks`; for reduced motion and the tests. Returns the ticks run. */
  settle(maxTicks = 600): number {
    let ticks = 0;
    while (!this.settled && ticks < maxTicks) {
      this.tick();
      ticks += 1;
    }
    return ticks;
  }

  /** Kinetic energy: the sum of the squared speeds. Falls as the layout settles. */
  energy(): number {
    let e = 0;
    for (let i = 0; i < this.n; i += 1) e += this.vx[i]! * this.vx[i]! + this.vy[i]! * this.vy[i]!;
    return e;
  }
}
