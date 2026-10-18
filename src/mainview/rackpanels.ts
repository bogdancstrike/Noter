import {
  RACK_DEVICE_SIZE,
  keepRackPitch,
  makeRackItem,
  rackFits,
  rackFreeUnit,
  rackFreeUnits,
  rackHeightFor,
  rackItemsTopDown,
  rackLabelWidth,
  rackMetrics,
  setRackUnits,
} from "../shared/rack";
import {
  RACK_DEVICE_KINDS,
  RACK_DEVICE_LABEL,
  RACK_LABEL_SIDES,
  type RackDeviceKind,
  type RackElement,
  type RackItem,
  type RackLabelSide,
} from "../shared/types";
import { change } from "./diagramops";
import { field, h, panel, select, toast } from "./dom";
import { buttonRow, colorField, liveInput, slider, toggle } from "./inspector";

/**
 * The inspector's rack panels: the cabinet, then the devices in it from
 * the top down, which is the order a rack is read in.
 *
 * On the canvas a device is slid to another slot by dragging it (the
 * rack has to be picked first) and named by double-clicking it; here
 * every one of its numbers can be typed, and a move that would land on
 * another device is refused rather than stacked on top of it.
 */

const SIDE_LABEL: Record<RackLabelSide, string> = {
  right: "Names on the right",
  left: "Names on the left",
  none: "No names",
};

const KIND_OPTIONS = RACK_DEVICE_KINDS.map((kind) => ({ value: kind, label: RACK_DEVICE_LABEL[kind] }));

/** Units a device can start at, as the select offers them: top first. */
function unitOptions(rack: RackElement, item: RackItem): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = [];
  for (let unit = rack.units - item.size + 1; unit >= 1; unit -= 1) {
    if (unit !== item.unit && !rackFits(rack, unit, item.size, item.id)) continue;
    const top = unit + item.size - 1;
    options.push({ value: String(unit), label: item.size > 1 ? `U${unit}–${top}` : `U${unit}` });
  }
  return options;
}

/** Sizes the device could grow or shrink to where it stands. */
function sizeOptions(rack: RackElement, item: RackItem): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = [];
  for (let size = 1; size <= Math.min(rack.units, 20); size += 1) {
    if (size !== item.size && !rackFits(rack, item.unit, size, item.id)) continue;
    options.push({ value: String(size), label: `${size}U` });
  }
  return options;
}

function deviceRow(rack: RackElement, item: RackItem): HTMLElement {
  const top = rackItemsTopDown(rack);
  const at = top.indexOf(item);
  return h(
    "div.rack__row",
    {},
    field(
      RACK_DEVICE_LABEL[item.kind],
      liveInput(`rack-${item.id}-label`, item.label, (value) => {
        item.label = value;
      }),
    ),
    h(
      "div.rack__nums",
      {},
      field(
        "Kind",
        select(KIND_OPTIONS, item.kind, (value) =>
          change(() => {
            item.kind = value as RackDeviceKind;
          }),
        ),
      ),
      field(
        "At",
        select(unitOptions(rack, item), String(item.unit), (value) =>
          change(() => {
            item.unit = Number(value);
          }),
        ),
      ),
      field(
        "Height",
        select(sizeOptions(rack, item), String(item.size), (value) =>
          change(() => {
            item.size = Number(value);
          }),
        ),
      ),
    ),
    buttonRow(
      h("button.btn.btn--quiet", {
        text: "Up",
        title: "Swap with the device above, or move up a unit",
        disabled: item.unit + item.size - 1 >= rack.units,
        onClick: () => change(() => shift(rack, item, top[at - 1], 1)),
      }),
      h("button.btn.btn--quiet", {
        text: "Down",
        title: "Swap with the device below, or move down a unit",
        disabled: item.unit <= 1,
        onClick: () => change(() => shift(rack, item, top[at + 1], -1)),
      }),
      h("input.color.rack__tint", {
        type: "color",
        title: "Tint its front",
        value: item.color ?? "#9aa1a9",
        onChange: (event: Event) =>
          change(() => {
            item.color = (event.target as HTMLInputElement).value;
          }),
      }),
      item.color
        ? h("button.btn.btn--quiet", {
            text: "Plain",
            title: "Back to the kind's own look",
            onClick: () => change(() => (item.color = null)),
          })
        : null,
      h("button.btn.btn--danger", {
        text: "Remove",
        onClick: () => change(() => rack.items.splice(rack.items.indexOf(item), 1)),
      }),
    ),
  );
}

/**
 * Moves a device one step: up or down a unit into free space, or past
 * its neighbour when the two are touching, the pair trading places.
 */
function shift(rack: RackElement, item: RackItem, neighbour: RackItem | undefined, direction: 1 | -1): void {
  const touching =
    neighbour &&
    (direction === 1
      ? neighbour.unit === item.unit + item.size
      : neighbour.unit + neighbour.size === item.unit);
  if (neighbour && touching) {
    if (direction === 1) {
      neighbour.unit = item.unit;
      item.unit = neighbour.unit + neighbour.size;
    } else {
      item.unit = neighbour.unit;
      neighbour.unit = item.unit + item.size;
    }
    return;
  }
  const next = item.unit + direction;
  if (rackFits(rack, next, item.size, item.id)) item.unit = next;
}

/** Puts a device of `kind` in the highest free place it fits. */
function addDevice(rack: RackElement, kind: RackDeviceKind): void {
  const size = RACK_DEVICE_SIZE[kind];
  const unit = rackFreeUnit(rack, size) ?? rackFreeUnit(rack, 1);
  if (unit === null) {
    toast("The rack is full: add units or take something out first", "error");
    return;
  }
  const fits = rackFits(rack, unit, size) ? size : 1;
  change(() => {
    rack.items.push(makeRackItem({ kind, unit, size: fits, label: kind === "blank" ? "" : RACK_DEVICE_LABEL[kind] }));
  });
}

export function rackPanels(rack: RackElement): HTMLElement[] {
  const devices = rackItemsTopDown(rack);
  const highest = rack.items.reduce((top, item) => Math.max(top, item.unit + item.size - 1), 0);
  const adding = select(
    [{ value: "", label: "Add a device…" }, ...KIND_OPTIONS],
    "",
    (value) => {
      if (value) addDevice(rack, value as RackDeviceKind);
    },
  );

  return [
    panel(
      "rack-cabinet",
      "Rack",
      field(
        "Title",
        liveInput("rack-title", rack.title, (value) => {
          keepRackPitch(rack, () => (rack.title = value));
        }),
      ),
      slider("Units", rack.units, Math.max(1, highest), 60, 1, (value) => {
        setRackUnits(rack, value);
      }),
      slider("Unit height", Math.round(rackMetrics(rack).pitch), 6, 48, 1, (value) => {
        rack.h = rackHeightFor(rack, value);
      }),
      h(
        "p.hint",
        {
          text: `${rack.items.length} device${rack.items.length === 1 ? "" : "s"} · ${rackFreeUnits(rack)}U free. Units count up from the bottom.`,
        },
      ),
      buttonRow(
        toggle("Unit numbers", rack.numbering, (on) => {
          rack.numbering = on;
        }),
        toggle("Leader lines", rack.leaders, (on) => {
          rack.leaders = on;
        }),
      ),
    ),
    panel(
      "rack-devices",
      `Devices (${rack.items.length})`,
      adding,
      ...devices.map((item) => deviceRow(rack, item)),
      h("p.hint", {
        text: "Drag a device on the canvas to move it; drop it on another rack to move it there. Double-click one to name it.",
      }),
      buttonRow(
        h("button.btn.btn--quiet", {
          text: "Pack to the top",
          title: "Close the gaps, keeping the order",
          onClick: () =>
            change(() => {
              let top = rack.units;
              for (const item of rackItemsTopDown(rack)) {
                item.unit = top - item.size + 1;
                top = item.unit - 1;
              }
            }),
        }),
        h("button.btn.btn--quiet", {
          text: "Fill gaps with blanks",
          onClick: () =>
            change(() => {
              for (let unit = 1; unit <= rack.units; unit += 1) {
                if (rackFits(rack, unit, 1)) rack.items.push(makeRackItem({ kind: "blank", unit, size: 1 }));
              }
            }),
        }),
      ),
    ),
    panel(
      "rack-look",
      "Look",
      field(
        "Names",
        select(
          RACK_LABEL_SIDES.map((side) => ({ value: side, label: SIDE_LABEL[side] })),
          rack.labelSide,
          (value) =>
            change(() => {
              const side = value as RackLabelSide;
              const wasRoom = rack.labelSide === "none" ? 0 : rack.labelWidth;
              keepRackPitch(rack, () => {
                rack.labelSide = side;
                // The cabinet keeps its width: the names' column comes and goes beside it.
                const room = side === "none" ? 0 : rack.labelWidth || rackLabelWidth(rack);
                if (side !== "none") rack.labelWidth = room;
                rack.w = Math.max(80, rack.w - wasRoom + room);
              });
            }),
        ),
      ),
      rack.labelSide === "none"
        ? null
        : slider("Name column", rack.labelWidth, 40, 400, 5, (value) => {
            rack.w = Math.max(80, rack.w - rack.labelWidth + value);
            rack.labelWidth = value;
          }),
      colorField("Cabinet", rack.frame, (value) => {
        rack.frame = value;
      }),
      colorField("Text", rack.textColor, (value) => {
        rack.textColor = value;
      }),
      slider("Text size", rack.fontSize, 8, 24, 1, (value) => {
        keepRackPitch(rack, () => (rack.fontSize = value));
      }),
      buttonRow(
        h("button.btn.btn--quiet", {
          text: "Fit the names",
          title: "Make the name column as wide as the longest name",
          onClick: () =>
            change(() => {
              if (rack.labelSide === "none") return;
              const next = rackLabelWidth(rack);
              rack.w = Math.max(80, rack.w - rack.labelWidth + next);
              rack.labelWidth = next;
            }),
        }),
      ),
    ),
  ];
}
