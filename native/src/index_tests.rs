//! Unit tests of the indexer (`cargo test`); the Bun tests
//! (src/bun/native.test.ts) hold it to the TypeScript version as well.
use super::*;

fn cut(text: &str) -> Vec<String> {
    let mut scratch = Vec::new();
    let mut out = Vec::new();
    each_word(text, &mut scratch, |word| out.push(word.to_owned()));
    out
}

#[test]
fn ascii_words_are_lower_cased_and_split_on_anything_else() {
    assert_eq!(cut("Hello, World! hello_there x86_64 v2.0"), ["hello", "world", "hello_there", "x86_64", "v2", "0"]);
    assert_eq!(cut(""), Vec::<String>::new());
    assert_eq!(cut("  ,.;  "), Vec::<String>::new());
    assert_eq!(cut("__"), ["__"]);
}

#[test]
fn unicode_words_follow_javascript_lower_casing() {
    // Final sigma, as toLowerCase gives it.
    assert_eq!(cut("ΟΔΟΣ"), ["οδος"]);
    assert_eq!(cut("Straße"), ["straße"]);
    // İ lower-cases to i + a combining dot, which is not a letter: two words.
    assert_eq!(cut("İstanbul"), ["i", "stanbul"]);
    assert_eq!(cut("café NAÏVE"), ["café", "naïve"]);
    assert_eq!(cut("日本語 テキスト"), ["日本語", "テキスト"]);
    assert_eq!(cut("party🎉time"), ["party", "time"]);
    assert_eq!(cut("٣٤٥ Ⅻ ½"), ["٣٤٥", "ⅻ", "½"]);
}

#[test]
fn packing_sorts_words_and_units_and_drops_repeats() {
    let mut pairs = vec![(5u64 << 32) | 1, (2 << 32) | 0, (5 << 32) | 0, (5 << 32) | 1, (2 << 32) | 0];
    let (words, starts, postings) = pack_vecs(&mut pairs);
    assert_eq!(words, [2, 5]);
    assert_eq!(starts, [0, 1, 3]);
    assert_eq!(postings, [0, 0, 1]);
    let (words, starts, postings) = pack_vecs(&mut Vec::new());
    assert!(words.is_empty() && postings.is_empty());
    assert_eq!(starts, [0]);
}

#[test]
fn a_note_cut_alone_keeps_first_seen_order_and_every_unit() {
    let note = cut_note(&["b a b".to_owned(), "".to_owned(), "a c".to_owned()]);
    assert_eq!(note.words, ["b", "a", "c"]);
    let units: Vec<u64> = note.pairs.iter().map(|pair| pair & 0xffff_ffff).collect();
    assert_eq!(units, [0, 0, 0, 2, 2]);
}

#[test]
fn the_table_gives_each_word_one_id_for_good() {
    let mut table = Table { ids: HashMap::default(), words: Vec::new() };
    let a = table.intern("alpha");
    let b = table.intern("beta");
    assert_eq!(table.intern("alpha"), a);
    assert_ne!(a, b);
    assert_eq!(&*table.words[b as usize], "beta");
}
