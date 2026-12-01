// Helpers for the IndexNow build plugin (index.js). Kept here because Netlify only
// allows event handlers (onPostBuild, onSuccess, ...) as a plugin's exports.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ENDPOINT = "https://api.indexnow.org/indexnow";
const MANIFEST = "indexnow-manifest.json";
// Bumping the version makes the next deploy send every page again (older manifests count as
// missing). 3: resend after the site was verified in Bing Webmaster Tools (Dec 2026), which
// the 403 "UserForbiddedToAccessSite" replies before it asked for. 4: new key; Bing kept
// refusing the first one (the site used Rank Math's IndexNow key when it ran on WordPress).
const MANIFEST_VERSION = 4;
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
    // A manifest from an older plugin version counts as missing, so every page is sent again.
    return body && body.version === MANIFEST_VERSION && typeof body.pages === "object" ? body.pages : null;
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wait until this deploy is the one being served: the live manifest carries this build's
// timestamp and the key file answers with the key. Netlify should already have published the
// deploy before onSuccess runs; this confirms it, and the summary says when it couldn't.
async function waitUntilLive(siteUrl, generated, key, { tries = 18, delayMs = 5000 } = {}) {
  const base = siteUrl.replace(/\/$/, "");
  for (let i = 0; i < tries; i++) {
    try {
      const m = await fetch(`${base}/${MANIFEST}?t=${Date.now()}`, { headers: { "cache-control": "no-cache" } });
      const live = m.ok ? (await m.json()).generated : null;
      const k = await fetch(`${base}/${key}.txt?t=${Date.now()}`, { headers: { "cache-control": "no-cache" } });
      const keyOk = k.ok && (await k.text()).trim() === key;
      if (live === generated && keyOk) return true;
    } catch {
      // not reachable yet
    }
    if (i < tries - 1) await sleep(delayMs);
  }
  return false;
}

async function submit(body) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  let detail = "";
  try {
    detail = (await res.text()).trim().slice(0, 300);
  } catch {
    // no body
  }
  return { status: res.status, detail };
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
  ENDPOINT, MANIFEST, MANIFEST_VERSION, PENDING, waitUntilLive, MAX_URLS, STATUS_TEXT,
  readKey, sitemapUrls, fileFor, hashPages, changedUrls, fetchPrevious, submissionBody, submit,
};
