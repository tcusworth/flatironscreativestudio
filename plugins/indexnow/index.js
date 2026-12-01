// IndexNow: tell Bing, Yandex, Naver, Seznam and Yep which pages changed in a
// production deploy. Google does not take part in IndexNow.
//
// How "changed" is worked out, without guessing from source files:
//  - onPostBuild hashes every page listed in the new sitemap.xml and publishes
//    the hashes as /indexnow-manifest.json.
//  - It fetches the manifest from the live site (the previous deploy) and lists
//    pages whose HTML is new or different, plus pages that have gone away.
//  - onSuccess (production only) confirms the new deploy and the key file are being
//    served (up to 90s), then sends that list to api.indexnow.org.
// A layout change (header, footer, phone number) changes every page's hash, so
// every page is sent, which is correct. With no live manifest (first run) all
// sitemap pages are sent. Nothing here can fail the build.
//
// Protocol: https://www.indexnow.org/documentation (POST JSON with host, key,
// keyLocation, urlList; 200/202 accepted, 403 key not valid, 422 URL/host
// mismatch, 429 too many requests). The key file is /<key>.txt, built from
// src/indexnow-key.njk with the key in src/_data/indexnow.json.

const fs = require("fs");
const path = require("path");
const {
  MANIFEST, MANIFEST_VERSION, PENDING, STATUS_TEXT, waitUntilLive, readKey, sitemapUrls, hashPages, changedUrls, fetchPrevious, submissionBody, submit,
} = require("./lib");

// Netlify only accepts event handlers as exports (anything else fails the build).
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
      const generated = new Date().toISOString();
      fs.writeFileSync(
        path.join(publishDir, MANIFEST),
        JSON.stringify({ version: MANIFEST_VERSION, generated, pages: current }, null, 1)
      );
      // The sitemap's own origin, so the host always matches the submitted URLs.
      const siteUrl = urls.length ? new URL(urls[0]).origin : process.env.URL;
      const previous = await fetchPrevious(siteUrl);
      const changed = changedUrls(previous, current);
      fs.writeFileSync(PENDING, JSON.stringify({ siteUrl, generated, firstRun: !previous, urls: changed }));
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
      const { siteUrl, generated, urls, firstRun } = JSON.parse(fs.readFileSync(PENDING, "utf8"));
      if (!urls.length) {
        utils.status.show({ summary: "IndexNow: no pages changed, nothing sent." });
        return;
      }
      const key = readKey(process.cwd());
      const live = await waitUntilLive(siteUrl, generated, key);
      const body = submissionBody(siteUrl, key, urls);
      const { status, detail } = await submit(body);
      const summary = `IndexNow: sent ${body.urlList.length} page(s)${firstRun ? " (first run)" : ""}; ${status} ${STATUS_TEXT[status] || ""}`.trim()
        + (live ? "; key file confirmed live" : "; key file or deploy not confirmed live after 90s, sent anyway")
        + (detail && status >= 400 ? `; response: ${detail}` : "");
      console.log(summary);
      utils.status.show({ summary, text: body.urlList.join("\n") });
    } catch (err) {
      console.log(`IndexNow: not sent (${err.message})`);
    }
  },
};
