/**
 * Tests for the IndexNow build plugin. No network: the live manifest and the
 * IndexNow endpoint are never called.
 *
 *   npm run test:indexnow
 */
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";

const require = createRequire(import.meta.url);
const plugin = require("../plugins/indexnow/index.js");
const { sitemapUrls, fileFor, hashPages, changedUrls, submissionBody } = require("../plugins/indexnow/lib.js");


let pass = 0, fail = 0;
const check = (label, cond, extra = "") => {
  if (cond) { pass++; console.log("  PASS  " + label); }
  else { fail++; console.log("  FAIL  " + label + (extra ? "  → " + extra : "")); }
};

// Netlify fails the build if a plugin exports anything but event handlers.
check("plugin exports only event handlers", Object.keys(plugin).every((k) => /^on[A-Z]/.test(k)), Object.keys(plugin).join(","));

const S = "https://flatironscreativestudio.com";
const xml = `<urlset><url><loc>${S}/</loc></url>\n<url><loc> ${S}/about/ </loc><lastmod>2026-11-01</lastmod></url><url><loc>${S}/old.html</loc></url></urlset>`;
const urls = sitemapUrls(xml);
check("reads sitemap locs", urls.length === 3 && urls[1] === `${S}/about/`, JSON.stringify(urls));

check("home maps to index.html", fileFor("/p", `${S}/`) === "/p/index.html");
check("folder URL maps to index.html", fileFor("/p", `${S}/services/web-design/`) === "/p/services/web-design/index.html");
check("no trailing slash maps to folder", fileFor("/p", `${S}/about`) === "/p/about/index.html");
check(".html URL stays a file", fileFor("/p", `${S}/old.html`) === "/p/old.html");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "indexnow-"));
fs.mkdirSync(path.join(dir, "about"));
fs.writeFileSync(path.join(dir, "index.html"), "<h1>Home</h1>");
fs.writeFileSync(path.join(dir, "about", "index.html"), "<h1>About</h1>");
const hashes = hashPages(dir, urls);
check("hashes built pages, skips missing", Object.keys(hashes).length === 2 && !(`${S}/old.html` in hashes));

check("first run sends every page", changedUrls(null, hashes).length === 2);
check("no change sends nothing", changedUrls({ ...hashes }, hashes).length === 0);
const prev = { ...hashes, [`${S}/about/`]: "different", [`${S}/gone/`]: "x" };
const ch = changedUrls(prev, hashes);
check("changed and removed pages sent", ch.length === 2 && ch.includes(`${S}/about/`) && ch.includes(`${S}/gone/`), JSON.stringify(ch));

const body = submissionBody(S, "abc123", [`${S}/`, "https://other.example/x"]);
check("body has host, key and keyLocation", body.host === "flatironscreativestudio.com" && body.key === "abc123" && body.keyLocation === `${S}/abc123.txt`);
check("other hosts dropped", body.urlList.length === 1 && body.urlList[0] === `${S}/`);

// waitUntilLive: true once the live manifest has this build's timestamp and the key file answers
const { waitUntilLive } = require("../plugins/indexnow/lib.js");
const realFetch = globalThis.fetch;
let served = "old";
globalThis.fetch = async (url) => {
  if (url.includes("indexnow-manifest.json")) return new Response(JSON.stringify({ version: 4, generated: served }));
  if (url.includes("abc123.txt")) return served === "new" ? new Response("abc123\n") : new Response("Not found", { status: 404 });
  return new Response("", { status: 404 });
};
let polls = 0;
const flip = setInterval(() => { if (++polls === 2) served = "new"; }, 1);
check("waits for the new deploy and key file", await waitUntilLive(S, "new", "abc123", { tries: 50, delayMs: 2 }));
clearInterval(flip);
served = "old";
check("gives up after the tries run out", (await waitUntilLive(S, "new", "abc123", { tries: 3, delayMs: 1 })) === false);
globalThis.fetch = realFetch;

// onSuccess does nothing outside production
process.env.CONTEXT = "deploy-preview";
let shown = null;
await plugin.onSuccess({ utils: { status: { show: (s) => { shown = s; } } } });
check("deploy previews are not sent", shown === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
