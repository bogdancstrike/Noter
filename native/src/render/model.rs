//! The document as the renderer reads it: `NoterDoc` (src/shared/types.ts)
//! from JSON, the fields the markup needs and nothing else (the rest is
//! skipped while parsing).
//!
//! Block kinds whose drawing stays in TypeScript arrive already drawn, as
//! a `pre` block: Bun's side (src/bun/sitebuild.ts `nativeNote`) replaces
//! each with `{ kind: "pre", id, of, html, htmlL?, sum, title }`.

use serde::{Deserialize, Deserializer};

/// A number, or `null` (what `JSON.stringify` makes of NaN and ±Infinity) as NaN.
fn num<'de, D: Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
    Ok(Option::<f64>::deserialize(d)?.unwrap_or(f64::NAN))
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Doc {
    pub title: String,
    pub pages: Vec<Page>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Page {
    pub id: String,
    pub title: String,
    pub role: String,
    pub orientation: String,
    /// `page.level ?? 0`.
    pub level: Option<f64>,
    pub blocks: Vec<Block>,
}

impl Page {
    pub fn level(&self) -> f64 {
        self.level.unwrap_or(0.0)
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct ListItem {
    pub html: String,
    #[serde(deserialize_with = "num")]
    pub indent: f64,
    pub done: bool,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Cell {
    pub html: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct TableRow {
    pub cells: Vec<Cell>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct CoverField {
    pub label: String,
    pub value: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct ContentsEntry {
    pub number: String,
    pub text: String,
    #[serde(deserialize_with = "num")]
    pub level: f64,
    pub page: String,
    pub target: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct TimelineBar {
    pub label: String,
    #[serde(deserialize_with = "num")]
    pub from: f64,
    #[serde(deserialize_with = "num")]
    pub to: f64,
    pub color: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct TimelineRow {
    pub label: String,
    pub bars: Vec<TimelineBar>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct KanbanColumn {
    pub id: String,
    pub title: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Subtask {
    pub done: bool,
    pub children: Vec<Subtask>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct KanbanCard {
    pub title: String,
    pub column: String,
    pub deadline: Option<String>,
    pub subtasks: Vec<Subtask>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Block {
    Heading {
        #[serde(default)]
        id: String,
        #[serde(default, deserialize_with = "num")]
        level: f64,
        #[serde(default)]
        html: String,
    },
    Paragraph {
        #[serde(default)]
        id: String,
        #[serde(default)]
        html: String,
    },
    List {
        #[serde(default)]
        id: String,
        #[serde(default)]
        style: String,
        #[serde(default)]
        items: Vec<ListItem>,
    },
    Table {
        #[serde(default)]
        id: String,
        #[serde(default)]
        header: bool,
        #[serde(default)]
        style: String,
        #[serde(default)]
        rows: Vec<TableRow>,
    },
    Quote {
        #[serde(default)]
        id: String,
        #[serde(default)]
        html: String,
        #[serde(default)]
        cite: String,
    },
    /// Code in a language with no grammar (the others arrive drawn, as `pre`).
    Code {
        #[serde(default)]
        id: String,
        #[serde(default)]
        text: String,
        #[serde(default)]
        language: String,
    },
    Divider {
        #[serde(default)]
        id: String,
    },
    Cover {
        #[serde(default)]
        id: String,
        #[serde(default)]
        title: String,
        #[serde(default)]
        subtitle: String,
        #[serde(default)]
        fields: Vec<CoverField>,
        #[serde(default)]
        stripe: String,
    },
    Contents {
        #[serde(default)]
        id: String,
        #[serde(default)]
        title: String,
        #[serde(default)]
        entries: Vec<ContentsEntry>,
    },
    Timeline {
        #[serde(default)]
        id: String,
        #[serde(default)]
        columns: Vec<String>,
        #[serde(default)]
        marker: Option<f64>,
        #[serde(default)]
        rows: Vec<TimelineRow>,
        #[serde(default, rename = "labelWidth", deserialize_with = "num")]
        label_width: f64,
    },
    Image {
        #[serde(default)]
        id: String,
        #[serde(default)]
        src: String,
        #[serde(default)]
        alt: String,
        #[serde(default)]
        caption: String,
        #[serde(default, deserialize_with = "num")]
        width: f64,
        #[serde(default)]
        align: String,
        #[serde(default, deserialize_with = "num")]
        radius: f64,
        #[serde(default)]
        border: bool,
    },
    Embed {
        #[serde(default)]
        id: String,
        #[serde(default, rename = "pageId")]
        page_id: Option<String>,
        #[serde(default, rename = "blockId")]
        block_id: Option<String>,
    },
    Board {
        #[serde(default)]
        id: String,
        #[serde(default)]
        title: String,
        #[serde(default)]
        columns: Vec<KanbanColumn>,
        #[serde(default)]
        cards: Vec<KanbanCard>,
    },
    /// Drawn by TypeScript: diagrams, sequences, plans, canvases, graphs,
    /// analytics, bases and highlighted code.
    Pre {
        #[serde(default)]
        id: String,
        /// The block's own kind.
        #[serde(default)]
        of: String,
        /// Its markup on a portrait page (and any page, when `html_l` is absent).
        #[serde(default)]
        html: String,
        /// Its markup on a landscape page, where that differs (project plans).
        #[serde(default, rename = "htmlL")]
        html_l: Option<String>,
        /// `blockSummary(block)`.
        #[serde(default)]
        sum: String,
        /// A base's title (an embed of a base is labelled with it).
        #[serde(default)]
        title: String,
    },
    #[serde(other)]
    Unknown,
}

impl Block {
    pub fn id(&self) -> &str {
        match self {
            Block::Heading { id, .. }
            | Block::Paragraph { id, .. }
            | Block::List { id, .. }
            | Block::Table { id, .. }
            | Block::Quote { id, .. }
            | Block::Code { id, .. }
            | Block::Divider { id }
            | Block::Cover { id, .. }
            | Block::Contents { id, .. }
            | Block::Timeline { id, .. }
            | Block::Image { id, .. }
            | Block::Embed { id, .. }
            | Block::Board { id, .. }
            | Block::Pre { id, .. } => id,
            Block::Unknown => "",
        }
    }

    /// The kind as the document names it.
    pub fn kind(&self) -> &str {
        match self {
            Block::Heading { .. } => "heading",
            Block::Paragraph { .. } => "paragraph",
            Block::List { .. } => "list",
            Block::Table { .. } => "table",
            Block::Quote { .. } => "quote",
            Block::Code { .. } => "code",
            Block::Divider { .. } => "divider",
            Block::Cover { .. } => "cover",
            Block::Contents { .. } => "contents",
            Block::Timeline { .. } => "timeline",
            Block::Image { .. } => "image",
            Block::Embed { .. } => "embed",
            Block::Board { .. } => "board",
            Block::Pre { of, .. } => of,
            Block::Unknown => "",
        }
    }
}
