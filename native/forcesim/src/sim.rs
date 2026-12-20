//! The simulation: `ForceSim.tick` of `src/shared/forcesim.ts`.

use crate::quadtree::{repulsion, QuadTree};

/// mulberry32, as `seededRandom` in forcesim.ts (Math.imul is a wrapping i32 multiply).
pub struct Mulberry32 {
    pub state: u32,
}

impl Mulberry32 {
    pub fn new(seed: u32) -> Self {
        Mulberry32 { state: seed }
    }
    #[inline]
    pub fn next(&mut self) -> f64 {
        self.state = self.state.wrapping_add(0x6d2b79f5);
        let mut t = self.state;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
}

/// Scales the 0–20 repel slider to d3 many-body strength.
const REPEL_SCALE: f64 = 30.0;
/// Scales the 0–1 centre slider to a per-tick pull.
const CENTRE_SCALE: f64 = 0.1;

pub struct Sim {
    pub n: usize,
    pub x: Vec<f64>,
    pub y: Vec<f64>,
    pub vx: Vec<f64>,
    pub vy: Vec<f64>,
    pub fixed: Vec<u8>,
    pub ls: Vec<i32>,
    pub lt: Vec<i32>,
    pub lrest: Vec<f64>,
    pub lstrength: Vec<f64>,
    pub lbias: Vec<f64>,
    fx: Vec<f64>,
    fy: Vec<f64>,
    tree: QuadTree,
    pub random: Mulberry32,
}

impl Sim {
    pub fn new(n: usize, m: usize, seed: u32) -> Self {
        let mut tree = QuadTree::default();
        tree.reserve(2 * n + 64);
        Sim {
            n,
            x: vec![0.0; n],
            y: vec![0.0; n],
            vx: vec![0.0; n],
            vy: vec![0.0; n],
            fixed: vec![0; n],
            ls: vec![0; m],
            lt: vec![0; m],
            lrest: vec![0.0; m],
            lstrength: vec![0.0; m],
            lbias: vec![0.0; m],
            fx: vec![0.0; n],
            fy: vec![0.0; n],
            tree,
            random: Mulberry32::new(seed),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn tick(&mut self, alpha: f64, centre: f64, repel: f64, link: f64, distance: f64, theta: f64, velocity_decay: f64) {
        let n = self.n;
        // Links first (d3 order), from where the ends are about to be.
        if link > 0.0 {
            let (x, y, vx, vy) = (&self.x, &self.y, &mut self.vx, &mut self.vy);
            for k in 0..self.ls.len() {
                let s = self.ls[k] as usize;
                let t = self.lt[k] as usize;
                let mut dx = x[t] + vx[t] - x[s] - vx[s];
                let mut dy = y[t] + vy[t] - y[s] - vy[s];
                if dx == 0.0 && dy == 0.0 {
                    dx = (self.random.next() - 0.5) * 1e-3;
                    dy = (self.random.next() - 0.5) * 1e-3;
                }
                let d = (dx * dx + dy * dy).sqrt();
                let pull = ((d - distance * self.lrest[k]) / d) * alpha * link * self.lstrength[k];
                dx *= pull;
                dy *= pull;
                let b = self.lbias[k];
                vx[t] -= dx * b;
                vy[t] -= dy * b;
                vx[s] += dx * (1.0 - b);
                vy[s] += dy * (1.0 - b);
            }
        }

        // Repulsion, Barnes-Hut.
        self.fx.fill(0.0);
        self.fy.fill(0.0);
        if repel > 0.0 && n > 1 {
            repulsion(&self.x, &self.y, n, repel * REPEL_SCALE, theta, &mut self.fx, &mut self.fy, &mut self.tree, &mut self.random);
        }

        let pull = centre * CENTRE_SCALE;
        for i in 0..n {
            if self.fixed[i] != 0 {
                self.vx[i] = 0.0;
                self.vy[i] = 0.0;
                continue;
            }
            self.vx[i] += self.fx[i] * alpha - self.x[i] * pull * alpha;
            self.vy[i] += self.fy[i] * alpha - self.y[i] * pull * alpha;
            self.vx[i] *= 1.0 - velocity_decay;
            self.vy[i] *= 1.0 - velocity_decay;
            self.x[i] += self.vx[i];
            self.y[i] += self.vy[i];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mulberry32_matches_the_script() {
        // seededRandom(1) in forcesim.ts: the first three values.
        let mut r = Mulberry32::new(1);
        let got: Vec<f64> = (0..3).map(|_| r.next()).collect();
        assert_eq!(got, vec![0.6270739405881613, 0.002735721180215478, 0.5274470399599522]);
    }

    fn ring(n: usize) -> Sim {
        let mut s = Sim::new(n, n, 1);
        for i in 0..n {
            let a = i as f64 * 0.7;
            s.x[i] = 10.0 * (0.5 + i as f64).sqrt() * a.cos();
            s.y[i] = 10.0 * (0.5 + i as f64).sqrt() * a.sin();
            s.ls[i] = i as i32;
            s.lt[i] = ((i + 1) % n) as i32;
            s.lrest[i] = 1.0;
            s.lstrength[i] = 0.5;
            s.lbias[i] = 0.5;
        }
        s
    }

    #[test]
    fn a_ring_cools_and_stays_finite_and_centred() {
        let mut s = ring(64);
        let mut alpha = 1.0;
        let decay = 1.0 - 0.001f64.powf(1.0 / 300.0);
        for _ in 0..300 {
            alpha += (0.0 - alpha) * decay;
            s.tick(alpha, 0.5, 10.0, 1.0, 100.0, 0.9, 0.4);
        }
        assert!(s.x.iter().chain(s.y.iter()).all(|v| v.is_finite()));
        let cx: f64 = s.x.iter().sum::<f64>() / 64.0;
        let cy: f64 = s.y.iter().sum::<f64>() / 64.0;
        assert!(cx.abs() < 5.0 && cy.abs() < 5.0, "centre {cx} {cy}");
        let e: f64 = s.vx.iter().zip(&s.vy).map(|(a, b)| a * a + b * b).sum();
        assert!(e < 1.0, "energy {e}");
    }

    #[test]
    fn a_held_node_does_not_move() {
        let mut s = ring(10);
        s.fixed[3] = 1;
        let (x, y) = (s.x[3], s.y[3]);
        for _ in 0..20 {
            s.tick(0.5, 0.5, 10.0, 1.0, 100.0, 0.9, 0.4);
        }
        assert_eq!((s.x[3], s.y[3]), (x, y));
        assert_ne!(s.x[4], ring(10).x[4]);
    }

    #[test]
    fn coincident_nodes_are_split_by_the_seeded_generator() {
        let mut a = Sim::new(3, 0, 5);
        let mut b = Sim::new(3, 0, 5);
        for _ in 0..5 {
            a.tick(0.5, 0.5, 10.0, 1.0, 100.0, 0.9, 0.4);
            b.tick(0.5, 0.5, 10.0, 1.0, 100.0, 0.9, 0.4);
        }
        assert_eq!(a.x, b.x);
        assert!(a.x[0] != a.x[1] || a.y[0] != a.y[1]);
    }
}
