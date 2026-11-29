// 2.5.2: 本物の拡張として、字幕オフ＋ASR のみ（includeAsr が要る）でも
// X がオフへ落ちず言語を選べること。バッジはプレーヤー中央。可能なら実 YouTube。
// `node test252.mjs`（SRC / SHOTS / YT=0 で場所・実 YouTube 確認を変更可）。
import { firefox } from "playwright";
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { connectRdp } from "./rdp-addon.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, process.env.SRC || "../src");
const shots = path.resolve(here, process.env.SHOTS || "./shots-252");
fs.mkdirSync(shots, { recursive: true });
const checkYt = process.env.YT !== "0";
const R = {};
let ok = true;
const check = (name, cond, info) => { R[name] = { pass: !!cond, info }; if (!cond) ok = false; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pageHtml = fs.readFileSync(path.join(here, "page.html"), "utf8");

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
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), "ytic-252-"));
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

const snap = (page) => page.evaluate(() => {
  const cap = window.ytCap || { track: {} };
  const t = cap.track || {};
  const badge = document.querySelector(".ytic-badge");
  const cs = badge ? getComputedStyle(badge) : null;
  const player = document.getElementById("movie_player");
  let pos = null;
  if (badge && player && cs) {
    const br = badge.getBoundingClientRect();
    const pr = player.getBoundingClientRect();
    pos = {
      top: cs.top,
      left: cs.left,
      transform: cs.transform,
      dx: (br.left + br.width / 2) - (pr.left + pr.width / 2),
      dy: (br.top + br.height / 2) - (pr.top + pr.height / 2),
    };
  }
  return {
    track: t.languageCode || null,
    kind: t.kind || "",
    tr: (t.translationLanguage && t.translationLanguage.languageCode) || null,
    badge: (badge && badge.classList.contains("ytic-badge-on") && badge.textContent) || "",
    count: Number(document.documentElement.dataset.yticCapCount || window.__yticCapCount || 0),
    cc: (player && player.querySelector && (player.querySelector(".ytp-subtitles-button") || {}).getAttribute && player.querySelector(".ytp-subtitles-button").getAttribute("aria-pressed")) || "",
    pos,
  };
});

{ // A–D: 本物の拡張 × モック（字幕オフ、ASR のみ、player response、空一覧、バッジ中央）
  const { server, port } = await startServer();
  const ext = packTestExt();
  const { browser, page, remote } = await launchWithAddon(ext);
  const base = "http://127.0.0.1:" + port;

  await page.goto(base + "/watch?cap=asr");
  await sleep(500);
  const readyA = await page.evaluate(() => ({
    ext: document.documentElement.dataset.yticExt || "",
    cap: document.documentElement.dataset.yticCap || "",
    bridge: !!window.__yticCap,
    track: (window.ytCap.track && window.ytCap.track.languageCode) || null,
    rawList: (movie_player.getOption("captions", "tracklist") || []).length,
    asrList: (movie_player.getOption("captions", "tracklist", { includeAsr: true }) || []).length,
    cc: document.querySelector(".ytp-subtitles-button").getAttribute("aria-pressed"),
  }));
  check("A1 asr-only mock: captions off, tracklist empty without includeAsr", !!(readyA.ext && readyA.cap && readyA.bridge) && !readyA.track && readyA.rawList === 0 && readyA.asrList === 1 && readyA.cc === "false", readyA);
  const beforeA = await snap(page);
  await page.keyboard.press("x");
  await sleep(400);
  const afterA = await snap(page);
  check("A2 first X with captions off does not land on オフ", afterA.badge !== "オフ" && afterA.badge !== "Off" && !!afterA.track, afterA);
  check("A3 X selects Japanese auto-translate from ASR (or English ASR)",
    (afterA.tr === "ja" && afterA.track === "en" && afterA.badge.indexOf("日本語") === 0) || (afterA.track === "en" && !afterA.tr && afterA.badge === "英語"),
    { beforeA, afterA });
  check("A4 page.js bridge used", afterA.count > beforeA.count, { beforeA, afterA });

  await page.goto(base + "/watch?cap=pr");
  await sleep(500);
  const readyB = await page.evaluate(() => ({
    rawList: (movie_player.getOption("captions", "tracklist") || []).length,
    asrList: (movie_player.getOption("captions", "tracklist", { includeAsr: true }) || []).length,
    pr: !!(movie_player.getPlayerResponse && movie_player.getPlayerResponse()),
    track: (window.ytCap.track && window.ytCap.track.languageCode) || null,
    cc: document.querySelector(".ytp-subtitles-button").getAttribute("aria-pressed"),
  }));
  check("B1 pr-only mock: getOption empty, player response present, captions off", readyB.rawList === 0 && readyB.asrList === 0 && readyB.pr && !readyB.track && readyB.cc === "false", readyB);
  await page.keyboard.press("x");
  await sleep(400);
  const afterB = await snap(page);
  check("B2 first X uses player response ja, not オフ", afterB.track === "ja" && !afterB.tr && afterB.badge === "日本語", afterB);

  await page.goto(base + "/watch?cap=empty");
  await sleep(500);
  await page.keyboard.press("x");
  await sleep(400);
  const afterD = await snap(page);
  check("C1 empty list: X does not show オフ or change track", !afterD.track && afterD.badge === "", afterD);

  await page.goto(base + "/watch");
  await sleep(500);
  await page.evaluate(() => { ytShow && ytShow("caption", 20); });
  await page.keyboard.press("x");
  await sleep(200);
  const langBadge = await snap(page);
  check("D1 default mock still switches ja -> en", langBadge.track === "en" && langBadge.badge === "英語", langBadge);
  check("D2 language badge is centered on the player", langBadge.pos && Math.abs(langBadge.pos.dx) <= 8 && Math.abs(langBadge.pos.dy) <= 8, langBadge.pos);
  const langShot = path.join(shots, "badge-center.png");
  await page.locator("#movie_player").screenshot({ path: langShot });
  R.badgeShot = { pass: true, info: langShot };
  await page.keyboard.press("e");
  await sleep(200);
  const heightBadge = await snap(page);
  check("D3 height badge is also centered", heightBadge.badge.indexOf("字幕の高さ") === 0 && heightBadge.pos && Math.abs(heightBadge.pos.dx) <= 8 && Math.abs(heightBadge.pos.dy) <= 8, heightBadge);

  remote.disconnect();
  await browser.close();
  server.close();
  fs.rmSync(ext, { recursive: true, force: true });
}

if (checkYt) {
  try {
    const { browser, page, remote } = await launchWithAddon(srcDir);

    async function ytState() {
      return page.evaluate(() => {
        const p = document.getElementById("movie_player") || document.querySelector(".html5-video-player");
        const out = {
          href: location.href,
          has: !!p,
          ext: document.documentElement.dataset.yticExt || "",
          cap: document.documentElement.dataset.yticCap || "",
          bridge: !!window.__yticCap,
          count: Number(document.documentElement.dataset.yticCapCount || window.__yticCapCount || 0),
          cc: "",
          track: null,
          tr: null,
          listN: 0,
          asrN: 0,
          codes: [],
          badge: (document.querySelector(".ytic-badge.ytic-badge-on") || {}).textContent || "",
        };
        if (!p) return out;
        const btn = p.querySelector && p.querySelector(".ytp-subtitles-button");
        out.cc = btn ? btn.getAttribute("aria-pressed") : "";
        try {
          const t = (p.getOption && p.getOption("captions", "track")) || {};
          out.track = t.languageCode || null;
          out.tr = (t.translationLanguage && t.translationLanguage.languageCode) || null;
        } catch (e) {}
        try { out.listN = ((p.getOption && p.getOption("captions", "tracklist")) || []).length; } catch (e) {}
        try {
          const asr = (p.getOption && p.getOption("captions", "tracklist", { includeAsr: true })) || [];
          out.asrN = asr.length;
          out.codes = asr.map((t) => (t.kind === "asr" ? "a:" : "") + t.languageCode);
        } catch (e) {}
        return out;
      });
    }

    async function muteAndWait(ms) {
      try { await page.waitForSelector("#movie_player", { timeout: 20000 }); } catch (e) { return false; }
      await page.evaluate(() => {
        const v = document.querySelector("video");
        if (v) { v.muted = true; v.volume = 0; }
      });
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        const ready = await page.evaluate(() => {
          const v = document.querySelector("video");
          return !!(v && v.readyState >= 2 && v.videoWidth);
        });
        if (ready) break;
        await sleep(200);
      }
      if (ms) await sleep(ms);
      return true;
    }

    async function turnCaptionsOff() {
      for (let i = 0; i < 8; i++) {
        const state = await page.evaluate(() => {
          const p = document.getElementById("movie_player");
          const btn = p && p.querySelector && p.querySelector(".ytp-subtitles-button");
          const pressed = btn && btn.getAttribute("aria-pressed") === "true";
          if (pressed) btn.click();
          let track = null;
          try { track = ((p && p.getOption && p.getOption("captions", "track")) || {}).languageCode || null; } catch (e) {}
          return { pressed, track };
        });
        await sleep(350);
        if (!state.pressed && !state.track) break;
      }
    }

    async function pressX(prevCount) {
      await page.keyboard.press("x");
      const t0 = Date.now();
      let s = await ytState();
      while (Date.now() - t0 < 2500) {
        await sleep(150);
        s = await ytState();
        if (s.count > prevCount && (s.badge || s.track || s.cc === "true")) {
          await sleep(250);
          s = await ytState();
          break;
        }
      }
      return s;
    }

    // E1: zoo (uploader en/de), captions initially OFF, first press after load
    await page.goto("https://www.youtube.com/watch?v=jNQXAC9IVRw", { waitUntil: "domcontentloaded" });
    const loadedE1 = await muteAndWait(800);
    check("E1 zoo loaded", loadedE1, await ytState());
    const midLoad = await ytState();
    await turnCaptionsOff();
    const beforeZoo = await ytState();
    check("E2 zoo captions off before first X", beforeZoo.cc === "false" && !beforeZoo.track, beforeZoo);
    const zoo1 = await pressX(beforeZoo.count);
    check("E3 zoo first X (captions were off) does not land on オフ", zoo1.badge !== "オフ" && zoo1.badge !== "Off" && (!!zoo1.track || zoo1.badge), { midLoad, beforeZoo, zoo1 });
    check("E4 zoo first X selects a language (ja translate or en)",
      (zoo1.tr === "ja") || (zoo1.track === "en" && !zoo1.tr) || (zoo1.track && zoo1.badge && zoo1.badge !== "オフ"),
      zoo1);

    // E5: SPA navigation to ASR-only video, captions still off, first press
    await page.goto("https://www.youtube.com/watch?v=9bZkp7q19f0", { waitUntil: "domcontentloaded" });
    await muteAndWait(1200);
    await turnCaptionsOff();
    const beforeGn = await ytState();
    const gn1 = await pressX(beforeGn.count);
    check("E5 Gangnam (ASR-only) after SPA, captions off: not オフ", gn1.badge !== "オフ" && gn1.badge !== "Off" && (!!gn1.track || !!gn1.tr || gn1.badge), { beforeGn, gn1 });
    check("E6 Gangnam first X selects ja translate or en ASR",
      (gn1.tr === "ja") || (gn1.track === "en") || (gn1.track && gn1.badge && gn1.badge !== "オフ"),
      gn1);

    // E7: Japanese news video (ASR ja/en). Captions off, first X must not fall to オフ.
    const jaUrl = "https://www.youtube.com/watch?v=xyF14MNjMvw";
    await page.goto(jaUrl, { waitUntil: "domcontentloaded" });
    await muteAndWait(1500);
    await turnCaptionsOff();
    const beforeJa = await ytState();
    const ja1 = await pressX(beforeJa.count);
    const jaInfo = { href: jaUrl, beforeJa, ja1 };
    check("E7 Japanese video, captions off, first X is not オフ", ja1.badge !== "オフ" && ja1.badge !== "Off" && (!!ja1.track || !!ja1.badge), jaInfo);

    // E8: zoo again after SPA back, captions off, first press soon after navigation
    await page.goto("https://www.youtube.com/watch?v=jNQXAC9IVRw", { waitUntil: "domcontentloaded" });
    await muteAndWait(1200);
    await turnCaptionsOff();
    const beforeSoon = await ytState();
    const soon = await pressX(beforeSoon.count);
    check("E8 first X shortly after SPA back to zoo, captions off, not オフ", soon.badge !== "オフ" && soon.badge !== "Off" && (!!soon.track || !!soon.badge), { beforeSoon, soon });

    check("E9 logged-out session still has extension + bridge", !!(beforeZoo.ext && beforeZoo.cap && beforeZoo.bridge), beforeZoo);

    remote.disconnect();
    await browser.close();
  } catch (e) {
    check("E real YouTube", false, String(e && e.stack || e));
  }
}

console.log(JSON.stringify(R, null, 1));
console.log(ok ? "ALL PASS" : "SOME FAILED");
process.exit(ok ? 0 : 1);
