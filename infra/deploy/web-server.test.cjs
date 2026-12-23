const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { spawn } = require("node:child_process");

test("static server serves SPA refresh, assets and refuses API/dotfiles/methods", async () => {
  const dir = mkdtempSync(join(tmpdir(), "t208-web-"));
  mkdirSync(join(dir, "dist/assets"), { recursive: true });
  writeFileSync(join(dir, "dist/index.html"), "<html>real-built-spa-fixture</html>");
  writeFileSync(join(dir, "dist/assets/test.js"), "export const fixture = true;");
  const child = spawn(process.execPath, [resolve(__dirname, "../../apps/web/server.mjs")], {
    cwd: dir,
    stdio: "pipe",
  });
  let error = "";
  child.stderr.on("data", (data) => {
    error += data;
  });
  try {
    const deadline = Date.now() + 10000;
    while (true) {
      if (child.exitCode !== null) throw new Error(error);
      try {
        await fetch("http://127.0.0.1:8080/");
        break;
      } catch {
        if (Date.now() > deadline) throw new Error("Static server readiness timeout");
        await new Promise((done) => setTimeout(done, 50));
      }
    }
    for (const path of ["/", "/login", "/events/fixture/seats"]) {
      const res = await fetch(`http://127.0.0.1:8080${path}`);
      assert.equal(res.status, 200);
      assert.match(await res.text(), /real-built-spa-fixture/);
      assert.equal(res.headers.get("cache-control"), "no-cache");
    }
    const asset = await fetch("http://127.0.0.1:8080/assets/test.js");
    assert.match(asset.headers.get("cache-control"), /immutable/);
    assert.match(asset.headers.get("content-type"), /javascript/);
    for (const path of [
      "/api",
      "/api/unknown",
      "/.env",
      "/%2eenv",
      "/missing.js",
      "/mockServiceWorker.js",
      "/bad%ZZ",
    ]) {
      assert.ok([400, 404].includes((await fetch(`http://127.0.0.1:8080${path}`)).status), path);
    }
    assert.equal((await fetch("http://127.0.0.1:8080/", { method: "POST" })).status, 405);
    assert.equal(await (await fetch("http://127.0.0.1:8080/login", { method: "HEAD" })).text(), "");
  } finally {
    child.kill();
    await new Promise((done) => child.once("exit", done));
  }
});

test("staff-pwa static server serves /staff/ SPA, manifest, sw.js and redirects /staff", async () => {
  const dir = mkdtempSync(join(tmpdir(), "t208-staff-"));
  mkdirSync(join(dir, "dist/assets"), { recursive: true });
  writeFileSync(join(dir, "dist/index.html"), "<html>staff-pwa-fixture</html>");
  writeFileSync(join(dir, "dist/assets/app.js"), "export const staff = true;");
  writeFileSync(join(dir, "dist/sw.js"), "self.addEventListener('fetch', () => {});");
  writeFileSync(join(dir, "dist/manifest.webmanifest"), '{"name":"VENTIX"}');
  const child = spawn(process.execPath, [resolve(__dirname, "../../apps/staff-pwa/server.mjs")], {
    cwd: dir,
    env: { ...process.env, PORT: "8081" },
    stdio: "pipe",
  });
  let error = "";
  child.stderr.on("data", (data) => {
    error += data;
  });
  try {
    const deadline = Date.now() + 10000;
    while (true) {
      if (child.exitCode !== null) throw new Error(error);
      try {
        await fetch("http://127.0.0.1:8081/staff/");
        break;
      } catch {
        if (Date.now() > deadline) throw new Error("Staff static server readiness timeout");
        await new Promise((done) => setTimeout(done, 50));
      }
    }
    const redir = await fetch("http://127.0.0.1:8081/staff", { redirect: "manual" });
    assert.equal(redir.status, 301);
    assert.equal(redir.headers.get("location"), "/staff/");

    for (const path of ["/staff/", "/staff/scan", "/staff/merch"]) {
      const res = await fetch(`http://127.0.0.1:8081${path}`);
      assert.equal(res.status, 200, path);
      assert.match(await res.text(), /staff-pwa-fixture/);
      assert.equal(res.headers.get("cache-control"), "no-cache");
    }
    const asset = await fetch("http://127.0.0.1:8081/staff/assets/app.js");
    assert.match(asset.headers.get("cache-control"), /immutable/);
    assert.match(asset.headers.get("content-type"), /javascript/);
    const sw = await fetch("http://127.0.0.1:8081/staff/sw.js");
    assert.equal(sw.status, 200);
    assert.equal(sw.headers.get("service-worker-allowed"), "/staff/");
    assert.equal(sw.headers.get("cache-control"), "no-cache");
    const manifest = await fetch("http://127.0.0.1:8081/staff/manifest.webmanifest");
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers.get("content-type"), /manifest\+json/);

    for (const path of ["/", "/staff/.env", "/staff/api", "/staff/missing.js"]) {
      assert.equal((await fetch(`http://127.0.0.1:8081${path}`)).status, 404, path);
    }
    assert.equal((await fetch("http://127.0.0.1:8081/staff/", { method: "POST" })).status, 405);
  } finally {
    child.kill();
    await new Promise((done) => child.once("exit", done));
  }
});
