//! Unit tests of the word cutting (`each_word`), which must cut as
//! `src/shared/search.ts` does in the view.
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
