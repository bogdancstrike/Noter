//! The Barnes-Hut quadtree and the repulsion it sums: `QuadTree` and
//! `repulsion` of `src/shared/forcesim.ts`, cell for cell. Cells live
//! in flat vectors reused between ticks; a cell is empty, a leaf (one
//! point, or a chain of points on the same spot or too deep), or
//! internal with up to four children, and keeps its point count and
//! the sum of their positions.

use crate::sim::Mulberry32;

const EMPTY: u8 = 0;
const LEAF: u8 = 1;
const INTERNAL: u8 = 2;
const MAX_DEPTH: u32 = 48;

#[derive(Default)]
pub struct QuadTree {
    pub kind: Vec<u8>,
    pub child: Vec<i32>,
    pub head: Vec<i32>,
    pub mass: Vec<f64>,
    pub sx: Vec<f64>,
    pub sy: Vec<f64>,
    pub x0: Vec<f64>,
    pub y0: Vec<f64>,
    pub size: Vec<f64>,
    pub next: Vec<i32>,
    stack: Vec<i32>,
    hot: Vec<Hot>,
    order: Vec<u32>,
}

impl QuadTree {
    pub fn reserve(&mut self, cells: usize) {
        self.kind.reserve(cells);
        self.child.reserve(cells * 4);
        self.head.reserve(cells);
        self.mass.reserve(cells);
        self.sx.reserve(cells);
        self.sy.reserve(cells);
        self.x0.reserve(cells);
        self.y0.reserve(cells);
        self.size.reserve(cells);
    }

    pub fn count(&self) -> usize {
        self.kind.len()
    }

    fn clear(&mut self) {
        self.kind.clear();
        self.child.clear();
        self.head.clear();
        self.mass.clear();
        self.sx.clear();
        self.sy.clear();
        self.x0.clear();
        self.y0.clear();
        self.size.clear();
    }

    fn cell(&mut self, x0: f64, y0: f64, size: f64) -> usize {
        let c = self.kind.len();
        self.kind.push(EMPTY);
        self.child.extend_from_slice(&[-1, -1, -1, -1]);
        self.head.push(-1);
        self.mass.push(0.0);
        self.sx.push(0.0);
        self.sy.push(0.0);
        self.x0.push(x0);
        self.y0.push(y0);
        self.size.push(size);
        c
    }

    /// The child of `c` that (x, y) falls in, made if need be.
    fn child_for(&mut self, c: usize, x: f64, y: f64) -> usize {
        let half = self.size[c] / 2.0;
        let right = if x >= self.x0[c] + half { 1 } else { 0 };
        let below = if y >= self.y0[c] + half { 1 } else { 0 };
        let slot = c * 4 + right + below * 2;
        let k = self.child[slot];
        if k >= 0 {
            return k as usize;
        }
        let k = self.cell(self.x0[c] + right as f64 * half, self.y0[c] + below as f64 * half, half);
        self.child[slot] = k as i32;
        k
    }

    pub fn build(&mut self, xs: &[f64], ys: &[f64], n: usize) {
        self.clear();
        if self.next.len() < n {
            self.next.resize(n.max(16), 0);
        }
        let (mut min_x, mut min_y, mut max_x, mut max_y) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for i in 0..n {
            let (x, y) = (xs[i], ys[i]);
            if x < min_x {
                min_x = x;
            }
            if x > max_x {
                max_x = x;
            }
            if y < min_y {
                min_y = y;
            }
            if y > max_y {
                max_y = y;
            }
        }
        if n == 0 {
            min_x = 0.0;
            min_y = 0.0;
            max_x = 1.0;
            max_y = 1.0;
        }
        // Math.max(a, b, 1): NaN if either is NaN, as in the script.
        let size = js_max(js_max(max_x - min_x, max_y - min_y), 1.0) * 1.0001;
        self.cell(min_x, min_y, size);
        for i in 0..n {
            self.insert(i, xs[i], ys[i], xs, ys);
        }
    }

    fn insert(&mut self, i: usize, x: f64, y: f64, xs: &[f64], ys: &[f64]) {
        let mut c = 0usize;
        let mut depth = 0u32;
        loop {
            let kind = self.kind[c];
            if kind == INTERNAL {
                self.mass[c] += 1.0;
                self.sx[c] += x;
                self.sy[c] += y;
                c = self.child_for(c, x, y);
                depth += 1;
                continue;
            }
            if kind == EMPTY {
                self.kind[c] = LEAF;
                self.head[c] = i as i32;
                self.next[i] = -1;
                self.mass[c] = 1.0;
                self.sx[c] = x;
                self.sy[c] = y;
                return;
            }
            // A leaf: share it if the point coincides (or the tree is deep enough), else split.
            let j = self.head[c] as usize;
            if depth >= MAX_DEPTH || (xs[j] == x && ys[j] == y) {
                self.next[i] = j as i32;
                self.head[c] = i as i32;
                self.mass[c] += 1.0;
                self.sx[c] += x;
                self.sy[c] += y;
                return;
            }
            // The leaf's points (all on one spot) move down into one child, as a chain.
            let k = self.child_for(c, xs[j], ys[j]);
            self.kind[k] = LEAF;
            self.head[k] = j as i32;
            self.mass[k] = self.mass[c];
            self.sx[k] = self.sx[c];
            self.sy[k] = self.sy[c];
            self.kind[c] = INTERNAL;
            self.head[c] = -1;
            // Loop again at c, now internal: it adds i and walks down.
        }
    }
}

/// JavaScript's Math.max of two numbers (NaN wins).
#[inline]
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else {
        b
    }
}

/// What the force pass reads of a cell, packed together (the build's
/// arrays are spread over nine vectors; walking those per node was
/// slower than the arithmetic): the centre of mass (`sx / m`, the same
/// division the script does on every visit), the mass, the squared
/// width, the children and the leaf's first point.
#[derive(Clone, Copy, Default)]
struct Hot {
    cx: f64,
    cy: f64,
    mass: f64,
    w2: f64,
    child: [i32; 4],
    head: i32,
    internal: bool,
}

/// The repulsion on every node, added into fx/fy: Barnes-Hut with
/// `theta`, or the exact sum when theta is 0 (forcesim.ts `repulsion`).
///
/// Each node's sum visits the cells in the script's order, so it is
/// the script's sum to the bit. The nodes themselves are taken in the
/// tree's leaf order (neighbours in space one after another, so the
/// cells they visit are still in cache), unless two nodes sit on the
/// same spot: then the seeded jiggle is drawn, and it must be drawn in
/// the script's node order.
#[allow(clippy::too_many_arguments)]
pub fn repulsion(xs: &[f64], ys: &[f64], n: usize, strength: f64, theta: f64, fx: &mut [f64], fy: &mut [f64], t: &mut QuadTree, jiggle: &mut Mulberry32) {
    t.build(xs, ys, n);
    let theta2 = theta * theta;
    let mut stack = std::mem::take(&mut t.stack);
    let mut hot = std::mem::take(&mut t.hot);
    let mut order = std::mem::take(&mut t.order);
    hot.clear();
    let mut coincident = false;
    for c in 0..t.count() {
        let m = t.mass[c];
        let internal = t.kind[c] == INTERNAL;
        hot.push(Hot {
            cx: if internal { t.sx[c] / m } else { 0.0 },
            cy: if internal { t.sy[c] / m } else { 0.0 },
            mass: m,
            w2: t.size[c] * t.size[c],
            child: [t.child[c * 4], t.child[c * 4 + 1], t.child[c * 4 + 2], t.child[c * 4 + 3]],
            head: t.head[c],
            internal,
        });
        if t.kind[c] == LEAF {
            let first = t.head[c];
            let mut j = t.next[first as usize];
            while j >= 0 {
                if xs[j as usize] == xs[first as usize] && ys[j as usize] == ys[first as usize] {
                    coincident = true;
                }
                j = t.next[j as usize];
            }
        }
    }
    order.clear();
    if coincident {
        order.extend(0..n as u32);
    } else {
        // Leaf order: a walk of the tree.
        stack.clear();
        stack.push(0);
        while let Some(c) = stack.pop() {
            let cell = &hot[c as usize];
            if cell.internal {
                for q in (0..4).rev() {
                    if cell.child[q] >= 0 {
                        stack.push(cell.child[q]);
                    }
                }
            } else if cell.mass != 0.0 {
                let mut j = cell.head;
                while j >= 0 {
                    order.push(j as u32);
                    j = t.next[j as usize];
                }
            }
        }
    }
    // Two nodes closer than this push as if this far apart, so nothing explodes.
    let near2 = 1.0f64;
    for &i in order.iter() {
        let i = i as usize;
        let xi = xs[i];
        let yi = ys[i];
        let mut ax = 0.0f64;
        let mut ay = 0.0f64;
        stack.clear();
        stack.push(0);
        while let Some(c) = stack.pop() {
            let cell = &hot[c as usize];
            let m = cell.mass;
            if m == 0.0 {
                continue;
            }
            if cell.internal {
                let dx = xi - cell.cx;
                let dy = yi - cell.cy;
                let d2 = dx * dx + dy * dy;
                if theta2 > 0.0 && cell.w2 < theta2 * d2 {
                    // Far enough: the whole cell pushes as one body.
                    let l = if d2 < near2 {
                        let s = (near2 * d2).sqrt();
                        if s == 0.0 || s.is_nan() {
                            near2
                        } else {
                            s
                        }
                    } else {
                        d2
                    };
                    ax += (dx * strength * m) / l;
                    ay += (dy * strength * m) / l;
                    continue;
                }
                for q in 0..4 {
                    let k = cell.child[q];
                    if k >= 0 {
                        stack.push(k);
                    }
                }
                continue;
            }
            let mut j = cell.head;
            while j >= 0 {
                let ju = j as usize;
                if ju != i {
                    let mut dx = xi - xs[ju];
                    let mut dy = yi - ys[ju];
                    if dx == 0.0 && dy == 0.0 {
                        dx = (jiggle.next() - 0.5) * 1e-3;
                        dy = (jiggle.next() - 0.5) * 1e-3;
                    }
                    let mut d2 = dx * dx + dy * dy;
                    if d2 < near2 {
                        d2 = (near2 * d2).sqrt();
                    }
                    ax += (dx * strength) / d2;
                    ay += (dy * strength) / d2;
                }
                j = t.next[ju];
            }
        }
        fx[i] += ax;
        fy[i] += ay;
    }
    t.stack = stack;
    t.hot = hot;
    t.order = order;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn exact(xs: &[f64], ys: &[f64], strength: f64) -> (Vec<f64>, Vec<f64>) {
        let n = xs.len();
        let (mut fx, mut fy) = (vec![0.0; n], vec![0.0; n]);
        for i in 0..n {
            for j in 0..n {
                if i == j {
                    continue;
                }
                let (dx, dy) = (xs[i] - xs[j], ys[i] - ys[j]);
                let mut d2 = dx * dx + dy * dy;
                if d2 < 1.0 {
                    d2 = d2.sqrt();
                }
                fx[i] += dx * strength / d2;
                fy[i] += dy * strength / d2;
            }
        }
        (fx, fy)
    }

    fn points(n: usize) -> (Vec<f64>, Vec<f64>) {
        let mut r = Mulberry32::new(9);
        ((0..n).map(|_| r.next() * 1000.0).collect(), (0..n).map(|_| r.next() * 1000.0).collect())
    }

    #[test]
    fn theta_zero_is_the_exact_sum() {
        let (xs, ys) = points(200);
        let (ex, ey) = exact(&xs, &ys, 300.0);
        let (mut fx, mut fy) = (vec![0.0; 200], vec![0.0; 200]);
        repulsion(&xs, &ys, 200, 300.0, 0.0, &mut fx, &mut fy, &mut QuadTree::default(), &mut Mulberry32::new(1));
        for i in 0..200 {
            assert!((fx[i] - ex[i]).abs() < 1e-9 * (1.0 + ex[i].abs()), "{i}: {} vs {}", fx[i], ex[i]);
            assert!((fy[i] - ey[i]).abs() < 1e-9 * (1.0 + ey[i].abs()));
        }
    }

    #[test]
    fn barnes_hut_stays_close_to_the_exact_sum() {
        let (xs, ys) = points(500);
        let (ex, ey) = exact(&xs, &ys, 300.0);
        let (mut fx, mut fy) = (vec![0.0; 500], vec![0.0; 500]);
        repulsion(&xs, &ys, 500, 300.0, 0.9, &mut fx, &mut fy, &mut QuadTree::default(), &mut Mulberry32::new(1));
        let err: f64 = (0..500).map(|i| ((fx[i] - ex[i]).powi(2) + (fy[i] - ey[i]).powi(2)).sqrt()).sum::<f64>();
        let mag: f64 = (0..500).map(|i| (ex[i].powi(2) + ey[i].powi(2)).sqrt()).sum::<f64>();
        assert!(err / mag < 0.1, "relative error {}", err / mag);
    }

    #[test]
    fn points_on_one_spot_share_a_leaf_and_the_tree_stays_shallow() {
        let xs = vec![5.0; 100];
        let ys = vec![5.0; 100];
        let mut t = QuadTree::default();
        t.build(&xs, &ys, 100);
        assert_eq!(t.count(), 1);
        assert_eq!(t.mass[0], 100.0);
    }
}
