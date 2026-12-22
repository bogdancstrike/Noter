//! The window-wide settings in ~/Noter/preferences.json, checked field by
//! field as `normalizeSettings`, `normalizeLook`
//! (shared/personalize.ts) and `normalizePresets` (shared/exportpresets.ts)
//! check them, and written back key for key as `JSON.stringify` writes
//! them. The allowed values come from constants.json, generated from the
//! TypeScript (scripts/gen-rpc-constants.ts).

use super::jsfs::{is_absolute, js_round, slashed, slice_units};
use serde::ser::{SerializeMap, Serializer};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::OnceLock;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Constants {
    pub theme_preferences: Vec<String>,
    pub scheme_ids: Vec<String>,
    pub page_dark_ids: Vec<String>,
    pub page_light_ids: Vec<String>,
    pub fonts: Vec<String>,
    pub default_look: Look,
    pub theme_ids: Vec<String>,
    pub preset_formats: Vec<String>,
    pub export_fonts: Vec<String>,
    pub theme_bases: std::collections::BTreeMap<String, Preset>,
    pub builtin_presets: Vec<Preset>,
    pub default_preset_id: String,
    pub logo_max_chars: usize,
    pub project_extensions: Vec<String>,
    pub file_ext: String,
    pub noter_ext: String,
}

pub const CONSTANTS_JSON: &str = include_str!("constants.json");

pub fn constants() -> &'static Constants {
    static C: OnceLock<Constants> = OnceLock::new();
    C.get_or_init(|| serde_json::from_str(CONSTANTS_JSON).expect("constants.json reads"))
}

/// A number as JavaScript writes it in JSON: whole numbers without a fraction.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(transparent)]
pub struct JsNum(pub f64);

impl Serialize for JsNum {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let x = self.0;
        if x.fract() == 0.0 && x.abs() < 9.007_199_254_740_992e15 {
            s.serialize_i64(x as i64)
        } else {
            s.serialize_f64(x)
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    pub accent: String,
    pub scheme: String,
    pub ui_font: String,
    pub page_font: String,
    pub page_size: JsNum,
    pub line_height: JsNum,
    pub corners: String,
    pub density: String,
    pub page_dark: String,
    pub page_light: String,
    pub highlight: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Margins {
    pub top: JsNum,
    pub right: JsNum,
    pub bottom: JsNum,
    pub left: JsNum,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Fonts {
    pub heading: String,
    pub body: String,
    pub size: JsNum,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Cover {
    pub enabled: bool,
    pub title: String,
    pub subtitle: String,
    pub author: String,
    pub date: String,
    pub logo: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Slots {
    pub left: String,
    pub centre: String,
    pub right: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub format: String,
    pub theme: String,
    pub paper: String,
    pub orientation: String,
    pub margins: Margins,
    pub fonts: Fonts,
    pub accent: String,
    pub cover: Cover,
    pub header: Slots,
    pub footer: Slots,
    pub toc: bool,
    pub numbered_headings: bool,
    pub page_break_before: String,
    pub include_comments: bool,
    pub watermark: String,
}

/// `AppSettings`. `fresh` remembers whether it is `DEFAULT_SETTINGS` (a
/// first start), whose keys JavaScript writes in another order than
/// `normalizeSettings` makes them.
#[derive(Debug, Clone, PartialEq)]
pub struct Settings {
    pub theme: String,
    pub default_template: String,
    pub ui_zoom: JsNum,
    pub page_width: String,
    pub default_page_template: String,
    pub hidden_templates: Vec<String>,
    pub drafts: bool,
    pub reopen_session: bool,
    pub vault_folder: String,
    pub look: Look,
    pub author_name: String,
    pub print_comments: bool,
    pub export_presets: Vec<Preset>,
    pub default_preset: String,
    pub fresh: bool,
}

impl Serialize for Settings {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut map = s.serialize_map(Some(14))?;
        if self.fresh {
            // DEFAULT_SETTINGS' own order (src/mainview/settings.ts).
            map.serialize_entry("look", &self.look)?;
            map.serialize_entry("theme", &self.theme)?;
            map.serialize_entry("defaultTemplate", &self.default_template)?;
            map.serialize_entry("uiZoom", &self.ui_zoom)?;
            map.serialize_entry("pageWidth", &self.page_width)?;
            map.serialize_entry("vaultFolder", &self.vault_folder)?;
            map.serialize_entry("defaultPageTemplate", &self.default_page_template)?;
            map.serialize_entry("hiddenTemplates", &self.hidden_templates)?;
            map.serialize_entry("drafts", &self.drafts)?;
            map.serialize_entry("reopenSession", &self.reopen_session)?;
            map.serialize_entry("authorName", &self.author_name)?;
            map.serialize_entry("printComments", &self.print_comments)?;
        } else {
            map.serialize_entry("theme", &self.theme)?;
            map.serialize_entry("defaultTemplate", &self.default_template)?;
            map.serialize_entry("uiZoom", &self.ui_zoom)?;
            map.serialize_entry("pageWidth", &self.page_width)?;
            map.serialize_entry("defaultPageTemplate", &self.default_page_template)?;
            map.serialize_entry("hiddenTemplates", &self.hidden_templates)?;
            map.serialize_entry("drafts", &self.drafts)?;
            map.serialize_entry("reopenSession", &self.reopen_session)?;
            map.serialize_entry("vaultFolder", &self.vault_folder)?;
            map.serialize_entry("look", &self.look)?;
            map.serialize_entry("authorName", &self.author_name)?;
            map.serialize_entry("printComments", &self.print_comments)?;
        }
        map.serialize_entry("exportPresets", &self.export_presets)?;
        map.serialize_entry("defaultPreset", &self.default_preset)?;
        map.end()
    }
}

/// `DEFAULT_SETTINGS`.
pub fn default_settings(root_dir: &str, author: &str) -> Settings {
    let c = constants();
    Settings {
        theme: "system".into(),
        default_template: "blank".into(),
        ui_zoom: JsNum(1.0),
        page_width: "full".into(),
        default_page_template: "blank".into(),
        hidden_templates: vec![],
        drafts: true,
        reopen_session: true,
        vault_folder: root_dir.into(),
        look: c.default_look.clone(),
        author_name: author.into(),
        print_comments: false,
        export_presets: c.builtin_presets.clone(),
        default_preset: c.default_preset_id.clone(),
        fresh: true,
    }
}

/* ---- the checks ---- */

fn string(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str)
}

fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|x| x.is_finite())
}

fn one_of(value: Option<&Value>, allowed: &[String], fallback: &str) -> String {
    match string(value) {
        Some(s) if allowed.iter().any(|a| a == s) => s.into(),
        _ => fallback.into(),
    }
}

fn one_of_str(value: Option<&Value>, allowed: &[&str], fallback: &str) -> String {
    match string(value) {
        Some(s) if allowed.contains(&s) => s.into(),
        _ => fallback.into(),
    }
}

/// `/^#[0-9a-f]{6}$/i`.
fn is_hex(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

fn get<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value.and_then(|v| v.as_object()).and_then(|o| o.get(key))
}

/// `normalizeLook`.
pub fn normalize_look(raw: Option<&Value>) -> Look {
    let c = constants();
    let d = &c.default_look;
    let num = |key: &str, min: f64, max: f64, fallback: JsNum| match number(get(raw, key)) {
        Some(x) => JsNum(js_round(x.max(min).min(max) * 100.0) / 100.0),
        None => fallback,
    };
    let hex = |key: &str| match string(get(raw, key)) {
        Some(s) if is_hex(s) => s.to_ascii_lowercase(),
        _ => String::new(),
    };
    // `pageChoice`: a colour of one's own, or a preset.
    let page = |key: &str, ids: &[String], fallback: &str| match string(get(raw, key)) {
        Some(s) if is_hex(s) => s.to_ascii_lowercase(),
        _ => one_of(get(raw, key), ids, fallback),
    };
    Look {
        accent: hex("accent"),
        scheme: one_of(get(raw, "scheme"), &c.scheme_ids, "default"),
        ui_font: one_of(get(raw, "uiFont"), &c.fonts, "system"),
        page_font: one_of(get(raw, "pageFont"), &c.fonts, "system"),
        page_size: num("pageSize", 13.0, 22.0, d.page_size),
        line_height: num("lineHeight", 1.3, 2.0, d.line_height),
        corners: one_of_str(get(raw, "corners"), &["sharp", "soft", "round"], "soft"),
        density: one_of_str(get(raw, "density"), &["compact", "comfortable", "spacious"], "comfortable"),
        page_dark: page("pageDark", &c.page_dark_ids, &d.page_dark),
        page_light: page("pageLight", &c.page_light_ids, &d.page_light),
        highlight: hex("highlight"),
    }
}

/// exportpresets.ts `str`.
fn str_max(value: Option<&Value>, fallback: &str, max: usize) -> String {
    match string(value) {
        Some(s) => slice_units(s, max),
        None => fallback.into(),
    }
}

/// `/^[\w-]{1,64}$/`.
fn is_preset_id(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `normalizeLogo`.
fn normalize_logo(value: Option<&Value>) -> String {
    let Some(s) = string(value) else { return String::new() };
    if s.encode_utf16().count() > constants().logo_max_chars {
        return String::new();
    }
    let lower = s.get(..30).unwrap_or(s).to_ascii_lowercase();
    let ok = ["png", "jpeg", "gif", "webp", "svg+xml"].iter().any(|kind| {
        let head = format!("data:image/{kind}");
        lower.starts_with(&head) && matches!(lower.as_bytes().get(head.len()), Some(b';') | Some(b','))
    });
    if ok {
        s.into()
    } else {
        String::new()
    }
}

/// `normalizePreset`.
pub fn normalize_preset(raw: Option<&Value>, fallback_id: &str) -> Preset {
    let c = constants();
    let raw = raw.filter(|v| !v.is_null());
    let theme = one_of(get(raw, "theme"), &c.theme_ids, "clean");
    let mut base = c.theme_bases[&theme].clone();
    base.id = fallback_id.into();
    let margins = get(raw, "margins").filter(|v| !v.is_null());
    let fonts = get(raw, "fonts").filter(|v| !v.is_null());
    let cover = get(raw, "cover").filter(|v| !v.is_null());
    let num = |value: Option<&Value>, min: f64, max: f64, fallback: JsNum| match number(value) {
        Some(x) => JsNum(x.max(min).min(max)),
        None => fallback,
    };
    let slots = |value: Option<&Value>, fallback: &Slots| {
        let value = value.filter(|v| !v.is_null());
        Slots {
            left: str_max(get(value, "left"), &fallback.left, 200),
            centre: str_max(get(value, "centre"), &fallback.centre, 200),
            right: str_max(get(value, "right"), &fallback.right, 200),
        }
    };
    let flag = |value: Option<&Value>, fallback: bool| value.and_then(Value::as_bool).unwrap_or(fallback);
    let id = match string(get(raw, "id")) {
        Some(s) if is_preset_id(s) => s.to_string(),
        _ => fallback_id.to_string(),
    };
    let name = crate::js::trim(&str_max(get(raw, "name"), &base.name, 80)).to_string();
    let accent = match string(get(raw, "accent")) {
        Some(s) if is_hex(crate::js::trim(s)) => crate::js::trim(s).to_ascii_lowercase(),
        _ => base.accent.clone(),
    };
    Preset {
        id,
        name: if name.is_empty() { base.name.clone() } else { name },
        format: one_of(get(raw, "format"), &c.preset_formats, &base.format),
        theme: theme.clone(),
        paper: one_of_str(get(raw, "paper"), &["A4", "Letter"], &base.paper),
        orientation: one_of_str(get(raw, "orientation"), &["portrait", "landscape"], &base.orientation),
        margins: Margins {
            top: num(get(margins, "top"), 5.0, 60.0, base.margins.top),
            right: num(get(margins, "right"), 5.0, 60.0, base.margins.right),
            bottom: num(get(margins, "bottom"), 5.0, 60.0, base.margins.bottom),
            left: num(get(margins, "left"), 5.0, 60.0, base.margins.left),
        },
        fonts: Fonts {
            heading: one_of(get(fonts, "heading"), &c.export_fonts, &base.fonts.heading),
            body: one_of(get(fonts, "body"), &c.export_fonts, &base.fonts.body),
            size: num(get(fonts, "size"), 7.0, 16.0, base.fonts.size),
        },
        accent,
        cover: Cover {
            enabled: flag(get(cover, "enabled"), base.cover.enabled),
            title: str_max(get(cover, "title"), "", 200),
            subtitle: str_max(get(cover, "subtitle"), "", 400),
            author: str_max(get(cover, "author"), "", 200),
            date: str_max(get(cover, "date"), "", 40),
            logo: normalize_logo(get(cover, "logo")),
        },
        header: slots(get(raw, "header"), &base.header),
        footer: slots(get(raw, "footer"), &base.footer),
        toc: flag(get(raw, "toc"), base.toc),
        numbered_headings: flag(get(raw, "numberedHeadings"), base.numbered_headings),
        page_break_before: one_of_str(get(raw, "pageBreakBefore"), &["none", "h1", "page"], &base.page_break_before),
        include_comments: get(raw, "includeComments").and_then(Value::as_bool) == Some(true),
        watermark: str_max(get(raw, "watermark"), "", 40),
    }
}

/// `normalizePresets`.
pub fn normalize_presets(raw: Option<&Value>) -> Vec<Preset> {
    let list = match raw.and_then(Value::as_array) {
        Some(list) if !list.is_empty() => list,
        _ => return constants().builtin_presets.clone(),
    };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for (index, entry) in list.iter().take(50).enumerate() {
        let mut preset = normalize_preset(Some(entry), &format!("preset-{}", index + 1));
        let mut id = preset.id.clone();
        let mut n = 2;
        while seen.contains(&id) {
            id = format!("{}-{n}", preset.id);
            n += 1;
        }
        seen.insert(id.clone());
        preset.id = id;
        out.push(preset);
    }
    out
}

/// `normalizeSettings(raw)`: `defaults` gives the vault folder and author name to fall back on.
pub fn normalize_settings(raw: Option<&Value>, defaults: &Settings) -> Settings {
    let c = constants();
    let raw = raw.filter(|v| !v.is_null());
    let nonempty = |key: &str, fallback: &str| match string(get(raw, key)) {
        Some(s) if !s.is_empty() => s.to_string(),
        _ => fallback.to_string(),
    };
    let export_presets = normalize_presets(get(raw, "exportPresets"));
    let default_preset = match string(get(raw, "defaultPreset")) {
        Some(s) if export_presets.iter().any(|p| p.id == s) => s.to_string(),
        _ => export_presets.first().map(|p| p.id.clone()).unwrap_or_else(|| c.default_preset_id.clone()),
    };
    Settings {
        theme: one_of(get(raw, "theme"), &c.theme_preferences, &defaults.theme),
        default_template: nonempty("defaultTemplate", &defaults.default_template),
        ui_zoom: match number(get(raw, "uiZoom")) {
            Some(x) => JsNum((js_round(x * 100.0) / 100.0).max(0.7).min(1.6)),
            None => defaults.ui_zoom,
        },
        page_width: if string(get(raw, "pageWidth")) == Some("paper") { "paper".into() } else { "full".into() },
        default_page_template: nonempty("defaultPageTemplate", &defaults.default_page_template),
        hidden_templates: match get(raw, "hiddenTemplates").and_then(Value::as_array) {
            Some(list) => list.iter().filter_map(Value::as_str).map(String::from).take(200).collect(),
            None => vec![],
        },
        drafts: get(raw, "drafts").and_then(Value::as_bool) != Some(false),
        reopen_session: get(raw, "reopenSession").and_then(Value::as_bool) != Some(false),
        vault_folder: match string(get(raw, "vaultFolder")) {
            Some(s) if is_absolute(crate::js::trim(s)) => slashed(crate::js::trim(s)),
            _ => defaults.vault_folder.clone(),
        },
        look: normalize_look(get(raw, "look")),
        author_name: match string(get(raw, "authorName")).map(crate::js::trim) {
            Some(s) if !s.is_empty() => slice_units(s, 80),
            _ => defaults.author_name.clone(),
        },
        print_comments: get(raw, "printComments").and_then(Value::as_bool) == Some(true),
        export_presets,
        default_preset,
        fresh: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn defaults() -> Settings {
        default_settings("/home/x/Noter", "ada")
    }

    #[test]
    fn a_fresh_install_has_the_built_in_presets() {
        let d = defaults();
        assert_eq!(d.export_presets.len(), constants().theme_ids.len());
        assert_eq!(d.default_preset, "builtin-clean");
        let text = serde_json::to_string(&d).unwrap();
        assert!(text.starts_with("{\"look\":"), "{text}");
        assert!(text.contains("\"uiZoom\":1,"));
    }

    #[test]
    fn every_field_is_checked() {
        let raw = json!({ "theme": "dark", "uiZoom": 3, "pageWidth": "paper", "hiddenTemplates": ["a", 3, "b"], "drafts": false,
            "vaultFolder": if cfg!(windows) { "  c:\\v  " } else { "  /v  " }, "authorName": "  Ada  ", "look": { "accent": "#AABBCC", "pageSize": 30, "corners": "x" },
            "exportPresets": [{ "id": "p", "theme": "academic", "margins": { "top": 1 } }, { "id": "p" }], "defaultPreset": "p-2" });
        let s = normalize_settings(Some(&raw), &defaults());
        assert_eq!(s.theme, "dark");
        assert_eq!(s.ui_zoom, JsNum(1.6));
        assert_eq!(s.hidden_templates, ["a", "b"]);
        assert!(!s.drafts);
        assert_eq!(s.vault_folder, if cfg!(windows) { "C:/v" } else { "/v" });
        assert_eq!(s.author_name, "Ada");
        assert_eq!(s.look.accent, "#aabbcc");
        assert_eq!(s.look.page_size, JsNum(22.0));
        assert_eq!(s.look.corners, "soft");
        assert_eq!(s.export_presets[0].margins.top, JsNum(5.0));
        assert_eq!(s.export_presets[0].name, "Academic");
        assert_eq!(s.export_presets[1].id, "p-2");
        assert_eq!(s.default_preset, "p-2");
        assert!(serde_json::to_string(&s).unwrap().starts_with("{\"theme\":\"dark\""));
    }

    #[test]
    fn the_constants_cover_every_theme() {
        let c = constants();
        for theme in &c.theme_ids {
            assert!(c.theme_bases.contains_key(theme));
        }
    }
}
