/**
 * Bakes the icon library into `src/shared/icons.ts`.
 *
 * Nine sets, all inlined so a saved note renders with no network:
 *
 *   lucide    general purpose line icons (ISC)
 *   net       network topology: the classic router/switch/firewall
 *             silhouettes are drawn here, the gear around them comes
 *             from Material (Apache-2.0)
 *   material  a broad second general set, Material (Apache-2.0)
 *   aws       AWS service marks from SVG Logos (CC0)
 *   cloud     other clouds, data stores and infrastructure, SVG Logos (CC0)
 *   brand     vendor marks from Simple Icons (CC0), Cisco and friends
 *   cisco     Cisco's own topology artwork, converted from the Visio
 *             stencils in `samples/` by `cisco-icons.ts`
 *   ciscopng  the rest of Cisco's artwork, out of the PowerPoint icon
 *             library in `samples/` by `pptx-icons.ts` — raster, because
 *             that library has no vector copy
 *
 * Azure and Google Cloud ship as brand and platform marks rather than
 * full service catalogues: their official architecture icon sets are not
 * redistributable, and no CC0 equivalent exists. Cisco's artwork does
 * come from the vendor, out of the stencils in `samples/`; `net` still
 * draws the generic silhouettes, which suit a drawing that is not about
 * one vendor's kit.
 *
 * Run with `bun run icons` after changing a catalogue below.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { readCiscoStencil } from "./cisco-icons";
import { readPptxIcons } from "./pptx-icons";
import { readTopologyBench, svgFromDataUri, webpToPng } from "./topology-icons";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const LUCIDE = join(ROOT, "node_modules", "lucide-static", "icons");

interface Entry {
  id: string;
  name: string;
  set: string;
  group: string;
  viewBox: string;
  body: string;
  render: "stroke" | "fill" | "color" | "raster";
  /** What the device is to a network, for cable and port naming. */
  role?: string;
  /** Drawn status variants: state id to a body like `body`. */
  states?: Record<string, string>;
}

const out: Entry[] = [];
const missing: string[] = [];

/* ------------------------------------------------------------------ *
 * Lucide
 * ------------------------------------------------------------------ */

const LUCIDE_SET: Record<string, string[]> = {
  cloud: [
    "cloud", "cloudy", "cloud-cog", "cloud-upload", "cloud-download", "cloud-off",
    "cloud-lightning", "cloud-rain", "cloud-sun", "server", "server-cog", "server-off",
    "server-crash", "database", "database-backup", "database-zap", "hard-drive",
    "hard-drive-download", "hard-drive-upload", "container", "boxes", "box", "package",
    "package-open", "layers", "layers-2", "cpu", "microchip", "memory-stick", "globe",
    "globe-lock", "orbit", "gauge", "scaling", "combine", "component", "blocks", "grid-2x2",
    "square-stack", "cable-car",
  ],
  network: [
    "network", "router", "wifi", "wifi-off", "wifi-high", "wifi-low", "radio", "radio-tower",
    "radio-receiver", "antenna", "signal", "signal-high", "signal-low", "satellite",
    "satellite-dish", "ethernet-port", "cable", "split", "merge", "share-2", "git-branch",
    "git-merge", "git-fork", "git-pull-request", "git-commit-horizontal", "git-compare",
    "waypoints", "route", "route-off", "rss", "unplug", "plug", "plug-zap", "link", "link-2",
    "unlink", "milestone", "earth", "earth-lock", "spline", "workflow", "webhook", "cctv",
    "tower-control", "map-pin", "map", "navigation", "compass", "locate-fixed", "radar",
  ],
  device: [
    "monitor", "monitor-smartphone", "monitor-check", "monitor-cog", "monitor-dot",
    "monitor-speaker", "laptop", "laptop-minimal", "smartphone", "smartphone-charging",
    "tablet", "tablet-smartphone", "watch", "tv", "tv-minimal", "printer", "printer-check",
    "keyboard", "mouse", "mouse-pointer-2", "headphones", "headset", "webcam", "camera",
    "mic", "mic-off", "speaker", "usb", "battery", "battery-charging", "battery-low",
    "battery-full", "power", "power-off", "disc", "disc-3", "scan", "scan-line", "projector",
    "gamepad-2", "joystick", "hard-hat", "smartphone-nfc", "nfc", "bluetooth", "cast",
    "screen-share", "airplay", "app-window", "panel-top", "fan", "lamp", "lightbulb",
    "thermometer", "plug-2", "car", "truck", "forklift", "hospital",
  ],
  ui: [
    "search", "settings", "settings-2", "sliders-horizontal", "sliders-vertical", "filter",
    "filter-x", "bell", "bell-ring", "bell-off", "mail", "mail-open", "mails", "message-square",
    "message-circle", "messages-square", "calendar", "calendar-days", "calendar-clock",
    "clock", "clock-alert", "alarm-clock", "star", "star-half", "heart", "bookmark", "tag",
    "tags", "flag", "house", "menu", "ellipsis", "ellipsis-vertical", "layout-dashboard",
    "layout-grid", "layout-list", "panels-top-left", "panel-left", "sidebar", "table",
    "table-2", "list", "list-ordered", "list-tree", "grid-3x3", "chart-column", "chart-bar",
    "chart-line", "chart-pie", "chart-area", "chart-scatter", "chart-no-axes-combined",
    "toggle-left", "toggle-right", "square-mouse-pointer", "pointer", "text-cursor-input",
    "circle-user", "external-link", "maximize", "minimize", "maximize-2", "expand", "shrink",
    "sun", "moon", "sun-moon", "palette", "paintbrush", "pipette", "type", "bold", "italic",
    "align-left", "align-center", "align-right", "align-justify", "pencil", "pen-line",
    "eraser", "highlighter", "copy", "clipboard", "clipboard-copy", "scissors", "trash-2",
    "plus", "minus", "rotate-cw", "rotate-ccw", "move", "grip-vertical", "eye", "zoom-in",
    "zoom-out", "hand", "crosshair", "square", "circle", "triangle", "hexagon", "diamond",
    "octagon", "pentagon", "shapes", "spline-pointer",
  ],
  flow: [
    "play", "pause", "square-play", "circle-play", "circle-pause", "circle-stop", "circle-check",
    "circle-check-big", "circle-x", "circle-alert", "circle-minus", "circle-plus",
    "triangle-alert", "octagon-alert", "info", "circle-help", "check", "check-check", "x",
    "workflow", "list-checks", "list-todo", "clipboard-list", "clipboard-check", "file-text",
    "file-check", "file-clock", "file-search", "folder", "folder-open", "folder-check",
    "folder-git-2", "inbox", "send", "send-horizontal", "reply", "forward", "repeat", "repeat-2",
    "refresh-cw", "refresh-ccw", "rotate-3d", "timer", "timer-reset", "hourglass",
    "calendar-check", "calendar-x", "banknote", "coins", "credit-card", "wallet", "receipt",
    "shopping-cart", "shopping-bag", "store", "truck", "package-check", "factory", "building",
    "building-2", "warehouse", "briefcase", "briefcase-business", "handshake", "target",
    "goal", "trending-up", "trending-down", "activity", "funnel", "arrow-right", "arrow-left",
    "arrow-up", "arrow-down", "arrow-left-right", "arrow-up-down", "arrow-right-left",
    "corner-down-right", "corner-up-right", "undo-2", "redo-2", "circle-dot", "circle-dashed",
    "square-check", "square-arrow-out-up-right", "split-square-horizontal", "milestone",
    "flag-triangle-right", "gavel", "scale", "landmark", "megaphone", "presentation",
    "clipboard-pen", "notebook-pen", "stamp", "ticket", "gift", "lightbulb-off",
  ],
  security: [
    "shield", "shield-check", "shield-alert", "shield-ban", "shield-off", "shield-half",
    "shield-question", "shield-user", "lock", "lock-open", "lock-keyhole", "unlock", "key",
    "key-round", "key-square", "fingerprint", "scan-face", "scan-eye", "eye", "eye-off",
    "bug", "bug-off", "bug-play", "siren", "user-check", "user-x", "user-lock", "user-round-check",
    "file-lock", "file-key", "folder-lock", "square-asterisk", "vault", "biohazard", "radiation",
    "octagon-x", "ban", "circle-slash", "wrench", "hammer", "life-buoy", "flame", "zap", "zap-off",
  ],
  people: [
    "user", "users", "user-plus", "user-minus", "user-cog", "user-round", "users-round",
    "user-search", "contact", "contact-round", "id-card", "crown", "graduation-cap", "brain",
    "brain-circuit", "bot", "bot-message-square", "message-square-more", "smile", "frown",
    "meh", "hand-heart", "person-standing", "accessibility", "baby", "venetian-mask",
    "circle-user-round", "user-round-cog", "headset", "speech",
  ],
  data: [
    "file", "files", "file-json", "file-code", "file-code-2", "file-spreadsheet", "file-chart-column",
    "file-input", "file-output", "file-stack", "file-diff", "image", "images", "video", "film",
    "music", "audio-lines", "archive", "archive-restore", "download", "upload", "share",
    "folder-tree", "folder-search", "binary", "braces", "brackets", "sigma", "calculator",
    "hash", "percent", "code", "code-xml", "terminal", "square-terminal", "bar-chart-big",
    "table-properties", "table-columns-split", "table-cells-merge", "columns-3", "rows-3",
    "arrow-down-up", "import", "notebook-tabs", "book-open", "library", "scroll-text",
  ],
};

function title(name: string): string {
  const words = name.replace(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

for (const [group, names] of Object.entries(LUCIDE_SET)) {
  for (const name of names) {
    const file = join(LUCIDE, `${name}.svg`);
    if (!existsSync(file)) {
      missing.push(`lucide/${name}`);
      continue;
    }
    const svg = readFileSync(file, "utf8");
    const body = svg
      .slice(svg.indexOf(">", svg.indexOf("<svg")) + 1, svg.lastIndexOf("</svg>"))
      .replace(/\s*\n\s*/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
    out.push({
      id: `lucide:${name}`,
      name: title(name),
      set: "lucide",
      group,
      viewBox: "0 0 24 24",
      body,
      render: "stroke",
    });
  }
}

/* ------------------------------------------------------------------ *
 * Iconify sets
 * ------------------------------------------------------------------ */

interface IconifyIcon {
  body: string;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
}

interface IconifySet {
  icons: Record<string, IconifyIcon>;
  aliases?: Record<string, { parent: string }>;
  width?: number;
  height?: number;
}

function loadSet(pkg: string): IconifySet {
  return JSON.parse(
    readFileSync(join(ROOT, "node_modules", "@iconify-json", pkg, "icons.json"), "utf8"),
  ) as IconifySet;
}

const logos = loadSet("logos");
const simple = loadSet("simple-icons");
const mdi = loadSet("mdi");

/**
 * Gradient and clip ids inside an icon are global once every icon lands
 * in one SVG document. Prefixing them per icon keeps two icons from
 * fighting over the same name.
 */
function namespaceIds(body: string, prefix: string): string {
  const ids = [...body.matchAll(/id="([^"]+)"/g)].map((match) => match[1]!);
  let result = body;
  for (const [index, id] of ids.entries()) {
    const safe = `${prefix}${index}`;
    const pattern = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result
      .replace(new RegExp(`id="${pattern}"`, "g"), `id="${safe}"`)
      .replace(new RegExp(`url\\(#${pattern}\\)`, "g"), `url(#${safe})`)
      .replace(new RegExp(`href="#${pattern}"`, "g"), `href="#${safe}"`);
  }
  return result;
}

let idSeed = 0;

function take(
  set: IconifySet,
  source: string,
  name: string,
  options: { id: string; label?: string; setId: string; group: string; render: Entry["render"] },
): void {
  const icon = set.icons[name] ?? (set.aliases?.[name] && set.icons[set.aliases[name]!.parent]);
  if (!icon) {
    missing.push(`${source}/${name}`);
    return;
  }
  const width = icon.width ?? set.width ?? 24;
  const height = icon.height ?? set.height ?? 24;
  const left = icon.left ?? 0;
  const top = icon.top ?? 0;
  idSeed += 1;
  out.push({
    id: options.id,
    name: options.label ?? title(name),
    set: options.setId,
    group: options.group,
    viewBox: `${left} ${top} ${width} ${height}`,
    body: namespaceIds(icon.body.replace(/\s{2,}/g, " ").trim(), `ni${idSeed}x`),
    render: options.render,
  });
}

/* ----------------------------- network ----------------------------- */

/**
 * The silhouettes a network diagram is actually drawn from.
 *
 * These are the classic topology shapes — the puck with four arrows for
 * a router, the flat box with crossing arrows for a switch, the brick
 * wall for a firewall — drawn here rather than taken from a vendor set,
 * because no vendor licenses theirs for redistribution. They are laid
 * out on the same 24x24 grid as everything else so they mix with the
 * line icons without looking like a different drawing.
 */
const TOPOLOGY: { id: string; name: string; body: string }[] = [
  {
    id: "net:router",
    name: "Router",
    body:
      `<ellipse cx="12" cy="16.6" rx="9" ry="4"/><path d="M3 16.6v-2.8a9 4 0 0 0 18 0v2.8"/>` +
      `<path d="M15.6 5.4H5.4m0 0 2.5-2.3M5.4 5.4l2.5 2.3"/>` +
      `<path d="M8.4 10.2h10.2m0 0-2.5-2.3m2.5 2.3-2.5 2.3"/>`,
  },
  {
    id: "net:router-wan",
    name: "WAN router",
    body:
      `<ellipse cx="12" cy="16" rx="9" ry="4"/><path d="M3 16v-2.4a9 4 0 0 0 18 0V16"/>` +
      `<path d="M12 12.6V4.5"/><path d="M8.4 8.1a5 5 0 0 1 7.2 0"/><path d="M6.1 5.6a8.4 8.4 0 0 1 11.8 0"/>`,
  },
  {
    id: "net:switch",
    name: "Switch",
    body:
      `<rect x="2.5" y="6.5" width="19" height="11" rx="1.8"/>` +
      `<path d="M5.6 10.2h4.2m0 0L8.4 8.9m1.4 1.3-1.4 1.3"/>` +
      `<path d="M12.4 10.2h4.2m0 0-1.4-1.3m1.4 1.3-1.4 1.3"/>` +
      `<path d="M9.8 13.8H5.6m0 0L7 12.5m-1.4 1.3L7 15.1"/>` +
      `<path d="M16.6 13.8h-4.2m0 0 1.4-1.3m-1.4 1.3 1.4 1.3"/>`,
  },
  {
    id: "net:switch-l3",
    name: "Layer 3 switch",
    body:
      `<rect x="2.5" y="6.5" width="19" height="11" rx="1.8"/>` +
      `<path d="M5.6 10.2h4.2m0 0L8.4 8.9m1.4 1.3-1.4 1.3"/>` +
      `<path d="M12.4 10.2h4.2m0 0-1.4-1.3m1.4 1.3-1.4 1.3"/>` +
      `<path d="M9.8 13.8H5.6m0 0L7 12.5m-1.4 1.3L7 15.1"/>` +
      `<path d="M16.6 13.8h-4.2m0 0 1.4-1.3m-1.4 1.3 1.4 1.3"/>` +
      `<path d="M7.5 20.4a5.4 5.4 0 0 0 9 0"/><path d="M7.5 20.4h2.4m-2.4 0v-2.2"/>`,
  },
  {
    id: "net:switch-stack",
    name: "Switch stack",
    body:
      `<rect x="2.5" y="12.5" width="19" height="7" rx="1.6"/>` +
      `<path d="M4.6 12.5V10a1.6 1.6 0 0 1 1.6-1.6h15.3"/>` +
      `<path d="M6.7 8.4V6a1.6 1.6 0 0 1 1.6-1.6h13.2"/>` +
      `<path d="M6.5 16.5h4m0 0-1.4 1.3m1.4-1.3-1.4-1.3"/>` +
      `<path d="M17.5 16.5h-4m0 0 1.4-1.3m-1.4 1.3 1.4 1.3"/>`,
  },
  {
    id: "net:firewall",
    name: "Firewall",
    body:
      `<rect x="2.5" y="5.5" width="19" height="13" rx="1.5"/>` +
      `<path d="M2.5 9.8h19M2.5 14.2h19"/>` +
      `<path d="M8.8 5.5v4.3M15.2 5.5v4.3M5.6 9.8v4.4M12 9.8v4.4M18.4 9.8v4.4M8.8 14.2v4.3M15.2 14.2v4.3"/>`,
  },
  {
    id: "net:firewall-shield",
    name: "Firewall (shield)",
    body:
      `<path d="M12 2.6 20 5.4v6.2c0 4.6-3.3 8-8 9.8-4.7-1.8-8-5.2-8-9.8V5.4z"/>` +
      `<path d="M4.4 9.2h15.2M4.4 13.8h14.6"/>` +
      `<path d="M8.6 4.3v4.9M15.4 4.3v4.9M6.4 9.2v4.6M12 9.2v4.6M17.6 9.2v4.6M9.4 13.8v5.1M14.6 13.8v5.1"/>`,
  },
  {
    id: "net:ids",
    name: "IDS / IPS",
    body:
      `<rect x="2.5" y="6.5" width="19" height="11" rx="1.8"/>` +
      `<circle cx="11" cy="11.6" r="3.1"/><path d="m13.4 14 2.9 2.9"/>` +
      `<path d="M2.5 10h2M2.5 14h2M19.5 10h2M19.5 14h2"/>`,
  },
  {
    id: "net:load-balancer",
    name: "Load balancer",
    body:
      `<rect x="5.5" y="9" width="13" height="6.6" rx="1.6"/>` +
      `<path d="M12 9V3.2m0-.1L10.4 4.8M12 3.1l1.6 1.7"/>` +
      `<path d="M8.2 15.6v5.2m0 .1-1.5-1.7m1.5 1.7 1.5-1.7"/>` +
      `<path d="M12 15.6v5.2m0 .1-1.5-1.7m1.5 1.7 1.5-1.7"/>` +
      `<path d="M15.8 15.6v5.2m0 .1-1.5-1.7m1.5 1.7 1.5-1.7"/>`,
  },
  {
    id: "net:access-point",
    name: "Wireless AP",
    body:
      `<ellipse cx="12" cy="17.6" rx="7.5" ry="3"/><path d="M4.5 17.6v-1.8a7.5 3 0 0 0 15 0v1.8"/>` +
      `<path d="M12 13.4V9.6"/><path d="M8.8 8.2a4.6 4.6 0 0 1 6.4 0"/>` +
      `<path d="M6.4 5.5a8.2 8.2 0 0 1 11.2 0"/>`,
  },
  {
    id: "net:wlc",
    name: "Wireless controller",
    body:
      `<rect x="2.5" y="10.5" width="19" height="8" rx="1.8"/>` +
      `<path d="M5.5 14.5h.01M8.3 14.5h.01"/>` +
      `<path d="M14.2 16.4h4.6"/>` +
      `<path d="M13.4 7.6a5.4 5.4 0 0 1 7.6 0"/><path d="M15.6 9.6a2.4 2.4 0 0 1 3.2 0"/>` +
      `<path d="M17.2 10.5V12"/>`,
  },
  {
    id: "net:hub",
    name: "Hub",
    body:
      `<rect x="2.5" y="9" width="19" height="9" rx="1.8"/>` +
      `<path d="M6.5 13.5h11"/><path d="m9 11.6-1.9 1.9L9 15.4"/><path d="m15 11.6 1.9 1.9-1.9 1.9"/>` +
      `<path d="M5.5 6h13"/>`,
  },
  {
    id: "net:bridge",
    name: "Bridge",
    body:
      `<path d="M2.5 17.5a9.5 9.5 0 0 1 19 0"/><path d="M2.5 17.5h19"/>` +
      `<path d="M7 17.5v-3.3M12 17.5v-5.1M17 17.5v-3.3"/>`,
  },
  {
    id: "net:modem",
    name: "Modem",
    body:
      `<rect x="2.5" y="12" width="19" height="7" rx="1.6"/>` +
      `<path d="M5.6 15.5h.01M8.4 15.5h.01M11.2 15.5h.01"/><path d="M15.5 15.5h3.4"/>` +
      `<path d="M6.5 8.8c1.6-2.2 3.3-2.2 5 0s3.4 2.2 5 0"/>`,
  },
  {
    id: "net:patch-panel",
    name: "Patch panel",
    body:
      `<rect x="2.5" y="7.5" width="19" height="9" rx="1.4"/>` +
      `<path d="M5.4 10.6v3M8.2 10.6v3M11 10.6v3M13.8 10.6v3M16.6 10.6v3M19.4 10.6v3"/>` +
      `<path d="M2.5 19.2h19"/>`,
  },
  {
    id: "net:rack",
    name: "Rack",
    body:
      `<rect x="4.5" y="2.5" width="15" height="19" rx="1.6"/>` +
      `<path d="M4.5 7.2h15M4.5 11.9h15M4.5 16.6h15"/>` +
      `<path d="M7 4.8h.01M7 9.5h.01M7 14.2h.01M7 18.9h.01"/>`,
  },
  {
    id: "net:storage",
    name: "Storage array",
    body:
      `<ellipse cx="12" cy="6.2" rx="7.5" ry="2.7"/>` +
      `<path d="M4.5 6.2v5.2a7.5 2.7 0 0 0 15 0V6.2"/>` +
      `<path d="M4.5 11.4v5.2a7.5 2.7 0 0 0 15 0v-5.2"/>` +
      `<path d="M8.2 8.4h.01M8.2 13.6h.01"/>`,
  },
  {
    id: "net:tape",
    name: "Tape library",
    body:
      `<rect x="2.5" y="5.5" width="19" height="13" rx="2"/>` +
      `<circle cx="8.8" cy="11.6" r="3"/><circle cx="16" cy="11.6" r="2.2"/>` +
      `<path d="M8.8 11.6h.01M16 11.6h.01"/><path d="M8.8 8.6h7.2"/>`,
  },
  {
    id: "net:workstation",
    name: "Workstation",
    body:
      `<rect x="2.5" y="4.5" width="19" height="12" rx="1.6"/>` +
      `<path d="M9 20.5h6"/><path d="M12 16.5v4"/><path d="M5.6 7.4h6.6"/><path d="M5.6 10h4.4"/>`,
  },
  {
    id: "net:ip-phone",
    name: "IP phone",
    body:
      `<rect x="4.5" y="8.5" width="15" height="11" rx="1.8"/>` +
      `<path d="M4.5 12.5h15"/><path d="M7.5 15.5h.01M12 15.5h.01M16.5 15.5h.01"/>` +
      `<path d="M8 8.5V6.2a1.6 1.6 0 0 1 1.6-1.7h4.8A1.6 1.6 0 0 1 16 6.2v2.3"/>`,
  },
  {
    id: "net:internet",
    name: "Internet",
    body:
      `<circle cx="12" cy="12" r="9.2"/><path d="M2.8 12h18.4"/>` +
      `<path d="M12 2.8a13.4 13.4 0 0 1 0 18.4 13.4 13.4 0 0 1 0-18.4"/>` +
      `<path d="M4.8 6.6a15 15 0 0 0 14.4 0M4.8 17.4a15 15 0 0 1 14.4 0"/>`,
  },
  {
    id: "net:vpn-tunnel",
    name: "VPN tunnel",
    body:
      `<path d="M6.5 18.5V12a5.5 5.5 0 0 1 11 0v6.5"/>` +
      `<path d="M2.5 18.5h19"/><path d="M10.2 18.5V12a1.8 1.8 0 0 1 3.6 0v6.5"/>` +
      `<path d="M9 8.4h6"/>`,
  },
  {
    id: "net:gateway",
    name: "Gateway",
    body:
      `<path d="M4.5 20.5V9.6a7.5 7.5 0 0 1 15 0v10.9"/>` +
      `<path d="M2.5 20.5h19"/>` +
      `<path d="M9.6 20.5v-5.2a2.4 2.4 0 0 1 4.8 0v5.2"/>` +
      `<path d="M8.4 9.6h7.2"/>`,
  },
  {
    id: "net:proxy",
    name: "Proxy",
    body:
      `<rect x="8.5" y="8.5" width="7" height="7" rx="1.4"/>` +
      `<path d="M2.5 12h6"/><path d="M15.5 12h6"/>` +
      `<path d="m6.2 9.6 2.3 2.4-2.3 2.4"/><path d="m19.8 9.6-2.3 2.4 2.3 2.4"/>`,
  },
  {
    id: "net:cloud-net",
    name: "Network cloud",
    body:
      `<path d="M6.6 18.5a4.4 4.4 0 0 1-.5-8.8 5.8 5.8 0 0 1 11-1.6 3.9 3.9 0 0 1 .4 7.8"/>` +
      `<path d="M6.6 18.5h11"/>` +
      `<path d="M9.4 14.2h5.2"/><path d="m12 11.6 2.6 2.6L12 16.8"/>`,
  },
];

for (const shape of TOPOLOGY) {
  out.push({
    id: shape.id,
    name: shape.name,
    set: "net",
    group: "topology",
    viewBox: "0 0 24 24",
    body: shape.body,
    render: "stroke",
  });
}

const MDI_NETWORK: [string, string, string][] = [
  // gear
  ["router-network", "Router (network)", "gear"],
  ["router", "Router (box)", "gear"],
  ["router-wireless", "Wireless router", "gear"],
  ["router-wireless-settings", "Router settings", "gear"],
  ["access-point-network", "Access point", "gear"],
  ["access-point", "Access point (radio)", "gear"],
  ["switch", "Switch (toggle)", "gear"],
  ["server-network", "Server", "gear"],
  ["server-network-off", "Server down", "gear"],
  ["server-security", "Hardened server", "gear"],
  ["nas", "NAS", "gear"],
  ["hub", "Hub", "gear"],
  ["chip", "Appliance", "gear"],
  ["gate-nand", "Gateway (logic)", "gear"],
  ["scale-balance", "Load balancer", "gear"],
  ["expansion-card", "Line card", "gear"],
  ["expansion-card-variant", "Interface card", "gear"],
  ["harddisk", "Disk", "gear"],
  ["database-outline", "Database", "gear"],
  ["tape-drive", "Tape drive", "gear"],
  ["printer", "Network printer", "gear"],
  ["cctv", "Camera", "gear"],
  ["antenna", "Antenna", "gear"],
  ["satellite-uplink", "Satellite uplink", "gear"],
  ["radio-tower", "Radio tower", "gear"],
  ["power-plug", "Power", "gear"],
  ["battery-charging-high", "UPS", "gear"],
  ["fan", "Cooling", "gear"],

  // endpoints
  ["desktop-classic", "Workstation", "endpoint"],
  ["desktop-tower-monitor", "Desktop", "endpoint"],
  ["laptop", "Laptop", "endpoint"],
  ["cellphone", "Handset", "endpoint"],
  ["tablet", "Tablet", "endpoint"],
  ["deskphone", "IP phone", "endpoint"],
  ["phone-classic", "Analogue phone", "endpoint"],
  ["printer-outline", "Printer", "endpoint"],
  ["television", "Display", "endpoint"],
  ["watch", "Wearable", "endpoint"],
  ["robot-industrial", "Industrial device", "endpoint"],
  ["thermostat", "Sensor", "endpoint"],
  ["home-automation", "Building system", "endpoint"],

  // links and topology
  ["lan-connect", "LAN up", "topology"],
  ["lan-disconnect", "LAN down", "topology"],
  ["lan-pending", "LAN pending", "topology"],
  ["ethernet", "Ethernet", "topology"],
  ["ethernet-cable", "Ethernet cable", "topology"],
  ["ethernet-cable-off", "Cable unplugged", "topology"],
  ["cable-data", "Data cable", "topology"],
  ["ip-network", "IP network", "topology"],
  ["ip-network-outline", "IP network (outline)", "topology"],
  ["ip", "IP", "topology"],
  ["sitemap-outline", "Topology", "topology"],
  ["transit-connection-variant", "Transit", "topology"],
  ["transit-connection-horizontal", "Peering", "topology"],
  ["wan", "WAN", "topology"],
  ["web", "Internet", "topology"],
  ["cloud-outline", "Cloud", "topology"],
  ["cloud-sync-outline", "Cloud sync", "topology"],
  ["wifi", "Wi-Fi", "topology"],
  ["wifi-strength-4", "Wi-Fi (strong)", "topology"],
  ["signal-cellular-3", "Cellular", "topology"],
  ["radio-tower", "Broadcast", "topology"],
  ["swap-horizontal", "Bidirectional", "topology"],
  ["arrow-decision", "Routing decision", "topology"],
  ["call-split", "Split", "topology"],
  ["call-merge", "Merge", "topology"],
  ["source-branch", "Branch", "topology"],
  ["vector-polyline", "Path", "topology"],

  // security
  ["security-network", "Secured network", "security"],
  ["shield-lock-outline", "Shielded", "security"],
  ["shield-key-outline", "Key material", "security"],
  ["vpn", "VPN", "security"],
  ["security", "Security", "security"],
  ["folder-network-outline", "Shared segment", "security"],
  ["account-network-outline", "Identity", "security"],
  ["certificate-outline", "Certificate", "security"],
  ["key-chain-variant", "Credentials", "security"],
  ["incognito", "Anonymous", "security"],
  ["bug-check-outline", "Threat cleared", "security"],
  ["alert-decagram-outline", "Alert", "security"],

  // services
  ["dns-outline", "DNS", "service"],
  ["email-outline", "Mail", "service"],
  ["api", "API", "service"],
  ["web-box", "Web service", "service"],
  ["file-cloud-outline", "File service", "service"],
  ["clock-fast", "Cache", "service"],
  ["timeline-clock-outline", "NTP", "service"],
  ["playlist-check", "Queue", "service"],
  ["monitor-dashboard", "Monitoring", "service"],
  ["chart-timeline-variant", "Telemetry", "service"],
  ["message-processing-outline", "Messaging", "service"],
  ["account-group-outline", "Directory", "service"],
];

for (const [name, label, group] of MDI_NETWORK) {
  take(mdi, "mdi", name, {
    id: `net:${name}`,
    label,
    setId: "net",
    group: `net-${group}`,
    render: "fill",
  });
}

/* ------------------------------- iso ------------------------------- */

/**
 * The drawn-in-perspective network set.
 *
 * A rack diagram reads as hardware, not as line art: a switch is a
 * flat box seen from above, a core switch wears a red top, a firewall
 * is a brick wall. That is the language Cisco's own topology artwork
 * speaks, and since nobody licenses that for redistribution, this
 * draws its own in the same dimetric projection.
 *
 * Everything is generated from a handful of primitives, so the whole
 * set shares one light source, one palette and one angle.
 */

/** 2:1 dimetric — 30 degrees off the horizontal, as icon sets draw it. */
const ISO_X = 0.866;
const ISO_Y = 0.5;

interface Pen {
  parts: string[];
  points: [number, number][];
}

function pen(): Pen {
  return { parts: [], points: [] };
}

/** A point in the box's own space, projected onto the page. */
function project(x: number, y: number, z: number): [number, number] {
  return [(x - y) * ISO_X, (x + y) * ISO_Y - z];
}

function shape(pen: Pen, corners: [number, number, number][], fill: string, extra = ""): void {
  const points = corners.map(([x, y, z]) => project(x, y, z));
  pen.points.push(...points);
  pen.parts.push(
    `<path d="M ${points.map(([px, py]) => `${round(px)} ${round(py)}`).join(" L ")} Z" fill="${fill}"${extra}/>`,
  );
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

interface Shades {
  top: string;
  right: string;
  left: string;
}

const BLUE: Shades = { top: "#5cb3e8", right: "#2f86c8", left: "#1d6ba6" };
const RED: Shades = { top: "#ef5f5f", right: "#d33636", left: "#a82424" };
const SLATE: Shades = { top: "#c3cfdd", right: "#93a3b6", left: "#6f8095" };
const GREY: Shades = { top: "#e2e8f0", right: "#b6c1cf", left: "#93a0b1" };
const GREEN: Shades = { top: "#67cf90", right: "#34a866", left: "#218a4f" };
const VIOLET: Shades = { top: "#b47ad6", right: "#8f4fb8", left: "#713b95" };

/** A box standing on the floor at (x, y), drawn back to front. */
function box(
  pen: Pen,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  h: number,
  shades: Shades,
): void {
  const x1 = x + w;
  const y1 = y + d;
  const z1 = z + h;
  shape(pen, [[x, y1, z1], [x1, y1, z1], [x1, y1, z], [x, y1, z]], shades.left);
  shape(pen, [[x1, y, z1], [x1, y1, z1], [x1, y1, z], [x1, y, z]], shades.right);
  shape(pen, [[x, y, z1], [x1, y, z1], [x1, y1, z1], [x, y1, z1]], shades.top);
}

/** A flat panel lying on a box's top face — ports, vents, a logo. */
function panel(
  pen: Pen,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  fill: string,
  opacity = 1,
): void {
  shape(
    pen,
    [[x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z]],
    fill,
    opacity < 1 ? ` opacity="${opacity}"` : "",
  );
}

/** A row of ports across the front of a chassis. */
function ports(pen: Pen, x: number, y: number, z: number, count: number, step = 3): void {
  for (let index = 0; index < count; index += 1) {
    panel(pen, x + index * step, y, z, step * 0.6, 2.4, "#0f2438", 0.55);
  }
}

/**
 * An arrow lying on a box's top face, from one point to another in the
 * box's own space, so it turns with the box.
 */
function arrow(
  pen: Pen,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  z: number,
  fill: string,
  shaft = 1.9,
  headW = 5,
  headL = 5.2,
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const nx = -uy;
  const ny = ux;
  const hx = bx - ux * headL;
  const hy = by - uy * headL;
  const s = shaft / 2;
  const w = headW / 2;
  shape(
    pen,
    [
      [ax + nx * s, ay + ny * s, z],
      [hx + nx * s, hy + ny * s, z],
      [hx + nx * w, hy + ny * w, z],
      [bx, by, z],
      [hx - nx * w, hy - ny * w, z],
      [hx - nx * s, hy - ny * s, z],
      [ax - nx * s, ay - ny * s, z],
    ],
    fill,
  );
}

/** The four-way star a router wears. */
function routerArrows(pen: Pen, cx: number, cy: number, z: number, reach: number, fill: string): void {
  arrow(pen, cx, cy, cx + reach, cy, z, fill);
  arrow(pen, cx, cy, cx - reach, cy, z, fill);
  arrow(pen, cx, cy, cx, cy + reach, z, fill);
  arrow(pen, cx, cy, cx, cy - reach, z, fill);
}

/** The two arrows passing each other that mean "switch". */
function switchArrows(pen: Pen, cx: number, cy: number, z: number, reach: number, fill: string): void {
  arrow(pen, cx - reach, cy - 3.2, cx + reach, cy - 3.2, z, fill);
  arrow(pen, cx + reach, cy + 3.2, cx - reach, cy + 3.2, z, fill);
}

/** Wraps what a pen drew in a viewBox that fits it, with a little air. */
function finish(pen: Pen, pad = 2): { viewBox: string; body: string } {
  const xs = pen.points.map(([x]) => x);
  const ys = pen.points.map(([, y]) => y);
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const width = Math.max(...xs) - minX + pad;
  const height = Math.max(...ys) - minY + pad;
  return {
    viewBox: `${round(minX)} ${round(minY)} ${round(width)} ${round(height)}`,
    body: pen.parts.join(""),
  };
}

interface IsoIcon {
  id: string;
  name: string;
  group: string;
  draw: (pen: Pen) => void;
}

/** A chassis: a wide flat box with a row of ports along the front. */
function chassis(pen: Pen, h: number, shades: Shades, portCount = 6): void {
  box(pen, 0, 0, 0, 34, 20, h, shades);
  ports(pen, 3, 20.01, h * 0.45, portCount, 4.4);
}

const ISO: IsoIcon[] = [
  {
    id: "iso:switch",
    name: "Switch",
    group: "iso-core",
    draw: (p) => {
      chassis(p, 5, BLUE, 6);
      switchArrows(p, 17, 10, 5.01, 7, "#ffffff");
    },
  },
  {
    id: "iso:switch-l3",
    name: "Layer 3 switch",
    group: "iso-core",
    draw: (p) => {
      box(p, 0, 0, 0, 34, 20, 5, BLUE);
      box(p, 1, 1, 5, 32, 18, 4, RED);
      switchArrows(p, 17, 10, 9.01, 7, "#ffffff");
    },
  },
  {
    id: "iso:switch-core",
    name: "Core switch",
    group: "iso-core",
    draw: (p) => {
      box(p, 0, 0, 0, 34, 22, 12, BLUE);
      ports(p, 3, 22.01, 3, 7, 4.2);
      box(p, 1, 1, 12, 32, 20, 5, RED);
      routerArrows(p, 17, 11, 17.01, 8.5, "#ffffff");
    },
  },
  {
    id: "iso:switch-stack",
    name: "Switch stack",
    group: "iso-core",
    draw: (p) => {
      box(p, 0, 0, 0, 34, 20, 4, SLATE);
      box(p, 0, 0, 5, 34, 20, 4, BLUE);
      box(p, 0, 0, 10, 34, 20, 4, BLUE);
      switchArrows(p, 17, 10, 14.01, 7, "#ffffff");
    },
  },
  {
    id: "iso:router",
    name: "Router",
    group: "iso-core",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 24, 9, BLUE);
      ports(p, 3, 24.01, 2.4, 5, 4.6);
      routerArrows(p, 15, 12, 9.01, 9, "#ffffff");
    },
  },
  {
    id: "iso:router-wan",
    name: "WAN router",
    group: "iso-core",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 24, 9, SLATE);
      ports(p, 3, 24.01, 2.4, 5, 4.6);
      routerArrows(p, 15, 12, 9.01, 9, "#ffffff");
      box(p, 11, 9, 9, 8, 6, 7, BLUE);
    },
  },
  {
    id: "iso:firewall",
    name: "Firewall",
    group: "iso-security",
    draw: (p) => {
      // A brick wall, courses offset the way a wall is actually laid.
      const rows = 4;
      const rowH = 4.6;
      for (let row = 0; row < rows; row += 1) {
        const z = row * rowH;
        const offset = row % 2 ? -3.5 : 0;
        for (let brick = -1; brick < 4; brick += 1) {
          const x = offset + brick * 7;
          const from = Math.max(0, x);
          const to = Math.min(28, x + 6.4);
          if (to <= from) continue;
          shape(
            p,
            [
              [from, 0, z + rowH - 0.6],
              [to, 0, z + rowH - 0.6],
              [to, 0, z],
              [from, 0, z],
            ],
            row % 2 ? "#d9542c" : "#e8663c",
          );
        }
      }
      shape(p, [[0, 0, rows * rowH], [28, 0, rows * rowH], [28, 0, 0], [0, 0, 0]], "none",
        ` stroke="#a63d1c" stroke-width="0.8"`);
    },
  },
  {
    id: "iso:firewall-ha",
    name: "Firewall pair",
    group: "iso-security",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 20, 5, { top: "#f08a5f", right: "#d9542c", left: "#a63d1c" });
      box(p, 0, 0, 6, 30, 20, 5, { top: "#f08a5f", right: "#d9542c", left: "#a63d1c" });
      panel(p, 6, 8, 11.01, 18, 4, "#ffffff", 0.8);
    },
  },
  {
    id: "iso:waf",
    name: "Web application firewall",
    group: "iso-security",
    draw: (p) => {
      box(p, 0, 0, 0, 26, 22, 10, VIOLET);
      panel(p, 4, 4, 10.01, 18, 14, "#ffffff", 0.22);
      panel(p, 11.5, 4, 10.02, 3, 14, "#ffffff", 0.85);
      panel(p, 4, 10.5, 10.02, 18, 3, "#ffffff", 0.85);
    },
  },
  {
    id: "iso:ids",
    name: "IDS / IPS",
    group: "iso-security",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 20, 6, SLATE);
      panel(p, 8, 5, 6.01, 14, 10, "#1d6ba6");
      panel(p, 11, 8, 6.02, 8, 4, "#ffffff");
    },
  },
  {
    id: "iso:load-balancer",
    name: "Load balancer",
    group: "iso-service",
    draw: (p) => {
      box(p, 0, 0, 0, 32, 20, 7, GREEN);
      routerArrows(p, 16, 10, 7.01, 8, "#ffffff");
    },
  },
  {
    id: "iso:proxy",
    name: "Proxy",
    group: "iso-service",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 20, 7, SLATE);
      panel(p, 5, 8.5, 7.01, 9, 3, "#ffffff", 0.9);
      panel(p, 17, 8.5, 7.01, 9, 3, "#ffffff", 0.9);
    },
  },
  {
    id: "iso:gateway",
    name: "Gateway",
    group: "iso-service",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 22, 8, BLUE);
      panel(p, 4, 4, 8.01, 22, 14, "#ffffff", 0.22);
      routerArrows(p, 15, 11, 8.02, 7.5, "#ffffff");
    },
  },
  {
    id: "iso:vpn",
    name: "VPN concentrator",
    group: "iso-service",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 20, 8, VIOLET);
      panel(p, 6, 6, 8.01, 18, 8, "#ffffff", 0.25);
      panel(p, 13, 4, 8.02, 4, 12, "#ffffff", 0.9);
    },
  },
  {
    id: "iso:server",
    name: "Server",
    group: "iso-compute",
    draw: (p) => {
      box(p, 0, 0, 0, 16, 18, 30, BLUE);
      for (let slot = 0; slot < 4; slot += 1) {
        panel(p, 2, 18.01, 22 - slot * 6, 12, 3.4, "#0f2438");
      }
    },
  },
  {
    id: "iso:server-pair",
    name: "Server pair",
    group: "iso-compute",
    draw: (p) => {
      box(p, 0, 0, 0, 14, 16, 28, BLUE);
      box(p, 17, 0, 0, 14, 16, 28, BLUE);
      for (let slot = 0; slot < 3; slot += 1) {
        panel(p, 2, 16.01, 20 - slot * 6, 10, 3, "#0f2438");
        panel(p, 19, 16.01, 20 - slot * 6, 10, 3, "#0f2438");
      }
    },
  },
  {
    id: "iso:hypervisor",
    name: "Hypervisor host",
    group: "iso-compute",
    draw: (p) => {
      box(p, 0, 0, 0, 34, 20, 6, SLATE);
      box(p, 3, 3, 6, 11, 14, 20, BLUE);
      box(p, 18, 3, 6, 11, 14, 20, BLUE);
      panel(p, 4, 17.01, 18, 9, 3, "#0f2438");
      panel(p, 19, 17.01, 18, 9, 3, "#0f2438");
    },
  },
  {
    id: "iso:rack",
    name: "Rack",
    group: "iso-compute",
    draw: (p) => {
      box(p, 0, 0, 0, 20, 18, 36, GREY);
      for (let slot = 0; slot < 5; slot += 1) {
        panel(p, 2, 18.01, 30 - slot * 6, 16, 4, slot % 2 ? "#2f86c8" : "#6f8095");
      }
    },
  },
  {
    id: "iso:storage",
    name: "Storage array",
    group: "iso-storage",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 20, 16, SLATE);
      for (let slot = 0; slot < 3; slot += 1) {
        panel(p, 3, 20.01, 11 - slot * 5, 24, 3.4, "#1d6ba6");
      }
    },
  },
  {
    id: "iso:san-switch",
    name: "SAN switch",
    group: "iso-storage",
    draw: (p) => {
      box(p, 0, 0, 0, 32, 20, 6, { top: "#f7d154", right: "#e0ac13", left: "#b6890c" });
      ports(p, 3, 20.01, 1.6, 7, 4);
      switchArrows(p, 16, 10, 6.01, 6.5, "#7a5c00");
    },
  },
  {
    id: "iso:database",
    name: "Database",
    group: "iso-storage",
    draw: (p) => {
      box(p, 0, 0, 0, 22, 20, 6, BLUE);
      box(p, 0, 0, 7, 22, 20, 6, BLUE);
      box(p, 0, 0, 14, 22, 20, 6, BLUE);
    },
  },
  {
    id: "iso:tape",
    name: "Tape library",
    group: "iso-storage",
    draw: (p) => {
      box(p, 0, 0, 0, 24, 18, 26, GREY);
      panel(p, 3, 18.01, 14, 18, 8, "#6f8095");
      panel(p, 6, 18.02, 16, 4, 4, "#2f86c8");
      panel(p, 14, 18.02, 16, 4, 4, "#2f86c8");
    },
  },
  {
    id: "iso:wireless-ap",
    name: "Wireless access point",
    group: "iso-access",
    draw: (p) => {
      box(p, 0, 0, 0, 24, 24, 4, GREY);
      box(p, 9, 9, 4, 6, 6, 3, BLUE);
      panel(p, 4, 4, 4.01, 16, 16, "#2f86c8", 0.25);
    },
  },
  {
    id: "iso:wireless-controller",
    name: "Wireless controller",
    group: "iso-access",
    draw: (p) => {
      box(p, 0, 0, 0, 32, 20, 6, BLUE);
      panel(p, 6, 6, 6.01, 20, 8, "#ffffff", 0.3);
      panel(p, 14, 4, 6.02, 4, 12, "#ffffff", 0.9);
    },
  },
  {
    id: "iso:workstation",
    name: "Workstation",
    group: "iso-access",
    draw: (p) => {
      box(p, 4, 6, 0, 18, 12, 2, SLATE);
      box(p, 11, 11, 2, 4, 3, 5, SLATE);
      box(p, 0, 2, 7, 26, 2, 17, GREY);
      shape(p, [[0.4, 1.99, 22.4], [25.6, 1.99, 22.4], [25.6, 1.99, 8.6], [0.4, 1.99, 8.6]], "#2f86c8");
    },
  },
  {
    id: "iso:laptop",
    name: "Laptop",
    group: "iso-access",
    draw: (p) => {
      box(p, 0, 0, 0, 26, 18, 1.6, GREY);
      panel(p, 2, 2, 1.61, 22, 14, "#93a0b1");
      box(p, 0, 17, 1.6, 26, 1.6, 15, GREY);
      shape(p, [[0.6, 17.5, 15.6], [25.4, 17.5, 15.6], [25.4, 17.5, 2.6], [0.6, 17.5, 2.6]], "#2f86c8");
    },
  },
  {
    id: "iso:ip-phone",
    name: "IP phone",
    group: "iso-access",
    draw: (p) => {
      box(p, 0, 0, 0, 20, 18, 3, GREY);
      panel(p, 3, 3, 3.01, 14, 6, "#2f86c8");
      box(p, 2, 11, 3, 16, 4, 3, SLATE);
    },
  },
  {
    id: "iso:printer",
    name: "Printer",
    group: "iso-access",
    draw: (p) => {
      box(p, 0, 0, 0, 24, 18, 9, GREY);
      panel(p, 3, 18.01, 2.5, 18, 3, "#6f8095");
      box(p, 2, 3, 9, 20, 12, 2, SLATE);
      panel(p, 5, 6, 11.01, 14, 6, "#ffffff", 0.85);
    },
  },
  {
    id: "iso:patch-panel",
    name: "Patch panel",
    group: "iso-cabling",
    draw: (p) => {
      box(p, 0, 0, 0, 34, 16, 4, GREY);
      for (let port = 0; port < 8; port += 1) {
        panel(p, 2 + port * 4, 16.01, 1, 2.6, 2, "#6f8095");
      }
      switchArrows(p, 17, 8, 4.01, 6, "#93a0b1");
    },
  },
  {
    id: "iso:modem",
    name: "Modem",
    group: "iso-cabling",
    draw: (p) => {
      box(p, 0, 0, 0, 26, 18, 5, SLATE);
      panel(p, 4, 5, 5.01, 18, 3, "#1d6ba6");
      panel(p, 4, 10, 5.01, 8, 3, "#67cf90");
    },
  },
  {
    id: "iso:hub",
    name: "Hub",
    group: "iso-cabling",
    draw: (p) => {
      box(p, 0, 0, 0, 30, 20, 5, GREY);
      panel(p, 6, 8.5, 5.01, 18, 3, "#93a0b1");
    },
  },
  {
    id: "iso:cloud",
    name: "Cloud",
    group: "iso-wan",
    draw: (p) => {
      // Flat, not projected: a cloud has no edges to catch the light.
      p.points.push([0, 0], [64, 40]);
      p.parts.push(
        `<path d="M14 33h36a11 11 0 0 0 1.4-21.9A15 15 0 0 0 23.6 8.4 12 12 0 0 0 12.4 22 ` +
          `10 10 0 0 0 14 33Z" fill="#9fd8f2" stroke="#4aa3d4" stroke-width="1.6" ` +
          `stroke-linejoin="round"/>`,
      );
    },
  },
  {
    id: "iso:internet",
    name: "Internet",
    group: "iso-wan",
    draw: (p) => {
      p.points.push([0, 0], [64, 44]);
      p.parts.push(
        `<path d="M14 34h36a11 11 0 0 0 1.4-21.9A15 15 0 0 0 23.6 9.4 12 12 0 0 0 12.4 23 ` +
          `10 10 0 0 0 14 34Z" fill="#9fd8f2" stroke="#4aa3d4" stroke-width="1.6" stroke-linejoin="round"/>`,
        `<circle cx="32" cy="22" r="8.5" fill="none" stroke="#1d6ba6" stroke-width="1.4"/>`,
        `<path d="M32 13.5v17M23.5 22h17M32 13.5c3 3.4 3 13.6 0 17M32 13.5c-3 3.4-3 13.6 0 17" ` +
          `fill="none" stroke="#1d6ba6" stroke-width="1.2"/>`,
      );
    },
  },
  {
    id: "iso:wan",
    name: "WAN cloud",
    group: "iso-wan",
    draw: (p) => {
      p.points.push([0, 0], [64, 44]);
      p.parts.push(
        `<path d="M14 34h36a11 11 0 0 0 1.4-21.9A15 15 0 0 0 23.6 9.4 12 12 0 0 0 12.4 23 ` +
          `10 10 0 0 0 14 34Z" fill="#cfe9f8" stroke="#4aa3d4" stroke-width="1.6" stroke-linejoin="round"/>`,
        `<path d="M18 26l6-9 5 6 5-8 6 11" fill="none" stroke="#c00000" stroke-width="2" ` +
          `stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    },
  },
];

for (const icon of ISO) {
  const p = pen();
  icon.draw(p);
  const { viewBox, body } = finish(p);
  out.push({
    id: icon.id,
    name: icon.name,
    set: "iso",
    group: icon.group,
    viewBox,
    body,
    render: "color",
  });
}

/* ----------------------------- material ---------------------------- *
 *
 * A second general set, wider than Lucide and drawn solid rather than
 * as line art, so a diagram can mix a filled glyph into a row of
 * outlines when it needs the weight.
 * ------------------------------------------------------------------ */

const MATERIAL: Record<string, string[]> = {
  device: [
    "monitor", "monitor-multiple", "laptop", "desktop-tower", "cellphone", "tablet-android",
    "watch-variant", "television-classic", "printer", "scanner", "keyboard", "mouse",
    "headphones", "microphone", "speaker", "camera", "video", "usb-flash-drive", "sd",
    "battery", "power-plug", "lightbulb-on", "fan", "air-conditioner", "washing-machine",
    "robot-vacuum", "cast", "bluetooth", "nfc", "remote", "projector-screen", "gamepad-variant",
  ],
  place: [
    "home-outline", "office-building", "factory", "warehouse", "store", "bank", "school",
    "hospital-building", "church", "city", "map-marker", "map", "earth", "flag", "road-variant",
    "bridge", "tower-fire", "warehouse", "domain", "garage", "server-plus",
  ],
  flow: [
    "arrow-right-bold", "arrow-left-bold", "arrow-up-bold", "arrow-down-bold",
    "arrow-right-bold-circle-outline", "arrow-decision-outline", "source-fork",
    "check-circle-outline", "close-circle-outline", "alert-circle-outline",
    "information-outline", "help-circle-outline", "progress-check", "progress-clock",
    "progress-alert", "sync", "autorenew", "repeat", "play-circle-outline", "pause-circle-outline",
    "stop-circle-outline", "skip-forward-outline", "timer-outline", "calendar-check-outline",
    "clipboard-check-outline", "format-list-numbered", "sitemap", "graph-outline",
    "state-machine", "vector-triangle", "swap-vertical-bold",
  ],
  data: [
    "database", "database-search-outline", "database-sync-outline", "table", "table-large",
    "file-document-outline", "file-chart-outline", "folder-outline", "folder-network-outline",
    "archive-outline", "cloud-upload-outline", "cloud-download-outline", "download-outline",
    "upload-outline", "code-json", "code-braces", "console", "function-variant",
    "chart-line", "chart-bar", "chart-pie", "chart-donut", "chart-bubble", "chart-scatter-plot",
    "chart-gantt", "chart-sankey", "counter", "calculator-variant-outline",
  ],
  people: [
    "account", "account-multiple", "account-group", "account-tie", "account-hard-hat",
    "account-key", "account-cog", "account-search", "account-question", "badge-account-outline",
    "card-account-details-outline", "human-greeting", "human-queue", "handshake-outline",
    "school-outline", "brain", "robot-outline", "face-agent",
  ],
  media: [
    "image-outline", "image-multiple-outline", "movie-outline", "music-note", "microphone-outline",
    "volume-high", "camera-outline", "palette", "brush", "format-text", "format-bold",
    "format-italic", "format-align-left", "format-align-center", "format-quote-close",
    "link-variant", "attachment", "magnify", "filter-variant", "sort", "tune", "cog-outline",
    "dots-horizontal", "menu", "plus", "minus", "pencil-outline", "delete-outline",
    "content-copy", "content-paste", "eye-outline", "star-outline", "heart-outline",
    "bookmark-outline", "bell-outline", "tag-outline", "calendar-outline", "clock-outline",
  ],
};

for (const [group, names] of Object.entries(MATERIAL)) {
  for (const name of names) {
    take(mdi, "mdi", name, {
      id: `material:${name}`,
      setId: "material",
      group: `mat-${group}`,
      render: "fill",
    });
  }
}

/* ------------------------------- aws ------------------------------- */

const AWS = Object.keys(logos.icons)
  .filter((name) => name.startsWith("aws-"))
  .sort();

for (const name of AWS) {
  take(logos, "logos", name, {
    id: `aws:${name.slice(4)}`,
    label: title(name.slice(4)),
    setId: "aws",
    group: "aws",
    render: "color",
  });
}

/* ------------------------------ cloud ------------------------------ */

const CLOUD: [string, string, string][] = [
  ["microsoft-azure", "Azure", "azure"],
  ["azure-icon", "Azure mark", "azure"],
  ["microsoft", "Microsoft", "azure"],
  ["microsoft-windows-icon", "Windows", "azure"],
  ["google-cloud", "Google Cloud", "gcp"],
  ["google-cloud-platform", "Google Cloud Platform", "gcp"],
  ["google-cloud-functions", "Cloud Functions", "gcp"],
  ["google-cloud-run", "Cloud Run", "gcp"],
  ["firebase", "Firebase", "gcp"],
  ["google-analytics", "Google Analytics", "gcp"],
  ["cloudflare", "Cloudflare", "platform"],
  ["cloudflare-icon", "Cloudflare mark", "platform"],
  ["heroku-icon", "Heroku", "platform"],
  ["vercel-icon", "Vercel", "platform"],
  ["netlify-icon", "Netlify", "platform"],
  ["openstack-icon", "OpenStack", "platform"],
  ["vmware", "VMware", "platform"],
  ["digital-ocean-icon", "DigitalOcean", "platform"],
  ["linode", "Linode", "platform"],
  ["fastly", "Fastly", "platform"],
  ["akamai", "Akamai", "platform"],
  ["kubernetes", "Kubernetes", "runtime"],
  ["docker-icon", "Docker", "runtime"],
  ["helm", "Helm", "runtime"],
  ["nginx", "NGINX", "runtime"],
  ["apache", "Apache", "runtime"],
  ["envoy-icon", "Envoy", "runtime"],
  ["terraform-icon", "Terraform", "runtime"],
  ["ansible", "Ansible", "runtime"],
  ["consul", "Consul", "runtime"],
  ["vault-icon", "Vault", "runtime"],
  ["nomad-icon", "Nomad", "runtime"],
  ["jenkins", "Jenkins", "runtime"],
  ["argo-icon", "Argo", "runtime"],
  ["postgresql", "PostgreSQL", "data"],
  ["mysql-icon", "MySQL", "data"],
  ["mariadb-icon", "MariaDB", "data"],
  ["sqlite", "SQLite", "data"],
  ["mongodb-icon", "MongoDB", "data"],
  ["redis", "Redis", "data"],
  ["memcached", "Memcached", "data"],
  ["cassandra", "Cassandra", "data"],
  ["neo4j", "Neo4j", "data"],
  ["snowflake-icon", "Snowflake", "data"],
  ["elasticsearch", "Elasticsearch", "data"],
  ["opensearch-icon", "OpenSearch", "data"],
  ["kafka-icon", "Kafka", "data"],
  ["rabbitmq-icon", "RabbitMQ", "data"],
  ["nats-icon", "NATS", "data"],
  ["airflow-icon", "Airflow", "data"],
  ["spark", "Spark", "data"],
  ["grafana", "Grafana", "data"],
  ["prometheus", "Prometheus", "data"],
  ["datadog", "Datadog", "data"],
  ["sentry-icon", "Sentry", "data"],
  ["opentelemetry-icon", "OpenTelemetry", "data"],
];

for (const [name, label, group] of CLOUD) {
  take(logos, "logos", name, {
    id: `cloud:${name}`,
    label,
    setId: "cloud",
    group,
    render: "color",
  });
}

/* ------------------------------ brands ----------------------------- */

const BRANDS: [string, string][] = [
  ["cisco", "Cisco"],
  ["junipernetworks", "Juniper"],
  ["fortinet", "Fortinet"],
  ["paloaltonetworks", "Palo Alto"],
  ["f5", "F5"],
  ["ubiquiti", "Ubiquiti"],
  ["mikrotik", "MikroTik"],
  ["tplink", "TP-Link"],
  ["netgear", "Netgear"],
  ["huawei", "Huawei"],
  ["broadcom", "Broadcom"],
  ["nvidia", "NVIDIA"],
  ["intel", "Intel"],
  ["amd", "AMD"],
  ["arm", "Arm"],
  ["qualcomm", "Qualcomm"],
  ["raspberrypi", "Raspberry Pi"],
  ["synology", "Synology"],
  ["qnap", "QNAP"],
  ["westerndigital", "Western Digital"],
  ["amazonwebservices", "AWS"],
  ["microsoftazure", "Microsoft Azure"],
  ["googlecloud", "Google Cloud"],
  ["ibmcloud", "IBM Cloud"],
  ["oracle", "Oracle"],
  ["alibabacloud", "Alibaba Cloud"],
  ["digitalocean", "DigitalOcean"],
  ["hetzner", "Hetzner"],
  ["ovh", "OVH"],
  ["redhat", "Red Hat"],
  ["suse", "SUSE"],
  ["debian", "Debian"],
  ["ubuntu", "Ubuntu"],
  ["linux", "Linux"],
  ["freebsd", "FreeBSD"],
  ["proxmox", "Proxmox"],
  ["openwrt", "OpenWrt"],
  ["pfsense", "pfSense"],
  ["wireguard", "WireGuard"],
  ["openvpn", "OpenVPN"],
  ["tailscale", "Tailscale"],
  ["cloudflare", "Cloudflare"],
  ["letsencrypt", "Let's Encrypt"],
  ["okta", "Okta"],
  ["auth0", "Auth0"],
  ["keycloak", "Keycloak"],
  ["apple", "Apple"],
  ["android", "Android"],
  ["github", "GitHub"],
  ["githubactions", "GitHub Actions"],
  ["gitlab", "GitLab"],
  ["bitbucket", "Bitbucket"],
  ["jira", "Jira"],
  ["confluence", "Confluence"],
  ["slack", "Slack"],
  ["discord", "Discord"],
  ["zoom", "Zoom"],
  ["stripe", "Stripe"],
  ["paypal", "PayPal"],
  ["salesforce", "Salesforce"],
  ["sap", "SAP"],
  ["splunk", "Splunk"],
  ["snowflake", "Snowflake"],
  ["nginx", "NGINX"],
  ["apachekafka", "Apache Kafka"],
];

for (const [name, label] of BRANDS) {
  take(simple, "simple-icons", name, {
    id: `brand:${name}`,
    label,
    setId: "brand",
    group: "brand",
    render: "fill",
  });
}

/* ------------------------------------------------------------------ *
 * Cisco
 *
 * Read out of the Visio stencils in `samples/` by `cisco-icons.ts`, so
 * a network drawing can use the vendor's own artwork rather than a
 * lookalike. The stencil holds 486 masters, most of them SD-Access
 * fabric roles in every combination; what ships here is the part a
 * general network diagram reaches for, at one entry per device.
 *
 * The left-hand name is Visio's own, which is what the stencil is keyed
 * by; the right-hand pair is the id and the label the palette shows.
 * ------------------------------------------------------------------ */

const CISCO_SET: Record<string, [string, string][]> = {
  "cisco-core": [
    ["Router", "router|Router"],
    ["Router v2", "router-light|Router (outline)"],
    ["Layer 3 Switch", "l3-switch|Layer 3 switch"],
    ["Layer 2 Switch", "l2-switch|Layer 2 switch"],
    ["Layer 3 Switch Stack", "l3-stack|Layer 3 stack"],
    ["Layer 2 Switch Stack", "l2-stack|Layer 2 stack"],
    ["Chassis Based Switch", "chassis-switch|Chassis switch"],
    ["Nexus Switch", "nexus|Nexus switch"],
    ["Nexus Switch Chassis", "nexus-chassis|Nexus chassis"],
    ["Nexus vPC", "nexus-vpc|Nexus vPC"],
    ["ACI Leaf", "aci-leaf|ACI leaf"],
    ["ACI Spine", "aci-spine|ACI spine"],
    ["APIC", "apic|APIC"],
    ["Stackwise Virtual", "stackwise|StackWise Virtual"],
    ["Quad Supervisor SVL Chassis", "svl-chassis|Quad supervisor SVL"],
    ["Load Balancer", "load-balancer|Load balancer"],
    ["Server", "server|Server"],
  ],
  "cisco-wan": [
    ["Internet 1", "internet|Internet"],
    ["Internet 2", "internet-globe|Internet (globe)"],
    ["Group", "cloud|Cloud"],
    ["Cisco SD WAN Edge Router", "sdwan-edge|SD-WAN edge router"],
    ["Viptela vEdge Router", "vedge|vEdge router"],
    ["vBond", "vbond|vBond"],
    ["vManage", "vmanage|vManage"],
    ["vSmart", "vsmart|vSmart"],
    ["Transit", "transit|Transit"],
    ["Remainder of the Campus Network", "campus|Rest of the campus"],
  ],
  "cisco-wireless": [
    ["Access Point", "access-point|Access point"],
    ["Fabric Access Point", "fabric-ap|Fabric access point"],
    ["Wireless Lan Controller", "wlc|Wireless LAN controller"],
    ["Fabric WLC", "fabric-wlc|Fabric WLC"],
    ["WLC HA Pair", "wlc-ha|WLC HA pair"],
    ["Wireless User or Endpoint", "wireless-user|Wireless user"],
  ],
  "cisco-security": [
    ["Firewall", "firewall|Firewall"],
    ["Firewall v2", "firewall-light|Firewall (outline)"],
    ["Firewall HA Pair", "firewall-ha|Firewall HA pair"],
    ["Secure Firewall ASA FTD", "asa-ftd|Secure Firewall ASA/FTD"],
    ["Firepower", "firepower|Firepower"],
    ["ISE", "ise|ISE"],
    ["Secure Network Access ISE", "ise-access|Secure network access"],
    ["Trustsec", "trustsec|TrustSec"],
    ["Scalable Group Tags SGTs", "sgt|Scalable group tags"],
    ["Stealthwatch", "stealthwatch|Stealthwatch"],
    ["Flow Collector", "flow-collector|Flow collector"],
    ["Flow Sensor", "flow-sensor|Flow sensor"],
    ["UDP Director", "udp-director|UDP director"],
    ["Secure Endpoint AMP", "amp|Secure Endpoint"],
    ["Secure Malware Analytics Threatgrid", "threatgrid|Malware analytics"],
    ["Secure Web WSA", "wsa|Secure Web"],
    ["Secure Email ESA", "esa|Secure Email"],
    ["Secure Workload Tetration", "tetration|Secure Workload"],
    ["Secure Access Duo", "duo|Duo"],
    ["Secure VPN Anyconnect", "anyconnect|AnyConnect"],
    ["Umbrella", "umbrella|Umbrella"],
    ["Cloud Web Security CWS", "cws|Cloud web security"],
    ["Cloud Email Security CES", "ces|Cloud email security"],
    ["Cisco Defense Orchestrator CDO", "cdo|Defense Orchestrator"],
    ["Device Classification Deep Packet Inspection", "dpi|Deep packet inspection"],
  ],
  "cisco-fabric": [
    ["Cisco SD Access", "sd-access|SD-Access"],
    ["Fabric Site", "fabric-site|Fabric site"],
    ["Fabric Zone", "fabric-zone|Fabric zone"],
    ["Border Node Router", "border-router|Border node (router)"],
    ["Border Node Switch", "border-switch|Border node (switch)"],
    ["Control Plane Node Switch", "control-plane|Control plane node"],
    ["Edge Node", "edge-node|Edge node"],
    ["Extended Node", "extended-node|Extended node"],
    ["Policy Extended Node", "policy-extended-node|Policy extended node"],
    ["Fabric in a Box", "fabric-in-a-box|Fabric in a box"],
    ["Anycast Gateway", "anycast-gateway|Anycast gateway"],
    ["Layer 2 Virtual Network", "l2-vn|Layer 2 virtual network"],
    ["Layer 3 Virtual Network", "l3-vn|Layer 3 virtual network"],
  ],
  "cisco-manage": [
    ["Cisco DNA Center", "dna-center|DNA Center"],
    ["Cisco DNA Center Virtual Machine", "dna-center-vm|DNA Center VM"],
    ["DHCP DNS AD Services", "dhcp-dns|DHCP, DNS and AD"],
    ["Prime Infrastructure", "prime|Prime Infrastructure"],
    ["Administrator", "administrator|Administrator"],
  ],
  "cisco-endpoint": [
    ["User", "user|User"],
    ["User with Laptop", "user-laptop|User with a laptop"],
    ["Laptop", "laptop|Laptop"],
    ["Windows Laptop", "laptop-windows|Windows laptop"],
    ["Apple Laptop", "laptop-apple|Apple laptop"],
    ["Computer", "computer|Computer"],
    ["Windows Computer", "computer-windows|Windows computer"],
    ["Apple Computer", "computer-apple|Apple computer"],
    ["Tablet", "tablet|Tablet"],
    ["Android Tablet", "tablet-android|Android tablet"],
    ["Apple Tablet", "tablet-apple|Apple tablet"],
    ["Cell Phone", "cell-phone|Mobile phone"],
    ["Android Cell Phone", "cell-phone-android|Android phone"],
    ["Apple Cell Phone", "cell-phone-apple|Apple phone"],
    ["Phone", "phone|IP phone"],
    ["Telepresence", "telepresence|Telepresence"],
    ["Printer", "printer|Printer"],
    ["Cameras", "camera|IP camera"],
    ["Badge Reader", "badge-reader|Badge reader"],
    ["PCI Credit Card Reader", "card-reader|Card reader"],
    ["Inventory Scanner", "scanner|Inventory scanner"],
    ["Thermostat", "thermostat|Thermostat"],
    ["Lights", "lights|Lighting"],
    ["Healthcare 1", "healthcare|Medical device"],
    ["Machinery OT 1", "machinery|OT machinery"],
  ],
};

{
  const stencil = readCiscoStencil(join(ROOT, "samples"));
  for (const [group, entries] of Object.entries(CISCO_SET)) {
    for (const [master, spec] of entries) {
      const art = stencil.get(master);
      if (!art) {
        missing.push(`cisco/${master}`);
        continue;
      }
      const [id, label] = spec.split("|");
      out.push({
        id: `cisco:${id}`,
        name: label!,
        set: "cisco",
        group,
        viewBox: art.viewBox,
        body: art.body,
        render: "color",
      });
    }
  }
}

/* ------------------------------------------------------------------ *
 * Cisco, in raster
 *
 * The PowerPoint icon library in `samples/` is the other half of the
 * vendor's artwork, and it draws a great deal the Visio stencils never
 * did: the Nexus and NCS lines, the whole collaboration estate, the
 * storage boxes, the older WAN kit. It is PNG and cannot be anything
 * else, so it ships as PNG — inlined as a data URI like every other
 * icon here, and drawn at 128px, which is more than an icon in a
 * printed diagram ever asks for.
 *
 * `pptx-icons.ts` keys the deck by each picture's own file name; the
 * left-hand name below is that key, and the right-hand pair is the id
 * and the label the palette shows.
 * ------------------------------------------------------------------ */

const PPTX_SET: Record<string, [string, string][]> = {
  "ciscopng-core": [
    ["router", "router|Router"],
    ["rp_router", "rp-router|Route processor router"],
    ["route_switch_processor", "route-switch-processor|Route switch processor"],
    ["Cisco CSR Router", "csr-router|CSR router"],
    ["Virtual Router", "virtual-router|Virtual router"],
    ["broadband_router", "broadband-router|Broadband router"],
    ["1000", "isr-1000|Cisco 1000"],
    ["ASR5000", "asr-5500|ASR 5500"],
    ["switch", "switch|Switch"],
    ["layer3_switch", "l3-switch|Layer 3 switch"],
    ["content_switch", "content-switch|Content switch"],
    ["hub", "hub|Hub"],
    ["Device_100base_T_hub_3141", "hub-100base-t|100BASE-T hub"],
    ["nexus1000", "nexus-1000|Nexus 1000"],
    ["nexus2000", "nexus-2000|Nexus 2000"],
    ["nexus5000", "nexus-5000|Nexus 5000"],
    ["nexus7000", "nexus-7000|Nexus 7000"],
    ["virtual_nexus7000", "nexus-7000-virtual|Virtual Nexus 7000"],
    ["Cisco Nexus 9000 in NX-OS mode_", "nexus-9000|Nexus 9000 (NX-OS)"],
    ["CiscoNexus9300Series", "nexus-9300|Nexus 9300"],
    ["Cisco Nexus 9500 Series", "nexus-9500|Nexus 9500"],
    ["Catalyst 4500E Unified Access", "catalyst-4500e|Catalyst 4500E"],
    ["Instant Access System", "instant-access|Instant Access system"],
    ["Instant Access Client", "instant-access-client|Instant Access client"],
    ["Instant Access Client Poe+", "instant-access-client-poe|Instant Access client PoE+"],
    ["VSS", "vss|VSS pair"],
    ["UCS_switch", "ucs-switch|UCS fabric switch"],
    ["generic_gateway", "gateway|Gateway"],
    ["universal_gateway", "universal-gateway|Universal gateway"],
    ["content_service_router", "content-service-router|Content service router"],
    ["IOS_SLB", "ios-slb|IOS SLB"],
    ["service_module", "service-module|Service module"],
    ["AXP", "axp|AXP"],
    ["Api Controllerr", "api-controller|API controller"],
  ],
  "ciscopng-wan": [
    ["cloud_white", "cloud|Cloud"],
    ["generic_building", "building|Building"],
    ["DSLAM", "dslam|DSLAM"],
    ["DPT", "dpt|DPT ring"],
    ["FDDI_ring", "fddi|FDDI ring"],
    ["MUX", "mux|Multiplexer"],
    ["modem", "modem|Modem"],
    ["rf_modem", "rf-modem|RF modem"],
    ["UBR910", "ubr-910|uBR 910"],
    ["repeater", "repeater|Repeater"],
    ["cluster_controller", "cluster-controller|Cluster controller"],
    ["ISDN_switch", "isdn-switch|ISDN switch"],
    ["MGX_8000_multiservice_switch", "mgx-8000|MGX 8000"],
    ["satellite", "satellite|Satellite"],
    ["satellite_dish", "satellite-dish|Satellite dish"],
    ["optical_amplifier", "optical-amplifier|Optical amplifier"],
    ["optical_transport", "optical-transport|Optical transport"],
    ["NCS 2000", "ncs-2000|NCS 2000"],
    ["NCS 4000", "ncs-4000|NCS 4000"],
    ["NCS4200", "ncs-4200|NCS 4200"],
    ["NCS 6000", "ncs-6000|NCS 6000"],
  ],
  "ciscopng-wireless": [
    ["access_point", "access-point|Access point"],
    ["Dual-band Access Point", "access-point-dual-band|Dual-band access point"],
    ["Wireless LAN Controller", "wlc|Wireless LAN controller"],
    ["wireless_bridge", "wireless-bridge|Wireless bridge"],
    ["wireless_router", "wireless-router|Wireless router"],
  ],
  "ciscopng-security": [
    ["firewall", "firewall|Firewall"],
    ["pix_firewall", "pix-firewall|PIX firewall"],
    ["asa5500", "asa-5500|ASA 5500"],
    ["firewall_service_module", "firewall-service-module|Firewall service module"],
    ["router_with_firewall", "router-firewall|Router with firewall"],
    ["nac_appliance", "nac-appliance|NAC appliance"],
    ["mars", "mars|MARS"],
    ["net_ranger", "net-ranger|NetRanger"],
    ["detector", "detector|Anomaly detector"],
    ["lock", "lock|Lock"],
  ],
  "ciscopng-voice": [
    ["phone", "phone|IP phone"],
    ["IP_communicator", "ip-communicator|IP Communicator"],
    ["Device_ATA_3087", "ata|Analog telephone adapter"],
    ["call_manager", "call-manager|Call Manager"],
    ["CUCM", "cucm|Unified Communications Manager"],
    ["CUVC", "cuvc|Unified Videoconferencing"],
    ["CTMS", "ctms|TelePresence Multipoint Switch"],
    ["CTRS", "ctrs|TelePresence Recording Server"],
    ["Cisco MediaSense", "mediasense|MediaSense"],
    ["Cisco Instant Message and Presence", "im-and-presence|IM and Presence"],
    ["Cisco SRST Manager", "srst-manager|SRST Manager"],
    ["Cisco Prime Collaboration", "prime-collaboration|Prime Collaboration"],
    ["Cisco TelePresence Conductor", "telepresence-conductor|TelePresence Conductor"],
    ["Cisco Video Communications Server Control", "vcs-control|VCS Control"],
    ["Cisco Video Communications Server Expressway", "vcs-expressway|VCS Expressway"],
    ["Cisco WebEx Meeting Server", "webex-meeting-server|WebEx Meeting Server"],
    ["Media Control Unit", "media-control-unit|Media control unit"],
    ["telepresence500", "telepresence-500|TelePresence 500"],
    ["telepresence1000", "telepresence-1000|TelePresence 1000"],
    ["telepresence3000", "telepresence-3000|TelePresence 3000"],
    ["telepresence_manager", "telepresence-manager|TelePresence Manager"],
    ["XT30", "xt30|TelePresence XT30"],
    ["vidmond", "video-monitor|Video monitor"],
    ["unity_express", "unity-express|Unity Express"],
    ["unified_border_element", "cube|Unified border element"],
    ["voice_gateway", "voice-gateway|Voice gateway"],
    ["voice_router", "voice-router|Voice router"],
    ["telephony_router", "telephony-router|Telephony router"],
    ["voice_switch", "voice-switch|Voice switch"],
    ["voice_ATM_switch", "voice-atm-switch|Voice ATM switch"],
    ["PBX_switch", "pbx|PBX"],
    ["SIP_proxy_server", "sip-proxy|SIP proxy server"],
  ],
  "ciscopng-compute": [
    ["server", "server|Server"],
    ["server_farms", "server-farm|Server farm"],
    ["virtual_server", "virtual-server|Virtual server"],
    ["virtual_ACE_server", "ace-server|Virtual ACE server"],
    ["file_server", "file-server|File server"],
    ["www_server", "www-server|Web server"],
    ["content_acquirer", "content-acquirer|Content acquirer"],
    ["content_engine", "content-engine|Content engine"],
    ["ibm_mainframe", "mainframe|Mainframe"],
    ["ibm_tower", "tower-server|Tower server"],
    ["database", "database|Database"],
    ["storage_array", "storage-array|Storage array"],
    ["storage_router", "storage-router|Storage router"],
    ["tape_array", "tape-array|Tape array"],
    ["jbod", "jbod|JBOD"],
    ["fibre_channel_director", "fc-director|Fibre Channel director"],
    ["fibre_channel_fabric_switch", "fc-fabric-switch|Fibre Channel fabric switch"],
    ["fibre_channel_disk_subsystem", "fc-disk-subsystem|Fibre Channel disk subsystem"],
    ["fibre_channel_storage", "fc-storage|Fibre Channel storage"],
    ["RMA", "rma|RMA"],
  ],
  "ciscopng-endpoint": [
    ["standard_host", "host|Standard host"],
    ["laptop_3145", "laptop|Laptop"],
    ["printer", "printer|Printer"],
    ["television", "television|Television"],
    ["terminal", "terminal|Terminal"],
    ["set_top_box", "set-top-box|Set-top box"],
    ["generic", "generic|Generic device"],
  ],
};

{
  const deck = readPptxIcons(join(ROOT, "samples", "iconlibrary-production-oct2016.pptx"));
  const claimedArt = new Set<string>();
  for (const [group, entries] of Object.entries(PPTX_SET)) {
    for (const [stem, spec] of entries) {
      const art = deck.get(stem);
      if (!art) {
        missing.push(`ciscopng/${stem}`);
        continue;
      }
      claimedArt.add(stem);
      const [id, label] = spec.split("|");
      out.push({
        id: `ciscopng:${id}`,
        name: label!,
        set: "ciscopng",
        group,
        // The picture's own aspect ratio, so a wide box of a switch is
        // not stretched into a square one on the way into a node.
        viewBox: `0 0 ${art.width} ${art.height}`,
        body:
          `<image href="data:image/png;base64,${art.png.toString("base64")}" ` +
          `width="${art.width}" height="${art.height}" />`,
        render: "raster",
      });
    }
  }
  // The deck is the catalogue's checklist: anything in it nobody asked
  // for is reported, so a device is left out on purpose rather than by
  // being overlooked.
  const spare = [...deck.keys()].filter((stem) => !claimedArt.has(stem));
  if (spare.length) console.log(`pptx icons not shipped: ${spare.join(", ")}`);
}


/* ------------------------------------------------------------------ *
 * Topology Bench
 *
 * The third Cisco source, `topology-bench.zip`, is a whole diagram
 * editor in one HTML file; `topology-icons.ts` takes its artwork apart.
 * It brings three things:
 *
 *   classic   the 3015 library — the blue topology icons everybody
 *             recognises — cut out as WebP.
 *   ciscopng  the 2016 PowerPoint library again, but with its drawn
 *             status variants. Those are attached to the icons already
 *             in the set rather than shipped as a second copy, so the
 *             ids saved notes use stay exactly as they were.
 *   secadc    firewalls, load balancers and security services, drawn as
 *             vectors in the same flat style, each with its states.
 *
 * Every device also carries its *role* — router, switch, host and so on
 * — which is what picks a cable and names a port the way Packet Tracer
 * does (`shared/network.ts`).
 * ------------------------------------------------------------------ */

const BENCH_ZIP = join(ROOT, "topology-bench.zip");

/** The editor's categories, as group ids of the two sets it adds. */
function benchGroup(prefix: string, cat: string): string {
  return `${prefix}-${cat.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

/**
 * 2016 devices whose Topology Bench name is not the one the deck
 * catalogue gave them. Anything else is matched on its name.
 */
const PROD_ALIAS: Record<string, string> = {
  "100base-T": "hub-100base-t",
  ATA: "ata",
  "Catalyst 4500E Unified Access": "catalyst-4500e",
  "Cisco Instant Message and Presence": "im-and-presence",
  "Cisco Nexus 9000 in NX-OS Mode": "nexus-9000",
  "Cisco Nexus 9300 Series": "nexus-9300",
  "Cisco Nexus 9500 Series": "nexus-9500",
  "Cisco Video Communications Server Control": "vcs-control",
  "Cisco Video Communications Server Expressway": "vcs-expressway",
  CTMS: "ctms",
  CTRS: "ctrs",
  CUCM: "cucm",
  CUVC: "cuvc",
  Detector: "detector",
  DPT: "dpt",
  FDDI: "fddi",
  Generic: "generic",
  "Generic Building": "building",
  "Generic Gateway": "gateway",
  "IBM Mainframe": "mainframe",
  "IBM Tower": "tower-server",
  "MGX 8000 Multiservice Switch": "mgx-8000",
  MUX: "mux",
  "PBX Switch": "pbx",
  Phone: "phone",
  "RP Router": "rp-router",
  "Server Farms": "server-farm",
  "UCS Switch": "ucs-switch",
  Vidmond: "video-monitor",
  VSS: "vss",
  "WWW Server": "www-server",
  XT30: "xt30",
};

const squash = (text: string) => text.toLowerCase().replace(/cisco/g, "").replace(/[^a-z0-9]/g, "");

/** A picture as an icon body, drawn into the given box. */
const picture = (src: string, w: number, h: number) => `<image href="${src}" width="${w}" height="${h}" />`;

/** Where a 2016 device the deck catalogue missed goes, by its Topology Bench category. */
const PROD_GROUP: Record<string, string> = {
  Routing: "ciscopng-core",
  Switching: "ciscopng-core",
  "WAN & optical": "ciscopng-wan",
  Wireless: "ciscopng-wireless",
  Security: "ciscopng-security",
  "Voice & video": "ciscopng-voice",
  "Servers & storage": "ciscopng-compute",
};

/** The ciscopng icon a 2016 Topology Bench device is, if the deck catalogue has it. */
function findProd(name: string): Entry | undefined {
  const alias = PROD_ALIAS[name];
  if (alias) return out.find((entry) => entry.id === `ciscopng:${alias}`);
  const key = squash(name);
  return out.find(
    (entry) =>
      entry.set === "ciscopng" &&
      (squash(entry.name) === key || squash(entry.id.slice("ciscopng:".length)) === key),
  );
}

const benchGroups: Record<string, string> = {};
let cableArt: Record<string, string> = {};

if (existsSync(BENCH_ZIP)) {
  const bench = readTopologyBench(BENCH_ZIP);
  cableArt = bench.cables;
  const [classic, prod, sec] = bench.sets;

  // Recolouring decodes PNG, so the classic pictures — and the 2016
  // devices the deck catalogue has no copy of — are turned from WebP
  // into PNG here. See `webpToPng` for where that is done.
  const unmatched = (prod?.icons ?? []).filter((icon) => !findProd(icon.name));
  const toConvert = [...(classic?.icons ?? []), ...unmatched];
  const converted = webpToPng(ROOT, toConvert.map((icon) => icon.src));
  if (converted) toConvert.forEach((icon, index) => (icon.src = converted[index]!));

  for (const icon of classic?.icons ?? []) {
    const group = benchGroup("classic", icon.cat);
    benchGroups[group] = icon.cat;
    out.push({
      id: `classic:${icon.id.replace(/^c:/, "")}`,
      name: icon.name.replace(/^./, (c) => c.toUpperCase()),
      set: "classic",
      group,
      viewBox: `0 0 ${icon.w} ${icon.h}`,
      body: picture(icon.src, icon.w, icon.h),
      render: "raster",
      role: icon.role,
    });
  }

  const unmatchedProd: string[] = [];
  for (const icon of prod?.icons ?? []) {
    let entry = findProd(icon.name);
    if (!entry) {
      // A device the deck catalogue above does not name. It joins the
      // set when it could be made a PNG like the rest of it, and is
      // reported otherwise.
      if (!icon.src.startsWith("data:image/png")) {
        unmatchedProd.push(icon.name);
        continue;
      }
      entry = {
        id: `ciscopng:${icon.name.toLowerCase().replace(/^cisco /, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
        name: icon.name.replace(/^Cisco /, ""),
        set: "ciscopng",
        group: PROD_GROUP[icon.cat] ?? "ciscopng-endpoint",
        viewBox: `0 0 ${icon.w} ${icon.h}`,
        body: picture(icon.src, icon.w, icon.h),
        render: "raster",
      };
      out.push(entry);
    }
    entry.role = icon.role;
    const [, , vw, vh] = entry.viewBox.split(/\s+/).map(Number);
    entry.states = Object.fromEntries(
      Object.entries(icon.states).map(([state, src]) => [state, picture(src, vw!, vh!)]),
    );
  }

  if (unmatchedProd.length) console.log(`2016 status art with no ciscopng icon: ${unmatchedProd.join(", ")}`);

  for (const icon of sec?.icons ?? []) {
    const group = benchGroup("secadc", icon.cat);
    benchGroups[group] = icon.cat;
    const art = svgFromDataUri(icon.src);
    out.push({
      id: `secadc:${icon.id.replace(/^s:/, "")}`,
      name: icon.name,
      set: "secadc",
      group,
      viewBox: art.viewBox,
      body: art.body,
      render: "color",
      role: icon.role,
      states: Object.fromEntries(
        Object.entries(icon.states).map(([state, src]) => [state, svgFromDataUri(src).body]),
      ),
    });
  }
} else {
  missing.push("topology-bench.zip");
}

/**
 * A role for the network devices Topology Bench did not describe, read
 * off the name: good enough to pick a cable and name a port.
 */
function guessRole(entry: Entry): string {
  const name = `${entry.name} ${entry.id}`.toLowerCase();
  if (/cloud|internet/.test(name)) return "cloud";
  if (/firewall|\basa\b|\bpix\b|ips|ids\b|detector|guard|nac\b|lock/.test(name)) return "firewall";
  if (/modem|ubr|dsl/.test(name)) return "modem";
  if (/optical|ncs|ons\b|dwdm|mux|dpt|fddi|transport|amplifier/.test(name)) return "optical";
  if (/layer ?3|l3|multilayer|nexus|catalyst|core|distribution/.test(name)) return "l3switch";
  if (/router|gateway|isr|asr|csr/.test(name)) return "router";
  if (/access point|\bap\b|wlc|wireless|bridge|switch|vss/.test(name)) return "switch";
  if (/hub|repeater/.test(name)) return "hub";
  if (/server|host|pc|laptop|phone|printer|workstation|storage|database|terminal|camera|tablet|mainframe/.test(name)) return "host";
  return "other";
}

for (const entry of out) {
  if (entry.role) continue;
  if (entry.set === "cisco" || entry.set === "ciscopng" || entry.set === "iso") entry.role = guessRole(entry);
  else if (entry.set === "net" && /^net-(gear|endpoint|security)$/.test(entry.group)) entry.role = guessRole(entry);
}

/* ------------------------------------------------------------------ *
 * Emit
 * ------------------------------------------------------------------ */

const SETS = [
  { id: "iso", label: "Network 3D", note: "Drawn-in-perspective hardware for rack and site diagrams" },
  { id: "cisco", label: "Cisco", note: "The vendor's own topology artwork, from its Visio stencils" },
  {
    id: "ciscopng",
    label: "Cisco products",
    note: "The vendor's PowerPoint icon library — photographic, and raster",
  },
  { id: "classic", label: "Cisco classic", note: "The 3015 topology library — the blue icons, from Topology Bench" },
  {
    id: "secadc",
    label: "Security & ADC",
    note: "Firewalls, load balancers and security services, with status variants",
  },
  { id: "net", label: "Network", note: "Topology silhouettes, gear, links and services" },
  { id: "lucide", label: "Lucide", note: "General purpose line icons" },
  { id: "material", label: "Material", note: "A broader second set, drawn solid" },
  { id: "aws", label: "AWS", note: "AWS service marks" },
  { id: "cloud", label: "Cloud", note: "Azure, Google Cloud, platforms and data stores" },
  { id: "brand", label: "Brands", note: "Vendor marks" },
];

const GROUP_LABEL: Record<string, string> = {
  // lucide
  cloud: "Cloud",
  network: "Network",
  device: "Devices",
  ui: "UI",
  flow: "Business flow",
  security: "Security",
  people: "People",
  data: "Data",
  // iso
  "iso-core": "Switching and routing",
  "iso-security": "Security",
  "iso-service": "Services",
  "iso-compute": "Compute",
  "iso-storage": "Storage",
  "iso-access": "Access and endpoints",
  "iso-cabling": "Cabling",
  "iso-wan": "Clouds and WAN",
  // cisco
  "cisco-core": "Routing and switching",
  "cisco-wan": "WAN and internet",
  "cisco-wireless": "Wireless",
  "cisco-security": "Security",
  "cisco-fabric": "SD-Access fabric",
  "cisco-manage": "Management",
  "cisco-endpoint": "Endpoints",
  // cisco, in raster
  "ciscopng-core": "Routing and switching",
  "ciscopng-wan": "WAN, optical and access",
  "ciscopng-wireless": "Wireless",
  "ciscopng-security": "Security",
  "ciscopng-voice": "Voice and collaboration",
  "ciscopng-compute": "Compute and storage",
  "ciscopng-endpoint": "Endpoints",
  // Topology Bench: classic and security, named after the editor's own categories
  ...benchGroups,
  // net
  topology: "Topology shapes",
  "net-gear": "Gear",
  "net-endpoint": "Endpoints",
  "net-topology": "Links and topology",
  "net-security": "Security",
  "net-service": "Services",
  // material
  "mat-device": "Devices",
  "mat-place": "Places",
  "mat-flow": "Flow",
  "mat-data": "Data",
  "mat-people": "People",
  "mat-media": "Media and editing",
  // logos and brands
  aws: "AWS",
  azure: "Azure",
  gcp: "Google Cloud",
  platform: "Platforms",
  runtime: "Runtimes",
  brand: "Brands",
};

/**
 * A name can honestly belong in two catalogues above — a radio tower is
 * both gear and a link. The first mention wins so the id stays unique.
 */
const unique: Entry[] = [];
const claimed = new Set<string>();
for (const icon of out) {
  if (claimed.has(icon.id)) continue;
  claimed.add(icon.id);
  unique.push(icon);
}

const sorted = unique
  .slice()
  .sort((a, b) => SETS.findIndex((set) => set.id === a.set) - SETS.findIndex((set) => set.id === b.set));

const source = `// Generated by scripts/build-icons.ts. Do not edit by hand.
//
// Lucide (ISC), Material Design Icons (Apache-2.0), SVG Logos (CC0),
// Simple Icons (CC0), and Cisco's own topology artwork converted from
// the Visio stencils in samples/, its PowerPoint library, and the
// artwork of Topology Bench (topology-bench.zip). Every icon is inlined
// so a saved note draws itself without reaching the network. The raster
// sets' pictures are in iconrasterdata.ts, loaded on first use
// (shared/iconraster.ts).

import { lazyRasterArt } from "./iconraster";

/**
 * How an icon paints: line art, a solid glyph, its own colours, or a
 * picture. Raster and colour icons ignore a paint colour; a tint or a
 * status reaches them as a recoloured copy of the drawing instead (see
 * \`shared/recolour.ts\`).
 */
export type IconRender = "stroke" | "fill" | "color" | "raster";

export interface IconDef {
  id: string;
  name: string;
  set: string;
  group: string;
  viewBox: string;
  body: string;
  render: IconRender;
  /**
   * What the device is to a network — router, switch, l3switch, hub,
   * firewall, host, modem, optical, cloud or other. Picks a cable and
   * names a port the way Packet Tracer does.
   */
  role?: string;
  /** Drawn status variants: state id (minor, critical …) to a body. */
  states?: Record<string, string>;
}

export interface IconSet {
  id: string;
  label: string;
  note: string;
}

export const ICON_SETS: IconSet[] = ${JSON.stringify(SETS, null, 2)};

export const GROUP_LABEL: Record<string, string> = ${JSON.stringify(GROUP_LABEL, null, 2)};

export const ICONS: Record<string, IconDef> = {
${sorted
  .map(
    (icon) =>
      `  ${JSON.stringify(icon.id)}: { id: ${JSON.stringify(icon.id)}, name: ${JSON.stringify(icon.name)}, ` +
      `set: ${JSON.stringify(icon.set)}, group: ${JSON.stringify(icon.group)}, ` +
      `viewBox: ${JSON.stringify(icon.viewBox)}, render: ${JSON.stringify(icon.render)}, ` +
      (icon.role ? `role: ${JSON.stringify(icon.role)}, ` : "") +
      (icon.states && Object.keys(icon.states).length ? `states: ${icon.render === "raster" ? "{}" : JSON.stringify(icon.states)}, ` : "") +
      // A raster icon's picture is in iconrasterdata.ts, read on first use.
      `body: ${icon.render === "raster" ? '""' : JSON.stringify(icon.body)} },`,
  )
  .join("\n")}
};

/** Each raster icon's drawn statuses; their pictures are in iconrasterdata.ts. */
const RASTER_STATE_NAMES: Record<string, string[]> = ${JSON.stringify(
  Object.fromEntries(
    sorted.filter((icon) => icon.render === "raster" && icon.states && Object.keys(icon.states).length).map((icon) => [icon.id, Object.keys(icon.states!)]),
  ),
)};

lazyRasterArt(ICONS, RASTER_STATE_NAMES);

export const ICON_LIST: IconDef[] = Object.values(ICONS);

/**
 * The Packet Tracer cable rail, one picture per cable, from Topology
 * Bench. Keyed by cable id: auto, console, straight, cross, fiber_sm,
 * fiber_mm, phone, coax, serial_dce, serial_dte, octal, ioe, usb.
 */
export const CABLE_ART: Record<string, string> = ${JSON.stringify(cableArt, null, 2)};

export function iconsIn(set: string): IconDef[] {
  return ICON_LIST.filter((icon) => icon.set === set);
}

export function groupsIn(set: string): string[] {
  return [...new Set(iconsIn(set).map((icon) => icon.group))];
}

/**
 * One icon placed in a drawing. A nested <svg> carries the icon's own
 * view box, so sets with different grids and aspect ratios all sit
 * squarely in the box they are given.
 */
export function iconMarkup(
  id: string,
  x: number,
  y: number,
  size: number,
  color = "currentColor",
  opacity = 1,
  options: IconDrawOptions = {},
): string {
  const icon = ICONS[id];
  if (!icon) return "";
  const body = options.body ?? ((options.state && icon.states?.[options.state]) || icon.body);
  const paint =
    icon.render === "stroke"
      ? \` fill="none" stroke="\${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"\`
      : icon.render === "fill"
        ? \` fill="\${color}"\`
        : "";
  return (
    \`<svg x="\${x}" y="\${y}" width="\${size}" height="\${size}" viewBox="\${icon.viewBox}" \` +
    \`preserveAspectRatio="xMidYMid meet" overflow="visible"\${opacity < 1 ? \` opacity="\${opacity}"\` : ""}>\` +
    \`<g\${paint}>\${body}</g></svg>\`
  );
}

/**
 * How one placed icon is drawn beyond its colour: which of its status
 * variants to use, or a whole replacement body — a recoloured copy of
 * the drawing, from \`shared/recolour.ts\`.
 */
export interface IconDrawOptions {
  state?: string;
  body?: string;
}

/** True when the icon has its own drawing for this status. */
export function hasState(id: string, state: string): boolean {
  return !!ICONS[id]?.states?.[state];
}

/** The same icon as a standalone SVG, for the palette and panels. */
export function iconSvg(id: string, size: number, color = "currentColor", state?: string): string {
  const icon = ICONS[id];
  if (!icon) return "";
  const body = (state && icon.states?.[state]) || icon.body;
  const paint =
    icon.render === "stroke"
      ? \`fill="none" stroke="\${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"\`
      : icon.render === "fill"
        ? \`fill="\${color}"\`
        : "";
  return (
    \`<svg xmlns="http://www.w3.org/2000/svg" width="\${size}" height="\${size}" viewBox="\${icon.viewBox}" \` +
    \`preserveAspectRatio="xMidYMid meet" \${paint}>\${body}</svg>\`
  );
}
`;

writeFileSync(join(ROOT, "src", "shared", "icons.ts"), source);

const rasterSource = `// Generated by scripts/build-icons.ts. Do not edit by hand.
//
// The raster icon sets' pictures (Cisco's PowerPoint library and Topology
// Bench), apart from icons.ts so the window loads them only when a note
// or a picker first needs one (shared/iconraster.ts, src/iconsets/).

import type { RasterArt } from "./iconraster";

export const RASTER_ART: Record<string, RasterArt> = {
${sorted
  .filter((icon) => icon.render === "raster")
  .map(
    (icon) =>
      `  ${JSON.stringify(icon.id)}: { ` +
      (icon.states && Object.keys(icon.states).length ? `states: ${JSON.stringify(icon.states)}, ` : "") +
      `body: ${JSON.stringify(icon.body)} },`,
  )
  .join("\n")}
};
`;
writeFileSync(join(ROOT, "src", "shared", "iconrasterdata.ts"), rasterSource);
console.log(`wrote ${unique.length} icons across ${SETS.length} sets`);
for (const set of SETS) {
  console.log(`  ${set.id}: ${unique.filter((icon) => icon.set === set.id).length}`);
}
const bytes = Buffer.byteLength(source);
console.log(`icons.ts is ${(bytes / 1024).toFixed(0)} KB, iconrasterdata.ts ${(Buffer.byteLength(rasterSource) / 1024).toFixed(0)} KB`);
if (missing.length) console.log(`missing: ${missing.join(", ")}`);
