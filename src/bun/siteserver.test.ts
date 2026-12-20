import { afterEach, describe, expect, test } from "bun:test";
import { connect } from "node:net";
import { contentType, hostAllowed, LIVE_RELOAD, servedSites, serveSite, sitePath, stopAllSites, stopSite, withLiveReload } from "./siteserver";
import type { SiteFile } from "../shared/sitebuilder";

const files: SiteFile[] = [
  { path: "index.html", content: "<!doctype html><html><body><h1>Home</h1></body></html>" },
  { path: "guide/index.html", content: "<html><body>Guide</body></html>" },
  { path: "guide/setup.html", content: "<html><body>Setup é ✓</body></html>" },
  { path: "assets/site.css", content: "body{color:red}" },
  { path: "assets/dot.png", content: Buffer.from([137, 80, 78, 71, 1, 2, 3]).toString("base64"), encoding: "base64" },
  { path: "404.html", content: "<html><body>Nothing here</body></html>" },
];

afterEach(() => stopAllSites());

/** A raw HTTP request with a Host header of our choosing (fetch would set its own). */
function rawGet(port: number, path: string, host: string): Promise<string> {
  return new Promise((done, fail) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
    let text = "";
    socket.on("data", (chunk) => (text += chunk.toString()));
    socket.on("end", () => done(text));
    socket.on("error", fail);
  });
}

describe("the pieces", () => {
  test("content types by extension", () => {
    expect(contentType("a/b.html")).toStartWith("text/html");
    expect(contentType("x.CSS")).toStartWith("text/css");
    expect(contentType("p.svg")).toBe("image/svg+xml");
    expect(contentType("noext")).toBe("application/octet-stream");
  });

  test("request paths: the index of a folder, decoded, nothing that climbs out", () => {
    expect(sitePath("/")).toBe("index.html");
    expect(sitePath("/guide/")).toBe("guide/index.html");
    expect(sitePath("/guide/setup.html")).toBe("guide/setup.html");
    expect(sitePath("/My%20Page.html")).toBe("My Page.html");
    expect(sitePath("/../etc/passwd")).toBeUndefined();
    expect(sitePath("/a/%2e%2e/b")).toBeUndefined();
    expect(sitePath("/%E0%A4%A")).toBeUndefined();
    expect(sitePath("/a%00b")).toBeUndefined();
  });

  test("only this machine's names on this port are allowed as Host", () => {
    expect(hostAllowed("127.0.0.1:4000", 4000)).toBe(true);
    expect(hostAllowed("localhost:4000", 4000)).toBe(true);
    expect(hostAllowed("evil.example:4000", 4000)).toBe(false);
    expect(hostAllowed("127.0.0.1:4001", 4000)).toBe(false);
    expect(hostAllowed(null, 4000)).toBe(false);
  });

  test("the live-reload script goes before </body>, or at the end", () => {
    expect(withLiveReload("<body>x</body></html>")).toBe(`<body>x${LIVE_RELOAD}</body></html>`);
    expect(withLiveReload("plain")).toBe(`plain${LIVE_RELOAD}`);
  });
});

describe("serving", () => {
  test("a site on 127.0.0.1 and a free port: pages, folders, assets, binary files and a 404", async () => {
    const site = serveSite(files, "Docs");
    expect(site.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(site.pages).toBe(4);
    const home = await fetch(site.url);
    expect(home.status).toBe(200);
    expect(home.headers.get("content-type")).toStartWith("text/html");
    const html = await home.text();
    expect(html).toContain("<h1>Home</h1>");
    expect(html).toContain("/__noter/version");
    expect(await (await fetch(`${site.url}guide/`)).text()).toContain("Guide");
    expect(await (await fetch(`${site.url}guide`)).text()).toContain("Guide");
    expect(await (await fetch(`${site.url}guide/setup.html`)).text()).toContain("Setup é ✓");
    const css = await fetch(`${site.url}assets/site.css`);
    expect(css.headers.get("content-type")).toStartWith("text/css");
    expect(await css.text()).toBe("body{color:red}");
    const png = new Uint8Array(await (await fetch(`${site.url}assets/dot.png`)).arrayBuffer());
    expect([...png]).toEqual([137, 80, 78, 71, 1, 2, 3]);
    const missing = await fetch(`${site.url}nope.html`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("Nothing here");
  });

  test("refuses another Host (DNS rebinding), a path out of the site, and anything but GET and HEAD", async () => {
    const site = serveSite(files, "Docs");
    const port = Number(new URL(site.url).port);
    expect(await rawGet(port, "/", "attacker.example")).toStartWith("HTTP/1.1 403");
    expect(await rawGet(port, "/", `localhost:${port}`)).toStartWith("HTTP/1.1 200");
    expect((await rawGet(port, "/../../etc/passwd", `127.0.0.1:${port}`)).split("\r\n")[0]).not.toContain("200");
    expect((await fetch(site.url, { method: "POST", body: "x" })).status).toBe(405);
    const head = await fetch(site.url, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  test("a new build replaces the files and bumps the version the open pages watch", async () => {
    const site = serveSite(files, "Docs");
    const v1 = await (await fetch(`${site.url}__noter/version`)).text();
    const again = serveSite([{ path: "index.html", content: "<html><body>Second</body></html>" }], "Docs 2", site.id);
    expect(again.id).toBe(site.id);
    expect(again.url).toBe(site.url);
    expect(again.title).toBe("Docs 2");
    const v2 = await (await fetch(`${site.url}__noter/version`)).text();
    expect(Number(v2)).toBe(Number(v1) + 1);
    expect(await (await fetch(site.url)).text()).toContain("Second");
    expect((await fetch(`${site.url}guide/`)).status).toBe(404);
  });

  test("several sites at once, each on its own port; stopping one frees its port and leaves the others", async () => {
    const a = serveSite(files, "A");
    const b = serveSite(files, "B");
    expect(a.url).not.toBe(b.url);
    expect(servedSites().map((site) => site.title)).toEqual(["A", "B"]);
    expect(stopSite(a.id)).toBe(true);
    expect(stopSite(a.id)).toBe(false);
    expect(servedSites().map((site) => site.title)).toEqual(["B"]);
    await expect(fetch(a.url)).rejects.toThrow();
    expect((await fetch(b.url)).status).toBe(200);
    stopAllSites();
    expect(servedSites()).toEqual([]);
  });

  test("an unknown id starts a new site rather than failing", () => {
    const site = serveSite(files, "Docs", "site-gone");
    expect(site.id).not.toBe("site-gone");
    expect(servedSites()).toHaveLength(1);
  });
});
