// Helpers for the IndexNow build plugin (index.js). Kept here because Netlify only
// allows event handlers (onPostBuild, onSuccess, ...) as a plugin's exports.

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
  ENDPOINT, MANIFEST, PENDING, MAX_URLS, STATUS_TEXT,
  readKey, sitemapUrls, fileFor, hashPages, changedUrls, fetchPrevious, submissionBody, submit,
};
