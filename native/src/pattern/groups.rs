//! The capture groups of a JavaScript pattern, counted before it is translated: a back-reference
//! may name a group that opens after it. And the flags a group may change.

pub(super) struct Groups {
    /// Each group's name ("" for none), in the order they open.
    names: Vec<String>,
    entered: usize,
}

impl Groups {
    pub(super) fn of(chars: &[char]) -> Groups {
        let mut names = Vec::new();
        let mut in_class = false;
        let mut at = 0;
        while at < chars.len() {
            match chars[at] {
                '\\' => at += 1,
                '[' => in_class = true,
                ']' => in_class = false,
                '(' if !in_class => match chars.get(at + 1..).unwrap_or_default() {
                    ['?', '<', next, ..] if !matches!(next, '=' | '!') => {
                        names.push(chars[at + 3..].iter().take_while(|&&ch| ch != '>').collect());
                    }
                    ['?', ..] => {}
                    _ => names.push(String::new()),
                },
                _ => {}
            }
            at += 1;
        }
        Groups { names, entered: 0 }
    }

    pub(super) fn count(&self) -> usize {
        self.names.len()
    }

    /// The next group's number, as it opens.
    pub(super) fn enter(&mut self) -> usize {
        self.entered += 1;
        self.entered
    }

    /// The numbers of the groups with this name (alternatives may share one).
    pub(super) fn named(&self, name: &str) -> Option<Vec<usize>> {
        let found: Vec<usize> = self.names.iter().enumerate().filter(|(_, known)| *known == name).map(|(at, _)| at + 1).collect();
        (!found.is_empty()).then_some(found)
    }
}

/// What `i`, `s` and `m` are at one place of the pattern (a group may change them: `(?i:…)`).
#[derive(Clone, Copy)]
pub(super) struct Flags {
    pub(super) ignore_case: bool,
    pub(super) dot_all: bool,
    pub(super) multiline: bool,
}

impl Flags {
    /// After a group's `s-i`.
    pub(super) fn changed(mut self, text: &str) -> Option<Flags> {
        let (on, off) = text.split_once('-').unwrap_or((text, ""));
        for (names, value) in [(on, true), (off, false)] {
            for name in names.chars() {
                *match name {
                    'i' => &mut self.ignore_case,
                    's' => &mut self.dot_all,
                    'm' => &mut self.multiline,
                    _ => return None,
                } = value;
            }
        }
        Some(self)
    }
}
