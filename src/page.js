/* ページ側から movie_player の字幕 API を呼ぶ（content script の隔離空間からは直接呼べない）。 */
(function () {
  "use strict";
  if (window.__yticCap) return;
  window.__yticCap = true;

  function player() {
    return document.getElementById("movie_player") || document.querySelector(".html5-video-player");
  }

  function textOf(value) {
    if (value == null) return "";
    if (typeof value === "string") return value;
    if (typeof value === "object") {
      if (value.simpleText) return String(value.simpleText);
      if (Array.isArray(value.runs)) return value.runs.map((r) => (r && r.text) || "").join("");
    }
    return "";
  }

  function plainTrack(t) {
    if (!t || typeof t !== "object") return {};
    const out = {
      languageCode: t.languageCode || t.language_code || "",
      languageName: textOf(t.languageName || t.displayName || t.name) || "",
      kind: t.kind || "",
      vss_id: t.vss_id || t.vssId || "",
      is_translateable: t.is_translateable !== false && t.isTranslatable !== false,
      is_default: !!(t.is_default || t.isDefault),
    };
    const tr = t.translationLanguage || t.translation_language;
    if (tr && (tr.languageCode || tr.language_code)) {
      out.translationLanguage = {
        languageCode: tr.languageCode || tr.language_code,
        languageName: textOf(tr.languageName || tr.language_name),
      };
    }
    return out;
  }

  function plainList(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const t = plainTrack(list[i]);
      if (t.languageCode) out.push(t);
    }
    return out;
  }

  function plainLangs(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const l = list[i] || {};
      const code = l.languageCode || l.language_code || l.code || "";
      if (code) out.push({ languageCode: code, languageName: textOf(l.languageName || l.language_name || l.name) });
    }
    return out;
  }

  function fromResponse(p) {
    let pr = null;
    try {
      if (p && typeof p.getPlayerResponse === "function") pr = p.getPlayerResponse();
    } catch (e) { /* ignore */ }
    if (!pr) {
      try { pr = window.ytInitialPlayerResponse || null; } catch (e) { pr = null; }
    }
    const cap = pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer;
    if (!cap) return { tracks: [], langs: [] };
    const tracks = (cap.captionTracks || []).map((t) => ({
      languageCode: t.languageCode || "",
      languageName: textOf(t.name || t.languageName),
      kind: t.kind || "",
      vss_id: t.vssId || t.vss_id || "",
      is_translateable: t.isTranslatable !== false && t.is_translateable !== false,
      is_default: !!(t.is_default || t.isDefault),
    }));
    const langs = (cap.translationLanguages || []).map((l) => ({
      languageCode: l.languageCode || l.language_code || "",
      languageName: textOf(l.languageName || l.language_name),
    }));
    return { tracks: plainList(tracks), langs: plainLangs(langs) };
  }

  function option(p, name, extra) {
    try {
      if (extra !== undefined) return p.getOption("captions", name, extra);
      return p.getOption("captions", name);
    } catch (e) {
      return null;
    }
  }

  function optionList(p) {
    let list = plainList(option(p, "tracklist", { includeAsr: true }));
    if (!list.length) list = plainList(option(p, "tracklist"));
    return list;
  }

  function captionsOn(p) {
    const track = plainTrack(option(p, "track") || {});
    if (track.languageCode) return true;
    try {
      const btn = p.querySelector && p.querySelector(".ytp-subtitles-button");
      if (btn && btn.getAttribute("aria-pressed") === "true") return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function mergeByKey(base, extra) {
    const out = base.slice();
    const seen = {};
    for (let i = 0; i < out.length; i++) {
      const t = out[i];
      seen[(t.kind === "asr" ? "a:" : "") + String(t.languageCode).toLowerCase()] = true;
    }
    for (let i = 0; i < extra.length; i++) {
      const t = extra[i];
      const key = (t.kind === "asr" ? "a:" : "") + String(t.languageCode).toLowerCase();
      if (t.languageCode && !seen[key]) {
        seen[key] = true;
        out.push(t);
      }
    }
    return out;
  }

  function read(p) {
    const fb = fromResponse(p);
    const list = mergeByKey(optionList(p), fb.tracks);
    let langs = plainLangs(option(p, "translationLanguages"));
    if (!langs.length) langs = fb.langs;
    return { list: list, langs: langs, track: plainTrack(option(p, "track") || {}) };
  }

  function waitForList(p, ms) {
    return new Promise((resolve) => {
      let done = false;
      function stop(data) {
        if (done) return;
        done = true;
        try { p.removeEventListener("onApiChange", onApi); } catch (e) { /* ignore */ }
        clearInterval(iv);
        clearTimeout(to);
        resolve(data);
      }
      function onApi() {
        const data = read(p);
        if (data.list.length) stop(data);
      }
      try { p.addEventListener("onApiChange", onApi); } catch (e) { /* ignore */ }
      const iv = setInterval(onApi, 120);
      const to = setTimeout(() => stop(read(p)), ms);
      onApi();
    });
  }

  function collect(p) {
    try {
      if (typeof p.loadModule === "function") p.loadModule("captions");
    } catch (e) { /* ignore */ }
    return waitForList(p, 600).then((data) => {
      if (data.list.length) return data;
      try { p.setOption("captions", "reload", true); } catch (e) { /* ignore */ }
      return waitForList(p, 500);
    }).then((data) => {
      if (data.list.length || captionsOn(p)) return data;
      try {
        if (typeof p.toggleSubtitles === "function") p.toggleSubtitles();
      } catch (e) { /* ignore */ }
      return waitForList(p, 700);
    });
  }

  function run(op, track) {
    const p = player();
    if (!p || typeof p.getOption !== "function") return { ok: false };
    try {
      if (op === "list") {
        return collect(p).then((data) => {
          data.ok = true;
          return data;
        });
      }
      if (op === "set") {
        try {
          if (typeof p.loadModule === "function") p.loadModule("captions");
        } catch (e) { /* ignore */ }
        p.setOption("captions", "track", track || {});
        return { ok: true };
      }
    } catch (e) {
      return { ok: false };
    }
    return { ok: false };
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "ytic-cap-req") return;
    window.__yticCapCount = (window.__yticCapCount || 0) + 1;
    document.documentElement.dataset.yticCapCount = String(window.__yticCapCount);
    Promise.resolve(run(data.op, data.track)).then((result) => {
      if (!result) result = { ok: false };
      result.source = "ytic-cap-res";
      result.id = data.id;
      window.postMessage(result, "*");
    }).catch(() => {
      window.postMessage({ source: "ytic-cap-res", id: data.id, ok: false }, "*");
    });
  });
})();
