// IndexNow: tell Bing, Yandex, Naver, Seznam and Yep which pages changed in a
// production deploy. Google does not take part in IndexNow.
//
// How "changed" is worked out, without guessing from source files:
//  - onPostBuild hashes every page listed in the new sitemap.xml and publishes
//    the hashes as /indexnow-manifest.json.
//  - It fetches the manifest from the live site (the previous deploy) and lists
//    pages whose HTML is new or different, plus pages that have gone away.
//  - onSuccess (production only) sends that list to api.indexnow.org.
// A layout change (header, footer, phone number) changes every page's hash, so
// every page is sent, which is correct. With no live manifest (first run) all
// sitemap pages are sent. Nothing here can fail the build.
//
// Protocol: https://www.indexnow.org/documentation (POST JSON with host, key,
// keyLocation, urlList; 200/202 accepted, 403 key not valid, 422 URL/host
// mismatch, 429 too many requests). The key file is /<key>.txt, built from
// src/indexnow-key.njk with the key in src/_data/indexnow.json.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ENDPOINT = "https://api.indexnow.org/indexnow";
const MANIFEST = "indexnow-manifest.json";
const PENDING = ".indexnow-pending.json"; // in the repo folder, not published
const MAX_URLS = 10000; // protocol limit per request

function readKey(root) {
  const file = path.join(root, "src", "_data", "indexnow.json");
  return JSON.parse(fs.readFileSync(file, "utf8")).key;
}

function sitemapUrls(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

// /services/web-design/ -> services/web-design/index.html; /about.html stays.
function fileFor(publishDir, url) {
  let p = decodeURIComponent(new URL(url).pathname);
  if (p.endsWith("/")) p += "index.html";
  else if (!path.extname(p)) p += "/index.html";
  return path.join(publishDir, p);
}

function hashPages(publishDir, urls) {
  const out = {};
  for (const url of urls) {
    const file = fileFor(publishDir, url);
    if (!fs.existsSync(file)) continue;
    out[url] = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 16);
  }
  return out;
}

// Pages new or different since the previous manifest, then pages removed.
function changedUrls(previous, current) {
  if (!previous) return Object.keys(current);
  const changed = Object.keys(current).filter((u) => previous[u] !== current[u]);
  const removed = Object.keys(previous).filter((u) => !(u in current));
  return [...changed, ...removed];
}

async function fetchPrevious(siteUrl) {
  if (!siteUrl || typeof fetch !== "function") return null;
  try {
    const res = await fetch(`${siteUrl.replace(/\/$/, "")}/${MANIFEST}`, {
      headers: { "cache-control": "no-cache" },
    });
    if (!res.ok) return null;
    const body = await res.json();
    return body && typeof body.pages === "object" ? body.pages : null;
  } catch {
    return null;
  }
}

function submissionBody(siteUrl, key, urls) {
  const host = new URL(siteUrl).host;
  return {
    host,
    key,
    keyLocation: `https://${host}/${key}.txt`,
    urlList: urls.filter((u) => new URL(u).host === host).slice(0, MAX_URLS),
  };
}

async function submit(body) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  return res.status;
}

const STATUS_TEXT = {
  200: "accepted",
  202: "accepted, key check pending",
  400: "bad request",
  403: "key not valid (key file missing or wrong)",
  422: "URLs don't match the host or key format",
  429: "too many requests",
};

module.exports = {
  async onPostBuild({ constants, utils }) {
    try {
      const publishDir = constants.PUBLISH_DIR;
      const sitemap = path.join(publishDir, "sitemap.xml");
      if (!fs.existsSync(sitemap)) {
        utils.status.show({ summary: "No sitemap.xml in the build; IndexNow skipped." });
        return;
      }
      const urls = sitemapUrls(fs.readFileSync(sitemap, "utf8"));
      const current = hashPages(publishDir, urls);
      fs.writeFileSync(
        path.join(publishDir, MANIFEST),
        JSON.stringify({ generated: new Date().toISOString(), pages: current }, null, 1)
      );
      // The sitemap's own origin, so the host always matches the submitted URLs.
      const siteUrl = urls.length ? new URL(urls[0]).origin : process.env.URL;
      const previous = await fetchPrevious(siteUrl);
      const changed = changedUrls(previous, current);
      fs.writeFileSync(PENDING, JSON.stringify({ siteUrl, firstRun: !previous, urls: changed }));
      console.log(`IndexNow: ${changed.length} changed page(s)${previous ? "" : " (no live manifest yet, sending all)"}`);
    } catch (err) {
      console.log(`IndexNow: skipped (${err.message})`);
    }
  },

  async onSuccess({ utils }) {
    try {
      if (process.env.CONTEXT !== "production") {
        console.log(`IndexNow: not sent for ${process.env.CONTEXT || "unknown"} deploys`);
        return;
      }
      if (!fs.existsSync(PENDING) || typeof fetch !== "function") return;
      const { siteUrl, urls, firstRun } = JSON.parse(fs.readFileSync(PENDING, "utf8"));
      if (!urls.length) {
        utils.status.show({ summary: "IndexNow: no pages changed, nothing sent." });
        return;
      }
      const body = submissionBody(siteUrl, readKey(process.cwd()), urls);
      const status = await submit(body);
      const summary = `IndexNow: sent ${body.urlList.length} page(s)${firstRun ? " (first run)" : ""}; ${status} ${STATUS_TEXT[status] || ""}`.trim();
      console.log(summary);
      utils.status.show({ summary, text: body.urlList.join("\n") });
    } catch (err) {
      console.log(`IndexNow: not sent (${err.message})`);
    }
  },

  // exported for tests
  _test: { sitemapUrls, fileFor, hashPages, changedUrls, submissionBody },
};
