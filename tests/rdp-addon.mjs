// Firefox のリモートデバッグプロトコルで、一時アドオンを入れる（テスト用）。
import net from "net";

function parse(buf) {
  const colon = buf.indexOf(58);
  if (colon < 1) return null;
  const len = parseInt(buf.subarray(0, colon).toString(), 10);
  if (!Number.isFinite(len) || buf.length < colon + 1 + len) return null;
  return { msg: JSON.parse(buf.subarray(colon + 1, colon + 1 + len).toString()), rest: buf.subarray(colon + 1 + len) };
}

export function connectRdp(port, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    let buf = Buffer.alloc(0);
    const pending = new Map();
    const timer = setTimeout(() => { sock.destroy(); reject(new Error("RDP timeout")); }, timeoutMs);
    function onData(chunk) {
      buf = Buffer.concat([buf, chunk]);
      while (true) {
        const got = parse(buf);
        if (!got) break;
        buf = got.rest;
        const from = got.msg.from || "root";
        const deferred = pending.get(from);
        if (deferred) {
          pending.delete(from);
          if (got.msg.error) deferred.reject(new Error(got.msg.error + ": " + (got.msg.message || "")));
          else deferred.resolve(got.msg);
        }
      }
    }
    sock.on("data", onData);
    sock.on("error", (e) => { clearTimeout(timer); reject(e); });
    sock.on("connect", () => {
      // 最初の root グリーティングを待つ
      pending.set("root", {
        resolve: (hello) => {
          clearTimeout(timer);
          function request(props) {
            const req = typeof props === "string" ? { to: "root", type: props } : props;
            const s = JSON.stringify(req);
            return new Promise((res, rej) => {
              pending.set(req.to, { resolve: res, reject: rej });
              sock.write(Buffer.from(s).length + ":" + s);
            });
          }
          resolve({
            hello,
            request,
            async installTemporaryAddon(addonPath) {
              const root = await request("getRoot");
              if (!root.addonsActor) throw new Error("no addonsActor");
              return request({ to: root.addonsActor, type: "installTemporaryAddon", addonPath, openDevTools: false });
            },
            disconnect() { sock.end(); },
          });
        },
        reject,
      });
    });
  });
}
