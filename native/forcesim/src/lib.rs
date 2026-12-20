//! The graph's physics (`src/shared/forcesim.ts`), in Rust for
//! WebAssembly: one tick of a d3-force–style layout with Barnes-Hut
//! repulsion. Every step is the script's, in the same order, on the same
//! f64 values (no fused multiply-adds, `sqrt` correctly rounded on both
//! sides, the same seeded mulberry32 for jiggling coincident nodes), so
//! a run gives the script's positions to the bit; the differential test
//! (`src/shared/forcesimwasm.test.ts`) checks it.
//!
//! The view owns the parameters and `alpha`; it passes them to each
//! tick. Arrays live in this module's memory and the view reads and
//! writes them in place (`sim_array`): positions, velocities, the
//! "held" flags, and the links' rest lengths, strengths and biases,
//! which the view computes (as the script does) when it makes a sim.
//!
//! No std allocator tricks, no dependencies: `sim_new` / `sim_free`
//! allocate with Vec.

pub mod quadtree;
pub mod sim;

pub use sim::Sim;

/* ---- the C ABI the view calls (wasm32 exports) ---- */

/// A new simulation of `n` nodes and `m` links, seeded.
#[no_mangle]
pub extern "C" fn sim_new(n: u32, m: u32, seed: u32) -> *mut Sim {
    Box::into_raw(Box::new(Sim::new(n as usize, m as usize, seed)))
}

/// Frees a simulation.
///
/// # Safety
/// `sim` must come from `sim_new` and not have been freed.
#[no_mangle]
pub unsafe extern "C" fn sim_free(sim: *mut Sim) {
    if !sim.is_null() {
        drop(Box::from_raw(sim));
    }
}

/// Where one of the simulation's arrays starts: 0 x, 1 y, 2 vx, 3 vy
/// (f64 × n), 4 fixed (u8 × n), 5 link sources, 6 link targets
/// (i32 × m), 7 rest lengths, 8 strengths, 9 biases (f64 × m).
///
/// # Safety
/// `sim` must be live.
#[no_mangle]
pub unsafe extern "C" fn sim_array(sim: *mut Sim, which: u32) -> usize {
    let s = &mut *sim;
    match which {
        0 => s.x.as_mut_ptr() as usize,
        1 => s.y.as_mut_ptr() as usize,
        2 => s.vx.as_mut_ptr() as usize,
        3 => s.vy.as_mut_ptr() as usize,
        4 => s.fixed.as_mut_ptr() as usize,
        5 => s.ls.as_mut_ptr() as usize,
        6 => s.lt.as_mut_ptr() as usize,
        7 => s.lrest.as_mut_ptr() as usize,
        8 => s.lstrength.as_mut_ptr() as usize,
        9 => s.lbias.as_mut_ptr() as usize,
        _ => 0,
    }
}

/// One tick at `alpha` (already cooled by the caller).
///
/// # Safety
/// `sim` must be live.
#[no_mangle]
pub unsafe extern "C" fn sim_tick(sim: *mut Sim, alpha: f64, centre: f64, repel: f64, link: f64, distance: f64, theta: f64, velocity_decay: f64) {
    (*sim).tick(alpha, centre, repel, link, distance, theta, velocity_decay);
}

/// The generator's state (so a script sim can take over where this one stopped).
///
/// # Safety
/// `sim` must be live.
#[no_mangle]
pub unsafe extern "C" fn sim_seed_state(sim: *mut Sim) -> u32 {
    (*sim).random.state
}
