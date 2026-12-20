/**
 * ADR (after adr-tools and log4brains): architecture decision records
 * from the palette. A new ADR takes the next number in the note and goes
 * beside the others; its status is a page property the decision log
 * groups by; superseding writes the links both ways. The page shows its
 * status in the header.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { adrPage } from "../../shared/archtemplates";
import { nextNumber } from "../../shared/templatekit";
import { paragraph } from "../../shared/document";
import { pageLinkHtml } from "../../shared/links";
import { adrInfo, adrs, hintOf, homeOf, indexTable, isAdr, setProperty, STATUSES } from "./adr";

async function newAdr(api: PluginAPI, supersedes?: ReturnType<typeof adrInfo>): Promise<void> {
  const doc = api.document.doc();
  const number = nextNumber(doc, "ADR");
  const title = await api.ui.prompt({
    title: supersedes ? `Supersede ${supersedes.number}` : `New decision record (${number})`,
    label: "What is decided",
    placeholder: "Use PostgreSQL for the order store",
    value: supersedes ? supersedes.title : "",
    ok: "Create",
  });
  if (title === null) return;
  const page = adrPage(number, new Date());
  page.title = `${number}: ${title.trim() || "Title of the decision"}`;
  const where = homeOf(doc, api.document.page());
  if (supersedes) {
    setProperty(page, "supersedes", supersedes.number);
    page.blocks.unshift(paragraph(`Supersedes ${pageLinkHtml(supersedes.page, supersedes.number)}.`));
    api.document.edit((current) => {
      const old = current.pages.find((entry) => entry.id === supersedes.page.id);
      if (!old) return;
      setProperty(old, "status", "superseded");
      setProperty(old, "superseded by", number);
      old.blocks.unshift(paragraph(`<b>Superseded</b> by ${pageLinkHtml(page, number)}.`));
    });
  }
  api.workspace.addPages([page], where.parentId ? { parentId: where.parentId } : where.afterId ? { afterId: where.afterId } : {});
  api.ui.toast(`${number} added`, "ok");
}

async function setStatus(api: PluginAPI): Promise<void> {
  const info = adrInfo(api.document.page());
  if (!info) {
    api.ui.toast("Open an ADR page first");
    return;
  }
  const status = await api.ui.pick(
    `Status of ${info.number}`,
    STATUSES.map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1), hint: value === info.status ? "now" : undefined })),
  );
  if (!status || status === info.status) return;
  api.document.edit((doc) => {
    const page = doc.pages.find((entry) => entry.id === info.page.id);
    if (page) setProperty(page, "status", status);
  });
  api.ui.toast(`${info.number} is ${status}`, "ok");
}

async function goToAdr(api: PluginAPI): Promise<void> {
  const list = adrs(api.document.doc());
  if (!list.length) {
    api.ui.toast("This note has no ADRs yet: ADR: New decision record… makes one");
    return;
  }
  const id = await api.ui.pick(
    "Go to a decision record",
    list.map((entry) => ({ value: entry.page.id, label: `${entry.number} ${entry.title}`, hint: hintOf(entry) })),
  );
  if (id) api.workspace.goTo(id);
}

export default definePlugin({
  id: "adr",
  name: "ADR",
  version: "1.0.0",
  apiVersion: 3,
  description: "Architecture decision records: a new ADR with the next number, its status, superseding one, an index and a status badge.",

  activate(api) {
    api.registerCommand({
      id: "new",
      title: "New decision record…",
      keywords: "adr madr architecture decision record next number create",
      icon: "lucide:gavel",
      run: () => newAdr(api),
    });
    api.registerCommand({
      id: "status",
      title: "Set the status of this ADR…",
      keywords: "adr accepted proposed rejected deprecated superseded",
      when: () => isAdr(api.document.page()),
      run: () => setStatus(api),
    });
    api.registerCommand({
      id: "supersede",
      title: "Supersede this ADR with a new one…",
      keywords: "adr replace new decision superseded by",
      when: () => isAdr(api.document.page()),
      run: () => {
        const info = adrInfo(api.document.page());
        return info ? newAdr(api, info) : api.ui.toast("Open an ADR page first");
      },
    });
    api.registerCommand({
      id: "go",
      title: "Go to a decision record…",
      keywords: "adr list find open jump",
      run: () => goToAdr(api),
    });
    api.registerCommand({
      id: "index",
      title: "Insert an index of the decision records",
      keywords: "adr table list log summary status",
      run: () => {
        const block = indexTable(api.document.doc());
        if (!block) {
          api.ui.toast("This note has no ADRs yet");
          return;
        }
        api.document.insertBlocks([block]);
        api.ui.toast(`An index of ${block.rows.length - 1} ADR${block.rows.length === 2 ? "" : "s"} added below`, "ok");
      },
    });
    api.registerPageBadge((page) => {
      const info = adrInfo(page);
      return info && (page.properties ?? []).some((entry) => entry.key === "status") ? info.status : null;
    });
  },
});
