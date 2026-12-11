// AI-12: dashboard "VENTIX · AI quality" chỉ được dùng metric mà ai-service thật sự khai báo, và
// mọi biểu thức PromQL phải hợp lệ (promtool, nếu có Docker). Chạy: node --test infra/grafana/ai-dashboard.test.cjs
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const test = require("node:test");

const root = resolve(__dirname, "../..");
const dashboard = JSON.parse(readFileSync(join(__dirname, "dashboards/ai.json"), "utf8"));
const exprs = dashboard.panels.flatMap((panel) => panel.targets.map((t) => t.expr));

test("dashboard is provisioned with a stable uid and Prometheus panels", () => {
  assert.equal(dashboard.uid, "ventix-ai");
  const ids = dashboard.panels.map((panel) => panel.id);
  assert.equal(new Set(ids).size, ids.length, "panel ids are unique");
  for (const panel of dashboard.panels) {
    assert.deepEqual(panel.datasource, { type: "prometheus", uid: "prometheus" }, panel.title);
    assert.ok(panel.targets.length > 0, `${panel.title} has a query`);
  }
  const titles = dashboard.panels.map((panel) => panel.title).join("\n");
  for (const required of ["Độ trễ", "Token", "từ chối", "👍", "CTR"]) {
    assert.ok(titles.includes(required), `a panel covers ${required}`);
  }
});

test("every ai_* metric in the dashboard is declared by services/ai", () => {
  const source = readFileSync(join(root, "services/ai/src/metrics/metrics.ts"), "utf8");
  const declared = new Set([...source.matchAll(/name: "(ai_[a-z_]+)"/g)].map((m) => m[1]));
  const used = new Set(
    exprs.flatMap((expr) =>
      [...expr.matchAll(/\b(ai_[a-z_]+)/g)].map((m) => m[1].replace(/_(bucket|sum|count)$/, "")),
    ),
  );
  assert.ok(used.size > 0);
  for (const metric of used) assert.ok(declared.has(metric), `${metric} is declared in metrics.ts`);
});

test("PromQL parses (promtool check rules)", (t) => {
  const obsEnv = readFileSync(join(root, "infra/obs/obs.env.example"), "utf8");
  const image = /^PROMETHEUS_IMAGE=(\S+@sha256:[0-9a-f]{64})$/m.exec(obsEnv)?.[1];
  assert.ok(image, "pinned PROMETHEUS_IMAGE in infra/obs/obs.env.example");
  if (spawnSync("docker", ["image", "inspect", image], { encoding: "utf8" }).status !== 0) {
    t.skip(`Prometheus image not available locally (${image})`);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "ventix-ai12-dashboard-"));
  const rules = exprs
    .map(
      (expr, i) =>
        `      - record: ai12:panel${i}\n        expr: ${JSON.stringify(
          expr.replaceAll("$__rate_interval", "1m").replaceAll("$__range", "1h"),
        )}`,
    )
    .join("\n");
  writeFileSync(join(dir, "rules.yml"), `groups:\n  - name: ai12\n    rules:\n${rules}\n`);
  const run = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "-v",
      `${dir}:/w:ro`,
      "--entrypoint",
      "promtool",
      image,
      "check",
      "rules",
      "/w/rules.yml",
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
