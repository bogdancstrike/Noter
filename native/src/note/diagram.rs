//! `normalizeDiagram` and `normalizeSequence` (src/shared/serialize.ts),
//! with the factories they fill (`makeNode`… in shared/diagram.ts,
//! `makeRack` in shared/rack.ts, `makeActor`… in shared/sequence.ts): each
//! element's keys in the factory's order.

use super::js::*;
use super::json::{J, S};
use super::Bail;
use rustc_hash::FxHashSet as HashSet;

const DEVICE_STATUSES: &[&str] = &["default", "normal", "minor", "major", "critical", "warning", "unknown", "admindown", "unmanaged", "unreachable"];
const ZONE_STYLES: &[&str] = &["corner", "titlebar"];
const ZONE_SHAPES: &[&str] = &["rect", "ellipse"];
const ROUTERS: &[&str] = &["straight", "orthogonal", "curve", "zigzag"];
const ARROWS: &[&str] = &["none", "arrow", "open", "dot", "circle", "diamond", "cross", "bar", "one-one", "zero-one", "many", "one-many", "zero-many"];
const LINK_DASHES: &[&str] = &["solid", "dashed", "dotted", "dashdot", "long"];
const CABLES: &[&str] = &["console", "straight", "cross", "fiber_sm", "fiber_mm", "phone", "coax", "serial", "octal", "ioe", "usb"];
const LINK_STATUSES: &[&str] = &["none", "up", "down", "blocking"];
const LINK_MARK_KINDS: &[&str] = &["tag", "glyph", "arrow", "clock", "icon"];
const FIELD_KEYS: &[&str] = &["none", "pk", "fk", "pfk"];
const RACK_DEVICE_KINDS: &[&str] = &["server", "storage", "switch", "patch", "router", "firewall", "ups", "pdu", "monitor", "keyboard", "shelf", "cables", "blank"];
const RACK_LABEL_SIDES: &[&str] = &["right", "left", "none"];
const ALIGNS: &[&str] = &["left", "center", "right"];
const PORTS: &[&str] = &["auto", "top", "right", "bottom", "left"];
const ICON_PLACEMENTS: &[&str] = &["top", "left", "background", "only"];
const ACTOR_KINDS: &[&str] = &["participant", "actor", "boundary", "control", "entity", "database"];
const MESSAGE_KINDS: &[&str] = &["sync", "async", "reply", "create", "destroy"];
const NOTE_SIDES: &[&str] = &["left", "right", "over"];
const FRAGMENT_KINDS: &[&str] = &["alt", "opt", "loop", "par", "break", "critical"];
const RACK_PITCH: f64 = 18.0;
const INK: &str = "#1e293b";

/// The constants above, by their TypeScript names (the tests hold them to types.ts).
#[cfg(test)]
pub fn constants() -> Vec<(&'static str, &'static [&'static str])> {
    vec![
        ("DEVICE_STATUSES", DEVICE_STATUSES),
        ("ZONE_STYLES", ZONE_STYLES),
        ("ZONE_SHAPES", ZONE_SHAPES),
        ("ROUTERS", ROUTERS),
        ("ARROWS", ARROWS),
        ("LINK_DASHES", LINK_DASHES),
        ("CABLES", CABLES),
        ("LINK_STATUSES", LINK_STATUSES),
        ("LINK_MARK_KINDS", LINK_MARK_KINDS),
        ("FIELD_KEYS", FIELD_KEYS),
        ("RACK_DEVICE_KINDS", RACK_DEVICE_KINDS),
        ("RACK_LABEL_SIDES", RACK_LABEL_SIDES),
        ("ACTOR_KINDS", ACTOR_KINDS),
        ("MESSAGE_KINDS", MESSAGE_KINDS),
        ("NOTE_SIDES", NOTE_SIDES),
        ("FRAGMENT_KINDS", FRAGMENT_KINDS),
    ]
}

fn opt_nonempty<'a>(v: Option<&J<'a>>) -> J<'a> {
    match v {
        Some(J::Str(s)) if !s.is_empty() => J::Str(cow(s)),
        _ => J::Null,
    }
}

fn endpoint<'a>(value: Option<&J<'a>>, known: &HashSet<S<'a>>) -> J<'a> {
    let node_id = match field(value, "nodeId") {
        Some(J::Str(id)) if known.contains(id) => Some(cow(id)),
        _ => None,
    };
    let live = node_id.as_deref().is_some_and(|id| !id.is_empty());
    let anchor_in = field(value, "anchor");
    let anchor = match anchor_in {
        Some(a) if live && a.truthy() && a.is_object() => J::obj([
            ("x", n(clamp(num(a.get("x"), 0.5), 0.0, 1.0))),
            ("y", n(clamp(num(a.get("y"), 0.5), 0.0, 1.0))),
        ]),
        _ => J::Null,
    };
    let field_ref = match field(value, "field") {
        Some(J::Str(f)) if live => J::Str(cow(f)),
        _ => J::Null,
    };
    J::obj([
        ("nodeId", opt_str(node_id)),
        ("port", J::s(one_of(field(value, "port"), PORTS, "auto"))),
        ("anchor", anchor),
        ("field", field_ref),
        ("x", n(num(field(value, "x"), 0.0))),
        ("y", n(num(field(value, "y"), 0.0))),
    ])
}

fn waypoints<'a>(value: Option<&J<'a>>) -> J<'a> {
    J::Arr(
        list(value)
            .iter()
            .filter(|p| p.truthy() && p.is_object())
            .map(|p| J::obj([("x", n(num(p.get("x"), 0.0))), ("y", n(num(p.get("y"), 0.0)))]))
            .collect(),
    )
}

/// `round` in shared/diagram.ts: two decimals.
fn round2(value: f64) -> f64 {
    round(value * 100.0) / 100.0
}

/// `rackHeightFor(rack, pitch)` (shared/rack.ts).
fn rack_height_for(w: f64, label_side: &str, label_width: f64, title: &str, font_size: f64, units: f64, pitch: f64) -> f64 {
    let room = if label_side == "none" { 0.0 } else { 0f64.max(label_width.min(w - 80.0)) };
    let width = 40f64.max(w - room);
    let top = round2(clamp(width * 0.06, 10.0, 26.0));
    let bottom = round2(clamp(width * 0.085, 14.0, 34.0));
    let band = if jtrim(title).is_empty() { 0.0 } else { round(font_size * 2.0) };
    round(band + top + bottom + 1f64.max(units) * pitch)
}

fn rack_items<'a>(value: Option<&J<'a>>, units: f64) -> J<'a> {
    let mut out = Vec::new();
    let mut taken: HashSet<i64> = HashSet::default();
    let mut seen: HashSet<S<'a>> = HashSet::default();
    for entry in list(value) {
        if !entry.truthy() || !entry.is_object() {
            continue;
        }
        let size = 1f64.max(units.min(round(num(entry.get("size"), 1.0))));
        let unit = 1f64.max((units - size + 1.0).min(round(num(entry.get("unit"), 1.0))));
        let spans: Vec<i64> = (0..size as i64).map(|at| unit as i64 + at).collect();
        if spans.iter().any(|at| taken.contains(at)) {
            continue;
        }
        taken.extend(spans);
        let mut id = s(entry.get("id"));
        if id.is_empty() || seen.contains(&id) {
            id = new_id("ru").into();
        }
        seen.insert(id.clone());
        out.push(J::obj([
            ("id", J::Str(id)),
            ("label", J::Str(s(entry.get("label")))),
            ("kind", J::s(one_of(entry.get("kind"), RACK_DEVICE_KINDS, "server"))),
            ("unit", n(unit)),
            ("size", n(size)),
            ("color", opt_nonempty(entry.get("color"))),
        ]));
    }
    J::Arr(out)
}

fn entity_fields<'a>(value: Option<&J<'a>>) -> Vec<J<'a>> {
    list(value)
        .iter()
        .filter(|f| f.truthy() && f.is_object())
        .map(|f| {
            J::obj([
                ("id", J::Str(id_or(f.get("id"), "f"))),
                ("name", J::Str(s(f.get("name")))),
                ("type", J::Str(s(f.get("type")))),
                ("key", J::s(one_of(f.get("key"), FIELD_KEYS, "none"))),
                ("required", J::Bool(boolean(f.get("required"), false))),
            ])
        })
        .collect()
}

/// `securityLevel`: a number from 0 to 100 as text, else "".
fn security_level(value: Option<&J<'_>>) -> String {
    let text = match value {
        Some(J::Num(v)) => num_string(*v),
        _ => jtrim(sref(value)).to_owned(),
    };
    if text.is_empty() {
        return String::new();
    }
    let level = crate::js::to_number(&text);
    if level.is_finite() {
        num_string(clamp(round(level), 0.0, 100.0))
    } else {
        String::new()
    }
}

fn link_marks<'a>(value: Option<&J<'a>>) -> R<J<'a>> {
    let mut seen: HashSet<S<'a>> = HashSet::default();
    let mut out = Vec::new();
    for mark in list(value) {
        if !mark.truthy() || !mark.is_object() {
            continue;
        }
        let mut id = s(mark.get("id"));
        if id.is_empty() || seen.contains(&id) {
            id = new_id("mk").into();
        }
        seen.insert(id.clone());
        let side = num(mark.get("side"), 0.0);
        out.push(J::obj([
            ("id", J::Str(id)),
            ("kind", J::s(one_of(mark.get("kind"), LINK_MARK_KINDS, "tag"))),
            ("t", n(clamp(num(mark.get("t"), 0.5), 0.0, 1.0))),
            ("side", n(if side < 0.0 { -1.0 } else if side > 0.0 { 1.0 } else { 0.0 })),
            ("size", n(clamp(num(mark.get("size"), 1.0), 0.5, 2.5))),
            ("color", opt_nonempty(mark.get("color"))),
            ("text", J::Str(slice16(s(mark.get("text")), 24)?)),
            ("glyph", J::Str(str_or(mark.get("glyph"), "lock"))),
            ("icon", opt_nonempty(mark.get("icon"))),
            ("reverse", J::Bool(boolean(mark.get("reverse"), false))),
        ]));
    }
    Ok(J::Arr(out))
}

/// `normalizeDiagram(raw)`.
pub fn normalize_diagram<'a>(raw: Option<&J<'a>>) -> R<J<'a>> {
    let input = raw.filter(|v| !matches!(v, J::Null));
    // `input.canvas ?? input.page ?? {}`.
    let canvas_in = match field(input, "canvas") {
        Some(J::Null) | None => match field(input, "page") {
            Some(J::Null) | None => None,
            other => other,
        },
        other => other,
    };
    let canvas = J::obj([
        ("width", n(120f64.max(num(field(canvas_in, "width"), 900.0)))),
        ("height", n(120f64.max(num(field(canvas_in, "height"), 520.0)))),
        ("background", J::Str(str_or(field(canvas_in, "background"), "#ffffff"))),
        ("grid", n(2f64.max(num(field(canvas_in, "grid"), 10.0)))),
        ("showGrid", J::Bool(boolean(field(canvas_in, "showGrid"), false))),
        ("snap", J::Bool(boolean(field(canvas_in, "snap"), true))),
        ("autoFit", J::Bool(boolean(field(canvas_in, "autoFit"), true))),
    ]);
    let elements_in = list(field(input, "elements"));

    // Both nodes and entities can hold the end of a link.
    let mut node_ids: HashSet<S<'a>> = HashSet::default();
    for element in elements_in {
        if element.truthy() && matches!(element.get("kind").and_then(J::as_str), Some("node" | "entity")) {
            if let Some(J::Str(id)) = element.get("id") {
                node_ids.insert(cow(id));
            }
        }
    }

    let mut elements: Vec<J<'a>> = Vec::new();
    let mut seen: HashSet<S<'a>> = HashSet::default();
    for element in elements_in {
        if !element.truthy() || !element.is_object() {
            continue;
        }
        let get = |key: &str| element.get(key);
        let mut id = s(get("id"));
        if id.is_empty() || seen.contains(&id) {
            id = new_id("e").into();
        }
        seen.insert(id.clone());
        let group = match get("group") {
            Some(J::Str(g)) => J::Str(cow(g)),
            _ => J::Null,
        };
        let x = n(num(get("x"), 0.0));
        let y = n(num(get("y"), 0.0));
        let made = match get("kind").and_then(J::as_str) {
            Some("node") => Some(J::obj([
                ("kind", J::s("node")),
                ("id", J::Str(id.clone())),
                ("group", group),
                ("x", x),
                ("y", y),
                ("w", n(20f64.max(num(get("w"), 160.0)))),
                ("h", n(20f64.max(num(get("h"), 80.0)))),
                ("shape", J::Str(str_or(get("shape"), "round"))),
                ("label", J::Str(s(get("label")))),
                ("text", J::Str(s(get("text")))),
                (
                    "icon",
                    match get("icon") {
                        Some(J::Str(icon)) => J::Str(if icon.contains(':') { cow(icon) } else { format!("lucide:{icon}").into() }),
                        _ => J::Null,
                    },
                ),
                ("iconPlacement", J::s(one_of(get("iconPlacement"), ICON_PLACEMENTS, "top"))),
                ("iconSize", n(num(get("iconSize"), 28.0))),
                (
                    "iconColor",
                    match get("iconColor") {
                        Some(J::Str(c)) => J::Str(cow(c)),
                        _ => J::Null,
                    },
                ),
                ("fill", J::Str(str_or(get("fill"), "#eef2ff"))),
                ("stroke", J::Str(str_or(get("stroke"), "#4f46e5"))),
                ("strokeWidth", n(num(get("strokeWidth"), 1.5))),
                ("dashed", J::Bool(boolean(get("dashed"), false))),
                ("radius", n(num(get("radius"), 10.0))),
                ("textColor", J::Str(str_or(get("textColor"), INK))),
                ("fontSize", n(num(get("fontSize"), 14.0))),
                ("align", J::s(one_of(get("align"), ALIGNS, "center"))),
                ("opacity", n(num(get("opacity"), 1.0))),
                ("shadow", J::Bool(boolean(get("shadow"), false))),
                ("status", J::s(one_of(get("status"), DEVICE_STATUSES, "default"))),
            ])),
            Some("text") => Some(J::obj([
                ("kind", J::s("text")),
                ("id", J::Str(id.clone())),
                ("group", group),
                ("x", x),
                ("y", y),
                ("w", n(40f64.max(num(get("w"), 240.0)))),
                ("h", n(16f64.max(num(get("h"), 60.0)))),
                ("text", J::Str(s(get("text")))),
                ("fontSize", n(num(get("fontSize"), 14.0))),
                ("color", J::Str(str_or(get("color"), INK))),
                ("align", J::s(one_of(get("align"), ALIGNS, "left"))),
                ("bold", J::Bool(boolean(get("bold"), false))),
                ("italic", J::Bool(boolean(get("italic"), false))),
                ("lineHeight", n(num(get("lineHeight"), 1.45))),
            ])),
            Some("zone") => Some(J::obj([
                ("kind", J::s("zone")),
                ("id", J::Str(id.clone())),
                ("group", group),
                ("x", x),
                ("y", y),
                ("w", n(40f64.max(num(get("w"), 300.0)))),
                ("h", n(40f64.max(num(get("h"), 200.0)))),
                ("label", J::Str(s(get("label")))),
                ("style", J::s(one_of(get("style"), ZONE_STYLES, "corner"))),
                ("fill", J::Str(str_or(get("fill"), "#6366f1"))),
                ("stroke", J::Str(str_or(get("stroke"), "#6366f1"))),
                ("dashed", J::Bool(boolean(get("dashed"), true))),
                ("radius", n(num(get("radius"), 14.0))),
                ("opacity", n(num(get("opacity"), 0.08))),
                ("labelColor", J::Str(str_or(get("labelColor"), "#4f46e5"))),
                ("fontSize", n(num(get("fontSize"), 13.0))),
                ("shape", J::s(one_of(get("shape"), ZONE_SHAPES, "rect"))),
                ("security", J::s(security_level(get("security")))),
            ])),
            Some("link") => {
                let dashed = if boolean(get("dashed"), false) { "dashed" } else { "solid" };
                let cable = match get("cable") {
                    Some(J::Str(c)) if CABLES.contains(&c.as_ref()) => J::Str(cow(c)),
                    _ => J::Null,
                };
                Some(J::obj([
                    ("kind", J::s("link")),
                    ("id", J::Str(id.clone())),
                    ("group", group),
                    ("from", endpoint(get("from"), &node_ids)),
                    ("to", endpoint(get("to"), &node_ids)),
                    ("points", waypoints(get("points"))),
                    ("router", J::s(one_of(get("router"), ROUTERS, "orthogonal"))),
                    ("arrowStart", J::s(one_of(get("arrowStart"), ARROWS, "none"))),
                    ("arrowEnd", J::s(one_of(get("arrowEnd"), ARROWS, "arrow"))),
                    ("label", J::Str(s(get("label")))),
                    ("stroke", J::Str(str_or(get("stroke"), "#64748b"))),
                    ("strokeWidth", n(num(get("strokeWidth"), 1.6))),
                    ("dash", J::s(one_of(get("dash"), LINK_DASHES, dashed))),
                    ("fontSize", n(num(get("fontSize"), 12.0))),
                    ("cable", cable),
                    ("fromPort", J::Str(slice16(s(get("fromPort")), 60)?)),
                    ("toPort", J::Str(slice16(s(get("toPort")), 60)?)),
                    ("status", J::s(one_of(get("status"), LINK_STATUSES, "none"))),
                    ("weight", J::Str(slice16(s(get("weight")), 24)?)),
                    ("dce", J::s(if get("dce").and_then(J::as_str) == Some("to") { "to" } else { "from" })),
                    ("autoMarks", J::Bool(boolean(get("autoMarks"), true))),
                    ("marks", link_marks(get("marks"))?),
                ]))
            }
            Some("entity") => {
                let mut fields = entity_fields(get("fields"));
                if fields.is_empty() {
                    fields.push(J::obj([("id", J::s(new_id("f"))), ("name", J::s("field")), ("type", J::s("")), ("key", J::s("none")), ("required", J::Bool(false))]));
                }
                let note = s(get("note"));
                let font_size = num(get("fontSize"), 13.0);
                // `fitEntity`: the height follows the field list.
                let header = round(font_size * if jtrim(&note).is_empty() { 2.4 } else { 3.4 });
                let row = round(font_size * 1.85);
                let h = header + (fields.len().max(1) as f64) * row + 6.0;
                Some(J::obj([
                    ("kind", J::s("entity")),
                    ("id", J::Str(id.clone())),
                    ("group", group),
                    ("x", x),
                    ("y", y),
                    ("w", n(80f64.max(num(get("w"), 220.0)))),
                    ("h", n(h)),
                    ("name", J::Str(str_or(get("name"), "Entity"))),
                    ("note", J::Str(note)),
                    ("fields", J::Arr(fields)),
                    ("fill", J::Str(str_or(get("fill"), "#ffffff"))),
                    ("headerFill", J::Str(str_or(get("headerFill"), "#4f46e5"))),
                    ("headerText", J::Str(str_or(get("headerText"), "#ffffff"))),
                    ("stroke", J::Str(str_or(get("stroke"), "#4f46e5"))),
                    ("textColor", J::Str(str_or(get("textColor"), INK))),
                    ("fontSize", n(font_size)),
                    ("radius", n(num(get("radius"), 8.0))),
                    ("shadow", J::Bool(boolean(get("shadow"), false))),
                ]))
            }
            Some("rack") => {
                let units = clamp(round(num(get("units"), 24.0)), 1.0, 60.0);
                let w = 80f64.max(num(get("w"), 420.0));
                let title = s(get("title"));
                let label_side = one_of(get("labelSide"), RACK_LABEL_SIDES, "right");
                let label_width = 0f64.max(num(get("labelWidth"), 180.0));
                let font_size = 6f64.max(num(get("fontSize"), 13.0));
                let made = rack_height_for(w, label_side, label_width, &title, font_size, units, RACK_PITCH);
                let smallest = rack_height_for(w, label_side, label_width, &title, font_size, units, 4.0);
                let h = smallest.max(num(get("h"), made));
                Some(J::obj([
                    ("kind", J::s("rack")),
                    ("id", J::Str(id.clone())),
                    ("group", group),
                    ("x", x),
                    ("y", y),
                    ("w", n(w)),
                    ("h", n(h)),
                    ("title", J::Str(title)),
                    ("units", n(units)),
                    ("numbering", J::Bool(boolean(get("numbering"), true))),
                    ("labelSide", J::s(label_side)),
                    ("labelWidth", n(label_width)),
                    ("leaders", J::Bool(boolean(get("leaders"), true))),
                    ("items", rack_items(get("items"), units)),
                    ("frame", J::Str(str_or(get("frame"), "#3b4048"))),
                    ("textColor", J::Str(str_or(get("textColor"), INK))),
                    ("fontSize", n(font_size)),
                ]))
            }
            Some("legend") => {
                let entries: Vec<J> = list(get("entries"))
                    .iter()
                    .map(|row| {
                        let row = Some(row);
                        J::obj([
                            ("id", J::Str(id_or(field(row, "id"), "le"))),
                            ("label", J::Str(s(field(row, "label")))),
                            ("stroke", J::Str(str_or(field(row, "stroke"), INK))),
                            ("strokeWidth", n(num(field(row, "strokeWidth"), 1.6))),
                            ("dash", J::s(one_of(field(row, "dash"), LINK_DASHES, "solid"))),
                            ("router", J::s(one_of(field(row, "router"), ROUTERS, "straight"))),
                        ])
                    })
                    .collect();
                let legend_height = 12.0 * 2.0 + 24.0 + (entries.len().max(1) as f64) * 22.0;
                Some(J::obj([
                    ("kind", J::s("legend")),
                    ("id", J::Str(id.clone())),
                    ("group", group),
                    ("x", x),
                    ("y", y),
                    ("w", n(120f64.max(num(get("w"), 240.0)))),
                    ("h", n(40f64.max(num(get("h"), legend_height)))),
                    ("title", J::Str(str_or(get("title"), "Legend"))),
                    ("entries", J::Arr(entries)),
                    ("fill", J::Str(str_or(get("fill"), "#ffffff"))),
                    ("stroke", J::Str(str_or(get("stroke"), "#94a3b8"))),
                    ("textColor", J::Str(str_or(get("textColor"), INK))),
                    ("fontSize", n(num(get("fontSize"), 13.0))),
                ]))
            }
            _ => None,
        };
        if let Some(mut made) = made {
            // A box pinned in the studio stays pinned (links have no `locked`).
            if is_true(get("locked")) && get("kind").and_then(J::as_str) != Some("link") {
                if let J::Obj(fields) = &mut made {
                    fields.push(("locked".into(), J::Bool(true)));
                }
            }
            elements.push(made);
        }
    }
    Ok(J::obj([("canvas", canvas), ("elements", J::Arr(elements))]))
}

/* ------------------------------ sequences ------------------------------ */

const MAX_STEP_DEPTH: usize = 200;

fn opt_id<'a>(v: Option<&J<'a>>, prefix: &str) -> S<'a> {
    id_or(v, prefix)
}

fn normalize_steps<'a>(raw: Option<&J<'a>>, known: &HashSet<S<'a>>, depth: usize) -> R<Vec<J<'a>>> {
    if depth > MAX_STEP_DEPTH {
        return Err(Bail);
    }
    let mut steps = Vec::new();
    for entry in list(raw) {
        let step = Some(entry);
        match field(step, "kind").and_then(J::as_str) {
            Some("note") => {
                let over: Vec<J<'a>> = list(field(step, "over")).iter().map(|id| s(Some(id))).filter(|id| known.contains(id)).map(J::Str).collect();
                if over.is_empty() {
                    continue;
                }
                steps.push(J::obj([
                    ("kind", J::s("note")),
                    ("id", J::Str(opt_id(field(step, "id"), "nt"))),
                    ("text", J::Str(s(field(step, "text")))),
                    ("over", J::Arr(over)),
                    ("side", J::s(one_of(field(step, "side"), NOTE_SIDES, "right"))),
                ]));
            }
            Some("divider") => {
                steps.push(J::obj([("kind", J::s("divider")), ("id", J::Str(opt_id(field(step, "id"), "dv"))), ("label", J::Str(s(field(step, "label"))))]));
            }
            Some("fragment") => {
                let mut sections = Vec::new();
                for section in list(field(step, "sections")) {
                    let row = Some(section);
                    sections.push(J::obj([
                        ("id", J::Str(opt_id(field(row, "id"), "sc"))),
                        ("label", J::Str(s(field(row, "label")))),
                        ("steps", J::Arr(normalize_steps(field(row, "steps"), known, depth + 1)?)),
                    ]));
                }
                if sections.is_empty() {
                    sections.push(J::obj([("id", J::s(new_id("sc"))), ("label", J::s("")), ("steps", J::Arr(Vec::new()))]));
                }
                steps.push(J::obj([
                    ("kind", J::s("fragment")),
                    ("id", J::Str(opt_id(field(step, "id"), "fr"))),
                    ("frame", J::s(one_of(field(step, "frame"), FRAGMENT_KINDS, "alt"))),
                    ("label", J::Str(s(field(step, "label")))),
                    ("sections", J::Arr(sections)),
                ]));
            }
            _ => {
                let from = s(field(step, "from"));
                let to = s(field(step, "to"));
                if !known.contains(&from) || !known.contains(&to) {
                    continue;
                }
                steps.push(J::obj([
                    ("kind", J::s("message")),
                    ("id", J::Str(opt_id(field(step, "id"), "ms"))),
                    ("from", J::Str(from)),
                    ("to", J::Str(to)),
                    ("label", J::Str(s(field(step, "label")))),
                    ("arrow", J::s(one_of(field(step, "arrow"), MESSAGE_KINDS, "sync"))),
                    ("activate", J::Bool(boolean(field(step, "activate"), false))),
                    ("deactivate", J::Bool(boolean(field(step, "deactivate"), false))),
                ]));
            }
        }
    }
    Ok(steps)
}

/// `normalizeSequence(raw)`.
pub fn normalize_sequence<'a>(raw: Option<&J<'a>>) -> R<J<'a>> {
    let blank = |actors: Vec<J<'a>>, steps: Vec<J<'a>>, spacing: f64, activations: bool, numbered: bool, background: S<'a>| {
        J::obj([
            ("actors", J::Arr(actors)),
            ("steps", J::Arr(steps)),
            ("spacing", n(spacing)),
            ("activations", J::Bool(activations)),
            ("numbered", J::Bool(numbered)),
            ("background", J::Str(background)),
        ])
    };
    let input = match raw {
        Some(v) if v.truthy() && v.is_object() => Some(v),
        _ => return Ok(blank(Vec::new(), Vec::new(), 170.0, true, false, "#ffffff".into())),
    };
    let mut known: HashSet<S<'a>> = HashSet::default();
    let actors: Vec<J<'a>> = list(field(input, "actors"))
        .iter()
        .map(|entry| {
            let actor = Some(entry);
            let id = opt_id(field(actor, "id"), "ac");
            known.insert(id.clone());
            J::obj([
                ("id", J::Str(id)),
                ("name", J::Str(str_or(field(actor, "name"), "Participant"))),
                ("kind", J::s(one_of(field(actor, "kind"), ACTOR_KINDS, "participant"))),
                ("color", J::Str(str_nonempty(field(actor, "color"), "#4f46e5"))),
            ])
        })
        .collect();
    let steps = normalize_steps(field(input, "steps"), &known, 0)?;
    Ok(blank(
        actors,
        steps,
        clamp(round(num(field(input, "spacing"), 170.0)), 90.0, 420.0),
        boolean(field(input, "activations"), true),
        boolean(field(input, "numbered"), false),
        str_nonempty(field(input, "background"), "#ffffff"),
    ))
}
