//! The content relations' own tests (the differential ones, against
//! `src/shared/kbcontent.ts`, are in `src/bun/kbcontent.native.test.ts`).

use crate::kbtext::*;

fn rel(pages: &[(&str, &str)], linked: (&[u32], &[u32])) -> Relations {
    let titles: Vec<&str> = pages.iter().map(|p| p.0).collect();
    let title_texts: Vec<Vec<&str>> = pages.iter().map(|p| vec![p.0]).collect();
    let bodies: Vec<Vec<&str>> = pages.iter().map(|p| vec![p.1]).collect();
    text_relations(&titles, &title_texts, &bodies, linked).0
}

#[test]
fn ln_det_is_the_logarithm() {
    for x in [1.0, 1.5, 2.0, 3.0, 10.0, 0.25, 12345.678, 1e-6, 2.5e9] {
        let got = ln_det(x);
        assert!((got - f64::ln(x)).abs() < 1e-12, "{x}: {got} vs {}", f64::ln(x));
    }
    assert_eq!(ln_det(1.0), 0.0);
}

#[test]
fn terms_leave_out_stop_words_numbers_and_short_words() {
    assert!(is_term("garden"));
    assert!(!is_term("the"));
    assert!(!is_term("și"));
    assert!(!is_term("und"));
    assert!(!is_term("ab"));
    assert!(!is_term("2024"));
    assert!(is_term("x86"));
    assert!(!is_term(&"a".repeat(41)));
}

#[test]
fn pages_that_share_rare_words_are_related() {
    let pages = [
        ("Tomatoes", "Growing tomatoes needs compost, mulch and steady watering in the greenhouse."),
        ("Peppers", "Peppers like compost and mulch; the greenhouse keeps them warm with steady watering."),
        ("Taxes", "File the quarterly taxes before the deadline; keep the receipts and invoices."),
        ("Invoices", "Invoices and receipts go to the accountant before the quarterly deadline."),
        ("Lonely", "Nothing here is shared with anything else at all whatsoever."),
    ];
    let r = rel(&pages, (&[], &[]));
    let of = |p: u32| r.rel_from.iter().zip(r.rel_to.iter()).filter(|(&f, _)| f == p).map(|(_, &t)| t).collect::<Vec<_>>();
    assert_eq!(of(0), vec![1]);
    assert_eq!(of(1), vec![0]);
    assert_eq!(of(2), vec![3]);
    assert_eq!(of(3), vec![2]);
    assert!(of(4).is_empty());
    // Symmetric scores.
    let score = |a: u32, b: u32| r.rel_from.iter().zip(r.rel_to.iter()).position(|(&f, &t)| f == a && t == b).map(|i| r.rel_score[i]);
    assert_eq!(score(0, 1), score(1, 0));
    assert!(score(0, 1).unwrap() as u64 >= MIN_SCORE);
}

#[test]
fn linked_pages_are_not_related_again() {
    let pages = [("Alpha", "compost mulch greenhouse watering"), ("Beta", "compost mulch greenhouse watering")];
    assert_eq!(rel(&pages, (&[], &[])).rel_from.len(), 2);
    assert!(rel(&pages, (&[1], &[0])).rel_from.is_empty());
}

#[test]
fn a_title_named_in_text_is_an_unlinked_mention() {
    let pages = [
        ("Project Falcon", "The plan for the launch."),
        ("Weekly notes", "We talked about project falcon twice: Project Falcon is late."),
        ("Falcon", "A bird."),
        ("Other", "Nothing about it, only projects and falcons."),
    ];
    let r = rel(&pages, (&[], &[]));
    let found: Vec<(u32, u32, u32)> = (0..r.men_from.len()).map(|i| (r.men_from[i], r.men_to[i], r.men_count[i])).collect();
    // "Weekly notes" names "Project Falcon" twice and "Falcon" twice; a title is not text; "falcons" is another word.
    assert_eq!(found, vec![(1, 0, 2), (1, 2, 2)]);
    // Already linked: left out.
    let r = rel(&pages, (&[0], &[1]));
    let found: Vec<(u32, u32)> = (0..r.men_from.len()).map(|i| (r.men_from[i], r.men_to[i])).collect();
    assert_eq!(found, vec![(1, 2)]);
}

#[test]
fn titles_too_common_or_empty_are_not_looked_for() {
    assert!(title_words("Untitled page").is_none());
    assert!(title_words("The").is_none());
    assert!(title_words("a b c d e f g h i").is_none());
    assert_eq!(title_words("Project Falcon"), Some(vec!["project".to_owned(), "falcon".to_owned()]));
    let pages = [("Overview", "x"), ("Overview", "y"), ("Overview", "z"), ("Overview", "w"), ("Notes", "see the overview")];
    assert!(rel(&pages, (&[], &[])).men_from.is_empty());
}

#[test]
fn reasons_are_the_shared_key_terms() {
    let pages = [("Tomatoes", "compost mulch greenhouse watering tomatoes"), ("Peppers", "compost mulch greenhouse watering peppers")];
    let (r, vocab) = text_relations(&["Tomatoes", "Peppers"], &[vec!["Tomatoes"], vec!["Peppers"]], &[vec![pages[0].1], vec![pages[1].1]], (&[], &[]));
    let mut reasons = r.reasons(0, 1, &vocab);
    reasons.sort();
    assert_eq!(reasons, vec!["compost", "greenhouse", "mulch", "watering"]);
}
