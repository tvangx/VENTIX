import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { URL } from "node:url";
import { extname, resolve, sep } from "node:path";

const root = resolve("dist");
const prefix = "/staff";
const port = Number(process.env.PORT ?? 8080);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

createServer(async (req, res) => {
  if (!["GET", "HEAD"].includes(req.method)) {
    res.writeHead(405).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://staff-pwa").pathname);
    if (pathname === prefix) {
      res.writeHead(301, { Location: `${prefix}/` }).end();
      return;
    }
    if (!pathname.startsWith(`${prefix}/`)) {
      res.writeHead(404).end();
      return;
    }
    const rel = pathname.slice(prefix.length);
    if (rel.split("/").some((part) => part.startsWith(".")) || rel.includes("\\")) {
      res.writeHead(404).end();
      return;
    }
    let file = resolve(root, `.${rel}`);
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(404).end();
      return;
    }
    const exists = await stat(file).catch(() => null);
    if (!exists?.isFile()) {
      if (extname(rel) || rel.startsWith("/api/") || rel === "/api") {
        res.writeHead(404).end();
        return;
      }
      file = resolve(root, "index.html");
    }
    const headers = {
      "Content-Type": types[extname(file)] ?? "application/octet-stream",
      "Cache-Control": rel.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : "no-cache",
      "X-Content-Type-Options": "nosniff",
    };
    if (rel === "/sw.js") {
      headers["Service-Worker-Allowed"] = `${prefix}/`;
    }
    res.writeHead(200, headers);
    if (req.method === "HEAD") res.end();
    else
      createReadStream(file)
        .on("error", () => res.destroy())
        .pipe(res);
  } catch {
    res.writeHead(400).end();
  }
}).listen(port, "0.0.0.0");
