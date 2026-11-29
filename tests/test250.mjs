// 2.5.0: 高さキーの一括オンオフ、言語切り替え（X）、説明文の削除、行が増えないチェック。
// `node test250.mjs`（SRC / SHOTS で場所を変更可）。
import { firefox } from "playwright";
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
const url = (f) => pathToFileURL(path.resolve(f)).href;
const dir = process.env.SRC || "../src";
const shots = process.env.SHOTS || "./shots-250";
fs.mkdirSync(shots, { recursive: true });
const browser = await firefox.launch({ headless: true });
const R = {};
let ok = true;
const check = (name, cond, info) => { R[name] = { pass: !!cond, info }; if (!cond) ok = false; };
const SPY = "window.__sets=[];{const s=chrome.storage.local.set.bind(chrome.storage.local);chrome.storage.local.set=(o,cb)=>{window.__sets.push(Object.keys(o).sort());return s(o,cb);};}";

async function open(store) {
  const page = await browser.newPage({ viewport: { width: 854, height: 480 } });
  await page.addInitScript({ content: "window.__initialStore=" + JSON.stringify(store) + ";" + fs.readFileSync("stub.js", "utf8") + SPY });
  await page.goto(url("./page.html"));
  await page.addStyleTag({ content: fs.readFileSync(dir + "/invert.css", "utf8") + ".caption-window{transition:none!important}" });
  await page.addScriptTag({ content: fs.readFileSync(dir + "/content.js", "utf8") });
  await page.waitForTimeout(250);
  return page;
}
const key = (page, k, extra) => page.evaluate(({ k, extra }) => document.body.dispatchEvent(new KeyboardEvent("keydown", Object.assign({ key: k, code: "Key" + k.toUpperCase(), bubbles: true, cancelable: true }, extra || {}))), { k, extra });
const store = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__store)));
const cap = (page) => page.evaluate(() => JSON.parse(JSON.stringify({ track: window.ytCap.track, list: window.ytCap.list })));
const badge = (page) => page.evaluate(() => {
  const el = document.querySelector(".ytic-badge");
  return el && el.classList.contains("ytic-badge-on") ? el.textContent : "";
});

{ // A) 既定では E は従来どおり。posKeysOn:false なら素通し
  const page = await open({ settingsRev: 1, enabled: true, mode: "invert", capPos: 3 });
  await page.evaluate(() => ytShow("caption", 20));
  const np = await key(page, "e");
  await page.waitForTimeout(400);
  check("A1 default: E still steps height", np === false && (await store(page)).capPos === 4, { np, store: await store(page) });
  await page.close();
}
{ // A2
  const page = await open({ settingsRev: 1, enabled: true, mode: "invert", capPos: 3, posKeysOn: false });
  await page.evaluate(() => ytShow("caption", 20));
  const np = await key(page, "e");
  await page.waitForTimeout(400);
  check("A2 posKeysOn off: E passes through", np === true && (await store(page)).capPos === 3, { np });
  await page.close();
}

{ // B) X で ja → en(ASR) → off → ja。バッジ表示
  const page = await open({ settingsRev: 1, enabled: true, mode: "invert", lang: "ja" });
  await page.evaluate(() => ytShow("caption", 20));
  const np1 = await key(page, "x");
  await page.waitForTimeout(80);
  const c1 = await cap(page);
  const b1 = await badge(page);
  check("B1 X: ja -> en (ASR, no uploader en)", np1 === false && c1.track.languageCode === "en" && c1.track.kind === "asr" && !c1.track.translationLanguage && b1 === "英語", { c1, b1, np1 });
  const np2 = await key(page, "x");
  await page.waitForTimeout(80);
  const c2 = await cap(page);
  const b2 = await badge(page);
  check("B2 X: en -> off", np2 === false && !c2.track.languageCode && b2 === "オフ", { c2, b2 });
  await key(page, "x");
  await page.waitForTimeout(80);
  const c3 = await cap(page);
  const b3 = await badge(page);
  check("B3 X: off -> ja (uploader)", !c3.track.translationLanguage && c3.track.languageCode === "ja" && c3.track.kind === "" && b3 === "日本語", { c3, b3 });
  await page.close();
}

{ // C) 投稿者英語があればそれを優先。自動翻訳エントリは翻訳を使う
  const page = await open({ settingsRev: 1, enabled: true, mode: "invert", lang: "ja", langCycle: ["en", "tr:en", "off"] });
  await page.evaluate(() => {
    ytShow("caption", 20);
    window.ytCap.list = [
      { languageCode: "ja", languageName: "Japanese", kind: "", is_translateable: true, is_default: true, vss_id: ".ja" },
      { languageCode: "en", languageName: "English", kind: "", is_translateable: true, vss_id: ".en" },
      { languageCode: "en", languageName: "English (auto)", kind: "asr", is_translateable: true, vss_id: "a.en" }
    ];
    window.ytCap.track = { languageCode: "ja", languageName: "Japanese", kind: "", vss_id: ".ja" };
  });
  await key(page, "x");
  await page.waitForTimeout(80);
  const c1 = await cap(page);
  check("C1 en prefers uploader over ASR", c1.track.languageCode === "en" && c1.track.kind === "" && !c1.track.translationLanguage, c1.track);
  await key(page, "x");
  await page.waitForTimeout(80);
  const c2 = await cap(page);
  check("C2 tr:en forces auto-translate", c2.track.translationLanguage && c2.track.translationLanguage.languageCode === "en" && c2.track.languageCode === "ja", c2.track);
  const b2 = await badge(page);
  check("C3 badge shows auto-translate label", b2 === "英語（自動翻訳）", b2);
  await page.close();
}

{ // D) 使えない言語は飛ばし、使えるもの（またはオフ）を出してバッジ
  const page = await open({ settingsRev: 1, enabled: true, mode: "invert", lang: "ja", langCycle: ["pl", "ja", "off"] });
  await page.evaluate(() => {
    ytShow("caption", 20);
    window.ytCap.langs = [
      { languageCode: "en", languageName: "English" },
      { languageCode: "ja", languageName: "Japanese" },
      { languageCode: "ko", languageName: "Korean" }
    ];
    window.ytCap.track = { languageCode: "ja", languageName: "Japanese", kind: "", vss_id: ".ja" };
  });
  await key(page, "x");
  await page.waitForTimeout(80);
  const c1 = await cap(page);
  const b1 = await badge(page);
  // current ja, next is off (pl skipped — not in list and not translatable)
  check("D1 skip unavailable pl, land on off", !c1.track.languageCode && b1 === "オフ", { c1, b1 });
  await page.close();
}

{ // E) 翻訳対象として存在する言語は自動翻訳にフォールバック（ネイティブなし）
  const page = await open({ settingsRev: 1, enabled: true, mode: "invert", lang: "ja", langCycle: ["ko", "off"] });
  await page.evaluate(() => {
    ytShow("caption", 20);
    window.ytCap.track = {};
  });
  await key(page, "x");
  await page.waitForTimeout(80);
  const c1 = await cap(page);
  const b1 = await badge(page);
  check("E1 ko via auto-translate from default ja", c1.track.translationLanguage && c1.track.translationLanguage.languageCode === "ko" && c1.track.languageCode === "ja" && b1 === "韓国語", { c1, b1 });
  await page.close();
}

{ // F) 入力欄では X を無視。キーリピートも無視
  const page = await open({ settingsRev: 1, enabled: true, mode: "invert" });
  const np = await page.evaluate(() => {
    ytShow("caption", 20);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    return input.dispatchEvent(new KeyboardEvent("keydown", { key: "x", code: "KeyX", bubbles: true, composed: true, cancelable: true }));
  });
  await page.waitForTimeout(80);
  const c1 = await cap(page);
  check("F1 typing: X ignored, track stays ja", np === true && c1.track.languageCode === "ja", { np, c1 });
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "x", code: "KeyX", bubbles: true, cancelable: true, repeat: true })));
  await page.waitForTimeout(80);
  const c2 = await cap(page);
  check("F2 repeat ignored", c2.track.languageCode === "ja" && !c2.track.translationLanguage, c2.track);
  await page.close();
}

{ // G) ポップアップ: 説明文なし、チェックは字幕の高さと同じ行、既定値、保存は変えた項目だけ
  const page = await browser.newPage({ viewport: { width: 320, height: 1200 }, deviceScaleFactor: 2 });
  await page.addInitScript({ content: "window.__initialStore=" + JSON.stringify({ settingsRev: 1, enabled: true, mode: "invert", capPos: 1, lang: "ja" }) + ";" + fs.readFileSync("stub.js", "utf8") + SPY });
  await page.goto(url(dir + "/popup.html"));
  await page.waitForTimeout(300);
  const layout = await page.evaluate(() => {
    const hint = document.querySelector("[data-i18n='posKeyHint']") || Array.from(document.querySelectorAll("p,span,div")).find((n) => (n.textContent || "").includes("クリックしてキーを押す"));
    const cap = document.querySelector("[data-i18n='capPos']");
    const keys = document.getElementById("posKeysOn");
    const up = document.getElementById("posUpKey");
    const down = document.getElementById("posDownKey");
    const langKey = document.getElementById("langKey");
    const r = (el) => {
      const b = el.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), height: Math.round(b.height) };
    };
    const capRow = cap.closest(".row");
    const upRow = up.closest(".row");
    const downRow = down.closest(".row");
    return {
      hint: hint ? hint.textContent : null,
      upRowHasKeys: upRow.contains(keys),
      sameRowAsUp: Math.abs(r(up).top - r(keys).top) <= 8,
      capLabelHeight: r(cap).height,
      capRowHeight: r(capRow).height,
      keysChecked: keys.checked,
      up: up.textContent,
      down: down.textContent,
      langKey: langKey.textContent,
      slots: [0, 1, 2].map((i) => document.getElementById("langSlot" + i).value),
      slotLabels: [0, 1, 2].map((i) => document.getElementById("langSlot" + i).selectedOptions[0].textContent),
      posUpTop: r(up).top,
      capBottom: r(capRow).bottom,
      downBottom: r(down).bottom,
      upRowTop: r(upRow).top,
      downRowBottom: r(downRow).bottom,
      body: document.body.scrollHeight,
      mainChildren: Array.from(document.querySelector("main").children).map((e) => e.className || e.tagName),
    };
  });
  check("G1 hint text removed", !layout.hint, layout.hint);
  check("G2 posKeysOn on up-key row (no extra row)", layout.upRowHasKeys && layout.capLabelHeight <= 28, layout);
  check("G3 defaults: keys on, E/D/X, ja/en/off", layout.keysChecked && layout.up === "E" && layout.down === "D" && layout.langKey === "X" && JSON.stringify(layout.slots) === JSON.stringify(["ja", "en", "off"]) && layout.slotLabels[2] === "オフ", layout);
  const gap = layout.posUpTop - layout.capBottom;
  const block = layout.downRowBottom - layout.upRowTop;
  check("G4 pos keys sit directly under capPos; two key rows only", gap >= 0 && gap <= 12 && block <= 80, { gap, block, layout });
  const h0 = await page.evaluate(() => document.body.scrollHeight);
  await page.setViewportSize({ width: 320, height: h0 });
  const shot = path.join(shots, "popup-2.5.0.png");
  await page.screenshot({ path: shot, fullPage: true });
  R.screenshot = { pass: true, info: shot };
  await page.evaluate(() => window.__sets.length = 0);
  await page.click("#posKeysOn");
  await page.waitForTimeout(80);
  check("G5 toggling posKeysOn writes only posKeysOn", JSON.stringify(await page.evaluate(() => window.__sets)) === JSON.stringify([["posKeysOn"]]), await page.evaluate(() => window.__sets));
  await page.evaluate(() => window.__sets.length = 0);
  await page.selectOption("#langSlot2", "tr:ko");
  await page.waitForTimeout(80);
  const st = await page.evaluate(() => window.__store);
  check("G6 changing a slot writes only langCycle", JSON.stringify(await page.evaluate(() => window.__sets)) === JSON.stringify([["langCycle"]]) && JSON.stringify(st.langCycle) === JSON.stringify(["ja", "en", "tr:ko"]), { sets: await page.evaluate(() => window.__sets), st });
  await page.close();
}

{ // H) 新しいキーは初回移行で書かない
  const page = await open({});
  await page.waitForTimeout(150);
  const st = await store(page);
  check("H1 fresh install still only settingsRev + enabled/mode", JSON.stringify(st) === JSON.stringify({ settingsRev: 1, enabled: true, mode: "invert" }), st);
  await page.close();
}

{ // I) トラック一覧が空ならオフへ落とさない。バッジはプレーヤー中央
  const page = await open({ settingsRev: 1, enabled: true, mode: "invert", lang: "ja" });
  await page.evaluate(() => {
    window.ytCap.list = [];
    window.ytCap.track = {};
    ytClear && ytClear();
  });
  await key(page, "x");
  await page.waitForTimeout(300);
  const c1 = await cap(page);
  const b1 = await badge(page);
  check("I1 empty list: X does not land on オフ", !c1.track.languageCode && b1 === "", { c1, b1 });
  await page.evaluate(() => {
    window.ytCap.list = [
      { languageCode: "ja", languageName: "Japanese", kind: "", is_translateable: true, is_default: true, vss_id: ".ja" },
      { languageCode: "en", languageName: "English", kind: "asr", is_translateable: true, vss_id: "a.en" }
    ];
    window.ytCap.track = { languageCode: "ja", languageName: "Japanese", kind: "", vss_id: ".ja" };
    ytShow("caption", 20);
  });
  await key(page, "e");
  await page.waitForTimeout(80);
  const pos = await page.evaluate(() => {
    const badge = document.querySelector(".ytic-badge");
    const player = document.getElementById("movie_player");
    if (!badge || !player) return null;
    const br = badge.getBoundingClientRect();
    const pr = player.getBoundingClientRect();
    const cs = getComputedStyle(badge);
    return {
      text: badge.textContent,
      on: badge.classList.contains("ytic-badge-on"),
      dx: (br.left + br.width / 2) - (pr.left + pr.width / 2),
      dy: (br.top + br.height / 2) - (pr.top + pr.height / 2),
      top: cs.top,
      left: cs.left,
    };
  });
  check("I2 height badge centered on player", pos && pos.on && Math.abs(pos.dx) <= 8 && Math.abs(pos.dy) <= 8, pos);
  await page.close();
}

console.log(JSON.stringify(R, null, 1));
console.log(ok ? "ALL PASS" : "SOME FAILED");
await browser.close();
process.exit(ok ? 0 : 1);
