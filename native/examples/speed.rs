// Raw speed of the word loop, without Node-API: `cargo run --release --example speed`.
use std::time::Instant;
fn main() {
    let vocab: Vec<String> = (0..3000).map(|i| format!("term{:x}qa", i)).collect();
    let texts: Vec<String> = (0..420_000).map(|u| (0..25).map(|k| vocab[(u * 7919 + k * k * 17) % vocab.len()].as_str()).collect::<Vec<_>>().join(" ")).collect();
    let mut map: rustc_hash::FxHashMap<Box<str>, u32> = Default::default();
    let t = Instant::now();
    let mut n = 0u64;
    let mut scratch = Vec::new();
    for text in &texts {
        let bytes = text.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            if !(bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') { i += 1; continue; }
            let s = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') { i += 1; }
            scratch.clear(); scratch.extend(bytes[s..i].iter().map(|b| b.to_ascii_lowercase()));
            let w = std::str::from_utf8(&scratch).unwrap();
            let len = map.len() as u32;
            let id = match map.get(w) { Some(&id) => id, None => { map.insert(w.into(), len); len } };
            n += id as u64;
        }
    }
    println!("{} words in {:?} ({:.1} ns/word) {}", 420_000 * 25, t.elapsed(), t.elapsed().as_nanos() as f64 / (420_000.0 * 25.0), n);
}
