/* ページ側から movie_player の字幕 API を呼ぶ（content script の隔離空間からは直接呼べない）。 */
(function () {
  "use strict";
  if (window.__yticCap) return;
  window.__yticCap = true;

  function player() {
    return document.getElementById("movie_player") || document.querySelector(".html5-video-player");
  }

  function plain(value) {
    try {
      return JSON.parse(JSON.stringify(value == null ? null : value));
    } catch (e) {
      return null;
    }
  }

  function run(op, track) {
    const p = player();
    if (!p || typeof p.getOption !== "function") return { ok: false };
    try {
      if (typeof p.loadModule === "function") p.loadModule("captions");
      if (op === "list") {
        return {
          ok: true,
          list: plain(p.getOption("captions", "tracklist")) || [],
          track: plain(p.getOption("captions", "track")) || {},
          langs: plain(p.getOption("captions", "translationLanguages")) || [],
        };
      }
      if (op === "set") {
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
    const result = run(data.op, data.track);
    result.source = "ytic-cap-res";
    result.id = data.id;
    window.postMessage(result, "*");
  });
})();
