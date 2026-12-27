import { pinnedPages } from "./pages.mjs";
import { catalog } from "./contracts.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { demo, manager } from "./demo.mjs";
export function preview(options) {
  const { api, inbox, keys } = demo(options);
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
    );
    const host = "127.0.0.1:" + req.socket.localPort;
    if (req.headers.host !== host) return res.writeHead(403).end();
    try {
      const path = new URL(req.url, "http://" + host).pathname;
      if (path === "/api/archive-sign") {
        res.setHeader("Content-Type", "application/json");
        if (
          req.method !== "POST" ||
          req.headers.origin !== "http://" + host ||
          req.headers["content-type"] !== "application/json"
        )
          return res.writeHead(403).end();
        let input = "";
        req.setEncoding("utf8");
        for await (const piece of req) {
          input += piece;
          if (input.length > 50000) throw Error("입력 크기 초과");
        }
        return res.end(JSON.stringify(await api(JSON.parse(input), manager)));
      }
      if (path === "/demo-public.pem")
        return res.end(keys.publicKey.export({ type: "spki", format: "pem" }));
      if (path === "/inbox") {
        res.setHeader("Content-Type", "text/html;charset=utf-8");
        return res.end(
          "<h1>합성 수신함</h1>" +
            inbox
              .map((m, i) =>
                m.link
                  ? '<p><a href="/signatures/sign/#v1.' +
                    m.id +
                    "." +
                    m.link +
                    '">전자문서 ' +
                    (i + 1) +
                    "</a></p>"
                  : "",
              )
              .join(""),
        );
      }
      if (
        !/^\/(?:index\.html|firebase-config\.js|(?:assets|signatures|icons)\/[a-zA-Z0-9_./-]*)?$/.test(
          path,
        ) ||
        path.includes("..")
      )
        return res.writeHead(404).end();
      const name = path.endsWith("/") ? path + "index.html" : path;
      const type = {
        html: "text/html",
        css: "text/css",
        js: "text/javascript",
        png: "image/png",
      }[name.split(".").at(-1)];
      if (!type) return res.writeHead(404).end();
      res.setHeader("Content-Type", type + ";charset=utf-8");
      if (name === "/firebase-config.js")
        return res.end("window.ARCHIVE_SIGN_ENABLED=true");
      let file = await readFile(new URL("../../core" + name, import.meta.url));
      if (name === "/assets/app.js")
        file =
          file.toString().split("\nenhanceNav();")[0] +
          "\nenhanceNav();activateNav();";
      if (name === "/index.html")
        file = file
          .toString()
          .replace("<html ", '<html data-core-access="manager" ')
          .replace(
            '<div id="coreAccessLoading"',
            '<div hidden id="coreAccessLoading"',
          )
          .replace(
            /<main[\s\S]*$/,
            '<main class="main"><h1>개발 미리보기</h1>회원 메뉴에서 전자서명을 선택하세요. <a href="/inbox" target="_blank">합성 수신함</a></main></div></body></html>',
          );
      res.end(file);
    } catch (e) {
      res
        .writeHead(400, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: e.message }));
    }
  });
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  preview({
    loadPages: pinnedPages(
      new URL("../../artifacts/archive-sign/blank/", import.meta.url),
      catalog,
    ),
  }).listen(48763, "127.0.0.1", () => console.log("http://127.0.0.1:48763/"));
