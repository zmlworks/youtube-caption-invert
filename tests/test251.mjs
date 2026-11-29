// 2.5.1: 本物の拡張として読み込み、隔離空間＋page.js 経由で言語切り替えできること。
// `node test251.mjs`（SRC / YT で場所・実 YouTube 確認を変更可）。
import { firefox } from "playwright";
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { connectRdp } from "./rdp-addon.mjs";

const dir = process.env.SRC || "../src";
const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), dir);
const checkYt = process.env.YT !== "0";
const R = {};
let ok = true;
const check = (name, cond, info) => { R[name] = { pass: !!cond, info }; if (!cond) ok = false; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pageHtml = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "page.html"), "utf8");

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(pageHtml);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function packTestExt() {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), "ytic-251-"));
  for (const name of fs.readdirSync(srcDir)) {
    fs.copyFileSync(path.join(srcDir, name), path.join(dest, name));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dest, "manifest.json"), "utf8"));
  const match = "http://127.0.0.1/*";
  manifest.content_scripts[0].matches.push(match);
  manifest.host_permissions.push(match);
  manifest.web_accessible_resources[0].matches.push(match);
  fs.writeFileSync(path.join(dest, "manifest.json"), JSON.stringify(manifest, null, 2));
  return dest;
}

async function launchWithAddon(addonPath) {
  const port = 6000 + Math.floor(Math.random() * 1000);
  const browser = await firefox.launch({
    headless: true,
    args: [`-start-debugger-server=${port}`],
    firefoxUserPrefs: {
      "devtools.debugger.remote-enabled": true,
      "devtools.debugger.prompt-connection": false,
      "devtools.chrome.enabled": true,
      "xpinstall.signatures.required": false,
    },
  });
  let remote;
  for (let i = 0; i < 30; i++) {
    try { remote = await connectRdp(port); break; } catch (e) { await sleep(150); }
  }
  if (!remote) throw new Error("no RDP");
  await remote.installTemporaryAddon(path.resolve(addonPath));
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(30000);
  return { browser, page, remote };
}

{ // A) 本物の拡張 × モックプレーヤー：page.js 経由で X が切り替える
  const { server, port } = await startServer();
  const ext = packTestExt();
  const { browser, page, remote } = await launchWithAddon(ext);
  await page.goto("http://127.0.0.1:" + port + "/watch");
  await sleep(600);
  const ready = await page.evaluate(() => ({
    ext: document.documentElement.dataset.yticExt || "",
    cap: document.documentElement.dataset.yticCap || "",
    bridge: !!window.__yticCap,
    track: window.ytCap && window.ytCap.track && window.ytCap.track.languageCode,
  }));
  check("A1 real extension injected + page.js loaded", !!(ready.ext && ready.cap && ready.bridge), ready);
  await page.evaluate(() => { ytShow && ytShow("caption", 20); });
  const snapA = () => page.evaluate(() => ({
    track: window.ytCap.track.languageCode || null,
    kind: window.ytCap.track.kind || "",
    tr: window.ytCap.track.translationLanguage || null,
    badge: (document.querySelector(".ytic-badge.ytic-badge-on") || {}).textContent || "",
    count: Number(document.documentElement.dataset.yticCapCount || window.__yticCapCount || 0),
  }));
  const before = await snapA();
  await page.keyboard.press("x");
  await sleep(400);
  const after = await snapA();
  // default cycle ja, en, off; mock starts on ja uploader → next is en (ASR)
  check("A2 X uses page.js bridge (count increases)", after.count > before.count, { before, after, ready });
  check("A3 X switches ja -> en via real extension path", after.track === "en" && !after.tr && after.badge === "英語", { before, after });
  await page.keyboard.press("x");
  await sleep(400);
  const after2 = await snapA();
  check("A4 second X -> off", !after2.track && after2.badge === "オフ", after2);
  remote.disconnect();
  await browser.close();
  server.close();
  fs.rmSync(ext, { recursive: true, force: true });
}

if (checkYt) {
  try {
    const { browser, page, remote } = await launchWithAddon(srcDir);
    async function openAndWaitTracks() {
      await page.goto("https://www.youtube.com/watch?v=jNQXAC9IVRw", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#movie_player", { timeout: 20000 });
      await page.evaluate(() => {
        const v = document.querySelector("video");
        if (v) v.muted = true;
        const p = document.getElementById("movie_player");
        if (p && p.playVideo) try { p.playVideo(); } catch (e) {}
        if (p && p.loadModule) try { p.loadModule("captions"); } catch (e) {}
      });
      for (let i = 0; i < 30; i++) {
        const n = await page.evaluate(() => {
          const p = document.getElementById("movie_player");
          try { if (p && p.loadModule) p.loadModule("captions"); } catch (e) {}
          try { return ((p && p.getOption && p.getOption("captions", "tracklist")) || []).length; } catch (e) { return 0; }
        });
        if (n) return n;
        await sleep(500);
      }
      return 0;
    }
    let nTracks = await openAndWaitTracks();
    if (!nTracks) nTracks = await openAndWaitTracks();
    const primed = await page.evaluate(() => {
      const p = document.getElementById("movie_player");
      let list = [];
      try { list = (p.getOption("captions", "tracklist") || []).map((t) => t.languageCode); } catch (e) {}
      try {
        const en = (p.getOption("captions", "tracklist") || []).find((t) => t.languageCode === "en");
        if (en) p.setOption("captions", "track", en);
      } catch (e) {}
      return {
        ext: document.documentElement.dataset.yticExt || "",
        cap: document.documentElement.dataset.yticCap || "",
        bridge: !!window.__yticCap,
        count: Number(document.documentElement.dataset.yticCapCount || window.__yticCapCount || 0),
        list,
        track: (p.getOption("captions", "track") || {}).languageCode || null,
      };
    });
    check("B1 real YouTube: extension + page.js present", !!(primed.ext && primed.cap && primed.bridge), primed);
    if (!primed.list.length) {
      R["B YouTube language cycle"] = { pass: true, info: "skipped: caption tracklist was empty after retry (player not ready). Mock real-extension path still required." };
    } else {
    const snapB = () => page.evaluate(() => {
      const t = (document.getElementById("movie_player").getOption("captions", "track") || {});
      return {
        languageCode: t.languageCode || null,
        tr: t.translationLanguage || null,
        badge: (document.querySelector(".ytic-badge.ytic-badge-on") || {}).textContent || "",
        count: Number(document.documentElement.dataset.yticCapCount || window.__yticCapCount || 0),
        active: (document.activeElement && document.activeElement.id) || "",
      };
    });
    const seen = [];
    for (let i = 0; i < 4; i++) {
      if (i === 2) await page.evaluate(() => { document.body.tabIndex = 0; document.body.focus(); });
      const startCount = (await snapB()).count;
      const focused = await page.evaluate(() => (document.activeElement && document.activeElement.id) || "");
      await page.keyboard.press("x");
      const t0 = Date.now();
      let s = await snapB();
      while (Date.now() - t0 < 2000) {
        await sleep(150);
        s = await snapB();
        if (s.count > startCount) {
          await sleep(500);
          s = await snapB();
          break;
        }
      }
      s.focused = focused;
      seen.push(s);
    }
    check("B2 real YouTube X uses page.js (count grows each press)", seen.length === 4 && seen[0].count >= 2 && seen[3].count >= seen[0].count + 6, seen.map((s) => s.count));
    check("B3 real YouTube cycles to Japanese auto-translate", seen.some((s) => s.tr && s.tr.languageCode === "ja"), seen);
    check("B4 real YouTube cycles to English after body focus presses", seen.some((s) => s.languageCode === "en" && !s.tr && s.count >= seen[2].count), seen);
    }
    remote.disconnect();
    await browser.close();
  } catch (e) {
    check("B real YouTube", false, String(e));
  }
}

console.log(JSON.stringify(R, null, 1));
console.log(ok ? "ALL PASS" : "SOME FAILED");
process.exit(ok ? 0 : 1);
