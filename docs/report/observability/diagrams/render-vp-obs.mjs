/**
 * Dựng toàn bộ 5 sơ đồ UML của phần Observability theo phong cách Visual Paradigm Classic Blue (300 DPI @2x).
 * Đồng bộ hoàn toàn về bảng màu, kiểu chữ, đổ bóng và ký hiệu UML với docs/report/ai/diagrams/render-vp.mjs.
 * Dùng: node docs/report/observability/diagrams/render-vp-obs.mjs
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const IMG_DIR = resolve(HERE, "../images");
const TMP_DIR = resolve(HERE, "../../../../.tmp-report-vp-obs");

function findBrowser() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error("Không tìm thấy Chrome hoặc Edge để kết xuất SVG sang PNG.");
}

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const FONT = "'Segoe UI', Arial, sans-serif";
const MONO = "'Consolas', 'Segoe UI', monospace";

function svgWrap(w, h, body) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}">
  <defs>
    <linearGradient id="vpBlue" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#F5FAFF"/>
      <stop offset="100%" stop-color="#CBE1F8"/>
    </linearGradient>
    <linearGradient id="vpBlueStrong" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#DCEBFA"/>
      <stop offset="100%" stop-color="#B0D1F2"/>
    </linearGradient>
    <linearGradient id="vpGold" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#FFFDF0"/>
      <stop offset="100%" stop-color="#FBE7A8"/>
    </linearGradient>
    <linearGradient id="vpNeutral" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="100%" stop-color="#EDF2F7"/>
    </linearGradient>
    <linearGradient id="vpDb" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#F3F8FE"/>
      <stop offset="50%" stop-color="#FFFFFF"/>
      <stop offset="100%" stop-color="#C8DFF7"/>
    </linearGradient>
    <filter id="vpShadow" x="-8%" y="-8%" width="120%" height="122%">
      <feDropShadow dx="1.5" dy="2" stdDeviation="1.8" flood-color="#1E3A5F" flood-opacity="0.16"/>
    </filter>
    <marker id="arrowOpen" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="#2C5E91" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    </marker>
    <marker id="arrowOpenGold" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="#8F6B20" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    </marker>
    <marker id="arrowSolid" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 1 L 9 5 L 1 9 Z" fill="#2C5E91" stroke="#2C5E91" stroke-width="0.8"/>
    </marker>
    <marker id="arrowSolidGold" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 1 L 9 5 L 1 9 Z" fill="#8F6B20" stroke="#8F6B20" stroke-width="0.8"/>
    </marker>
    <marker id="diamondSolid" viewBox="0 0 14 10" refX="1" refY="5" markerWidth="11" markerHeight="8" orient="auto">
      <path d="M 1 5 L 7 1 L 13 5 L 7 9 Z" fill="#2C5E91" stroke="#2C5E91" stroke-width="1"/>
    </marker>
  </defs>
  <rect width="${w}" height="${h}" fill="#FFFFFF"/>
  ${body}
</svg>`;
}

function linesText(cx, cy, lines, opts = {}) {
  const {
    size = 11.5,
    weight = "normal",
    color = "#1A202C",
    lineHeight = 15.5,
    anchor = "middle",
    family = FONT,
    style = "normal",
  } = opts;
  const totalH = (lines.length - 1) * lineHeight;
  const startY = cy - totalH / 2 + size * 0.35;
  return lines
    .map(
      (line, i) =>
        `<text x="${cx}" y="${(startY + i * lineHeight).toFixed(1)}" text-anchor="${anchor}" font-family="${family}" font-size="${size}" font-weight="${weight}" font-style="${style}" fill="${color}">${esc(line)}</text>`,
    )
    .join("\n");
}

function labelPill(cx, cy, text, opts = {}) {
  const { size = 10.5, color = "#1E3A5F", weight = "normal", style = "normal", padX = 5 } = opts;
  const approxW = text.length * size * 0.56 + padX * 2;
  const h = size + 5;
  return `<rect x="${(cx - approxW / 2).toFixed(1)}" y="${(cy - h / 2).toFixed(1)}" width="${approxW.toFixed(1)}" height="${h}" rx="2" fill="#FFFFFF" fill-opacity="0.95"/>
<text x="${cx}" y="${(cy + size * 0.35).toFixed(1)}" text-anchor="middle" font-size="${size}" font-weight="${weight}" font-style="${style}" fill="${color}">${esc(text)}</text>`;
}

function vpActivity(
  x,
  y,
  w,
  h,
  lines,
  fill = "url(#vpBlue)",
  stroke = "#2C5E91",
  color = "#1A202C",
) {
  return `<g>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="11" fill="${fill}" stroke="${stroke}" stroke-width="1.35" filter="url(#vpShadow)"/>
  ${linesText(x + w / 2, y + h / 2, lines, { size: 11, lineHeight: 15, color })}
</g>`;
}

function vpComponent(
  x,
  y,
  w,
  h,
  lines,
  fill = "url(#vpBlue)",
  stroke = "#2C5E91",
  color = "#1A202C",
) {
  const ix = x + w - 19;
  const iy = y + 7;
  return `<g>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="1.3" filter="url(#vpShadow)"/>
  <g stroke="${stroke}" stroke-width="1" fill="#FFFFFF">
    <rect x="${ix}" y="${iy}" width="11" height="13"/>
    <rect x="${ix - 4}" y="${iy + 2.2}" width="6.5" height="3"/>
    <rect x="${ix - 4}" y="${iy + 7.8}" width="6.5" height="3"/>
  </g>
  ${linesText(x + w / 2 - 5, y + h / 2 + 1, lines, { size: 10.8, lineHeight: 14.5, color })}
</g>`;
}

function vpPackage(x, y, w, h, title, bg = "#FAFCFF", tabW = 240) {
  const tabH = 22;
  return `<g>
  <path d="M ${x},${y + tabH} L ${x},${y} L ${x + tabW},${y} L ${x + tabW + 10},${y + tabH} Z" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.2"/>
  <rect x="${x}" y="${y + tabH}" width="${w}" height="${h - tabH}" fill="${bg}" stroke="#2C5E91" stroke-width="1.2"/>
  <text x="${x + 10}" y="${y + 15}" font-size="11.5" font-weight="700" fill="#1E3A5F">${esc(title)}</text>
</g>`;
}

function vpDbCylinder(x, y, w, h, lines, fill = "url(#vpDb)", stroke = "#2C5E91") {
  const rx = w / 2;
  const ry = 9;
  const cx = x + rx;
  return `<g filter="url(#vpShadow)">
  <path d="M ${x},${y + ry} L ${x},${y + h - ry} A ${rx},${ry} 0 0 0 ${x + w},${y + h - ry} L ${x + w},${y + ry} Z" fill="${fill}" stroke="${stroke}" stroke-width="1.3"/>
  <ellipse cx="${cx}" cy="${y + ry}" rx="${rx}" ry="${ry}" fill="#E4F0FC" stroke="${stroke}" stroke-width="1.3"/>
  ${linesText(cx, y + h / 2 + 5, lines, { size: 10.5, lineHeight: 14 })}
</g>`;
}

/** Hộp lớp UML 3 ngăn chuẩn Visual Paradigm (stereotype + tên lớp | thuộc tính | phương thức) */
function vpClassBox(
  x,
  y,
  w,
  { stereotype, name, attrs = [], methods = [], headerFill = "url(#vpBlueStrong)" },
) {
  const headerH = stereotype ? 40 : 28;
  const rowH = 16;
  const padY = 7;
  const attrH = attrs.length > 0 ? attrs.length * rowH + padY * 2 : 14;
  const methH = methods.length > 0 ? methods.length * rowH + padY * 2 : 14;
  const totalH = headerH + attrH + methH;

  const out = [];
  out.push(`<g filter="url(#vpShadow)">`);
  out.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${totalH}" rx="2" fill="#FFFFFF" stroke="#2C5E91" stroke-width="1.3"/>`,
  );
  out.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${headerH}" rx="2" fill="${headerFill}" stroke="#2C5E91" stroke-width="1.3"/>`,
  );
  if (stereotype) {
    out.push(
      `<text x="${x + w / 2}" y="${y + 15}" text-anchor="middle" font-size="10" font-style="italic" fill="#1E3A5F">«${esc(stereotype)}»</text>`,
    );
    out.push(
      `<text x="${x + w / 2}" y="${y + 32}" text-anchor="middle" font-size="12" font-weight="700" fill="#1A202C">${esc(name)}</text>`,
    );
  } else {
    out.push(
      `<text x="${x + w / 2}" y="${y + 19}" text-anchor="middle" font-size="12" font-weight="700" fill="#1A202C">${esc(name)}</text>`,
    );
  }

  // Divider 1 (dưới header) & Divider 2 (giữa attrs và methods)
  const div2Y = y + headerH + attrH;
  out.push(
    `<line x1="${x}" y1="${div2Y}" x2="${x + w}" y2="${div2Y}" stroke="#2C5E91" stroke-width="1.1"/>`,
  );

  attrs.forEach((a, i) => {
    out.push(
      `<text x="${x + 9}" y="${y + headerH + padY + 11 + i * rowH}" font-family="${MONO}" font-size="10.2" fill="#1A202C">${esc(a)}</text>`,
    );
  });
  methods.forEach((m, i) => {
    out.push(
      `<text x="${x + 9}" y="${div2Y + padY + 11 + i * rowH}" font-family="${MONO}" font-size="10.2" fill="#1A202C">${esc(m)}</text>`,
    );
  });
  out.push(`</g>`);
  return { x, y, w, h: totalH, svg: out.join("\n") };
}

function vpFrame(x, y, w, h, op, guard, bg = "rgba(244,249,255,0.45)", guardX = null) {
  const tabW = Math.max(46, op.length * 9 + 20);
  const tabH = 20;
  const gx = guardX ?? x + tabW + 8;
  return `<g>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg}" stroke="#2C5E91" stroke-width="1.2"/>
  <polygon points="${x},${y} ${x + tabW},${y} ${x + tabW},${y + tabH - 6} ${x + tabW - 7},${y + tabH} ${x},${y + tabH}" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.2"/>
  <text x="${x + 8}" y="${y + 14}" font-size="11" font-weight="700" fill="#1E3A5F">${esc(op)}</text>
  ${guard ? `<text x="${gx}" y="${y + 14}" font-size="10.8" font-weight="700" fill="#1A202C" paint-order="stroke" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round">[${esc(guard)}]</text>` : ""}
</g>`;
}

function vpActor(cx, cy, lines) {
  return `<g>
  <circle cx="${cx}" cy="${cy - 22}" r="10" fill="url(#vpBlue)" stroke="#2C5E91" stroke-width="1.5" filter="url(#vpShadow)"/>
  <line x1="${cx}" y1="${cy - 12}" x2="${cx}" y2="${cy + 12}" stroke="#2C5E91" stroke-width="1.6"/>
  <line x1="${cx - 15}" y1="${cy - 4}" x2="${cx + 15}" y2="${cy - 4}" stroke="#2C5E91" stroke-width="1.6" stroke-linecap="round"/>
  <line x1="${cx}" y1="${cy + 12}" x2="${cx - 12}" y2="${cy + 28}" stroke="#2C5E91" stroke-width="1.6" stroke-linecap="round"/>
  <line x1="${cx}" y1="${cy + 12}" x2="${cx + 12}" y2="${cy + 28}" stroke="#2C5E91" stroke-width="1.6" stroke-linecap="round"/>
  ${linesText(cx, cy + 42 + (lines.length - 1) * 6, lines, { size: 11, weight: "600", lineHeight: 14 })}
</g>`;
}

function seqLifelineBox(cx, y, w, h, lines) {
  return `<g>
  <rect x="${cx - w / 2}" y="${y}" width="${w}" height="${h}" rx="2" fill="url(#vpBlue)" stroke="#2C5E91" stroke-width="1.3" filter="url(#vpShadow)"/>
  ${linesText(cx, y + h / 2, lines, { size: 10.5, weight: "600", lineHeight: 13.5 })}
</g>`;
}

function seqDbHeader(cx, y, lines) {
  return `<g>
  ${vpDbCylinder(cx - 34, y, 68, 42, [])}
  ${linesText(cx, y + 56, lines, { size: 10.2, weight: "600", lineHeight: 13 })}
</g>`;
}

function seqAct(cx, y1, y2) {
  return `<rect x="${cx - 5}" y="${y1}" width="10" height="${y2 - y1}" fill="#EBF4FD" stroke="#2C5E91" stroke-width="1.15"/>`;
}

function seqMsg(x1, x2, y, text, opts = {}) {
  const { dashed = false, labelX, offsetY = -7, color = "#2C5E91" } = opts;
  const dir = x2 >= x1 ? 1 : -1;
  const sx = x1 + dir * 5;
  const ex = x2 - dir * 6;
  const lx = labelX ?? (x1 + x2) / 2;
  const marker =
    color === "#8F6B20"
      ? dashed
        ? "url(#arrowOpenGold)"
        : "url(#arrowSolidGold)"
      : dashed
        ? "url(#arrowOpen)"
        : "url(#arrowSolid)";
  const dash = dashed ? ' stroke-dasharray="6,4"' : "";
  const lines = Array.isArray(text) ? text : [text];
  const textY = y + offsetY - (lines.length - 1) * 13;
  return `<line x1="${sx}" y1="${y}" x2="${ex}" y2="${y}" stroke="${color}" stroke-width="1.3"${dash} marker-end="${marker}"/>
${lines
  .map(
    (l, i) =>
      `<text x="${lx}" y="${textY + i * 13}" text-anchor="middle" font-size="10.2" fill="#1A202C" paint-order="stroke" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round">${esc(l)}</text>`,
  )
  .join("\n")}`;
}

function seqSelf(cx, y, text, h = 24) {
  const lines = Array.isArray(text) ? text : [text];
  return `<path d="M ${cx + 5},${y} L ${cx + 34},${y} L ${cx + 34},${y + h} L ${cx + 6},${y + h}" fill="none" stroke="#2C5E91" stroke-width="1.3" marker-end="url(#arrowSolid)"/>
${lines
  .map(
    (l, i) =>
      `<text x="${cx + 40}" y="${y + 11 + i * 13}" text-anchor="start" font-size="10.2" fill="#1A202C" paint-order="stroke" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round">${esc(l)}</text>`,
  )
  .join("\n")}`;
}

function seqDivider(W, y, title) {
  return `<line x1="20" y1="${y - 2}" x2="${W - 20}" y2="${y - 2}" stroke="#2C5E91" stroke-width="1"/>
<line x1="20" y1="${y + 2}" x2="${W - 20}" y2="${y + 2}" stroke="#2C5E91" stroke-width="1"/>
<rect x="${W / 2 - 270}" y="${y - 12}" width="540" height="24" rx="2" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.2"/>
<text x="${W / 2}" y="${y + 4}" text-anchor="middle" font-size="11.2" font-weight="700" fill="#1E3A5F">${esc(title)}</text>`;
}

/* ============================================================================
 * 1. Hình 1.x1 — Ba trụ cột Observability & cơ chế tương quan tín hiệu
 * ============================================================================ */
function buildFig1ObsPillars() {
  const W = 1220;
  const H = 680;
  const p = [];

  // Top source bar: Vi dịch vụ VENTIX
  p.push(
    `<rect x="60" y="22" width="1100" height="66" rx="3" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.4" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(
      610,
      55,
      [
        "Các vi dịch vụ nền tảng VENTIX (identity, event, booking, payment, ticket, ai) & Hạ tầng dữ liệu (PostgreSQL, Kafka, Redis)",
        "Tích hợp lớp đo lường dùng chung @ticketing/common + @ticketing/outbox-inbox + OpenTelemetry SDK",
      ],
      { size: 11.8, weight: "600", color: "#1E3A5F", lineHeight: 19 },
    ),
  );

  // 3 Vertical pillar packages
  const cols = [
    {
      x: 60,
      cx: 228,
      title: "Trụ cột 1: Chỉ số (Metrics)",
      q: "“Cái gì đang chậm hoặc lỗi?”",
      c1: [
        "prom-client Histogram (RED)",
        "http_server_request_duration_seconds",
        "+ OutboxRelayMetrics + Exporters",
      ],
      c2: ["Prometheus (v3.13.5 TSDB)", "Kéo /metrics mỗi 15 giây", "sample_limit & label_limit"],
    },
    {
      x: 442,
      cx: 610,
      title: "Trụ cột 2: Nhật ký (Logs)",
      q: "“Vì sao sự kiện này thất bại?”",
      c1: [
        "Pino JSON Logger + Redact",
        "Che token/cookie/password",
        "RotatingLogDestination (non-blocking)",
      ],
      c2: [
        "Grafana Alloy → Loki (v3.5.5)",
        "Nhãn luồng: service, level",
        "Structured metadata: trace_id, request_id",
      ],
    },
    {
      x: 824,
      cx: 992,
      title: "Trụ cột 3: Vết phân tán (Traces)",
      q: "“Độ trễ nằm ở chặng nào?”",
      c1: [
        "OpenTelemetry SDK (OTLP/HTTP)",
        "Chuẩn W3C traceparent / tracestate",
        "Xuyên HTTP → Outbox → Kafka → Inbox",
      ],
      c2: [
        "Grafana Alloy → Jaeger (v2.8.0)",
        "Gộp lô 512 spans · Badger TTL 7d",
        "Cây span SERVER → PRODUCER → CONSUMER",
      ],
    },
  ];

  for (const col of cols) {
    p.push(vpPackage(col.x, 128, 336, 332, col.title, "#FAFCFF", 215));
    p.push(
      linesText(col.cx, 174, [col.q], {
        size: 11,
        style: "italic",
        weight: "600",
        color: "#2C5E91",
      }),
    );
    p.push(vpComponent(col.x + 18, 196, 300, 82, col.c1));
    p.push(
      `<line x1="${col.cx}" y1="278" x2="${col.cx}" y2="320" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowSolid)"/>`,
    );
    p.push(vpComponent(col.x + 18, 322, 300, 86, col.c2, "url(#vpNeutral)"));

    // Top bar -> Pillar
    p.push(
      `<line x1="${col.cx}" y1="88" x2="${col.cx}" y2="126" stroke="#2C5E91" stroke-width="1.45" marker-end="url(#arrowSolid)"/>`,
    );
    // Pillar -> Correlation ribbon
    p.push(
      `<line x1="${col.cx}" y1="460" x2="${col.cx}" y2="496" stroke="#8F6B20" stroke-width="1.4" stroke-dasharray="5,3" marker-end="url(#arrowOpenGold)"/>`,
    );
  }

  // Label pills on arrows from source bar
  p.push(labelPill(228, 108, "Pull /metrics", { size: 10 }));
  p.push(labelPill(610, 108, "JSON log + stdout", { size: 10 }));
  p.push(labelPill(992, 108, "OTLP/HTTP :4318", { size: 10 }));

  // Correlation Bus (gold ribbon)
  p.push(
    `<rect x="60" y="498" width="1100" height="58" rx="3" fill="url(#vpGold)" stroke="#8F6B20" stroke-width="1.45" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(
      610,
      527,
      [
        "Lớp Tương quan Tín hiệu (Signal Correlation):   service  ·  request_id (X-Request-Id)  ·  trace_id (128-bit W3C)  ·  span_id (64-bit)",
        "Cho phép truy ngược từ bất thường RED/System → lọc đúng dòng JSON log trên Loki → mở ngay cây vết 3 chặng trên Jaeger",
      ],
      { size: 11.2, weight: "600", color: "#533F0A", lineHeight: 17 },
    ),
  );

  // Correlation -> Grafana Unified bar
  p.push(
    `<line x1="610" y1="556" x2="610" y2="588" stroke="#2C5E91" stroke-width="1.5" marker-end="url(#arrowSolid)"/>`,
  );

  p.push(
    `<rect x="140" y="590" width="940" height="66" rx="3" fill="url(#vpBlue)" stroke="#2C5E91" stroke-width="1.4" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(
      610,
      623,
      [
        "Grafana (v13.3.2) — Nền tảng Trực quan hóa & Điều tra sự cố Hợp nhất",
        "5 bảng điều khiển: VENTIX — HTTP RED  |  System  |  Business  |  Logs & Traces  |  AI quality",
      ],
      { size: 11.5, weight: "700", color: "#1E3A5F", lineHeight: 18 },
    ),
  );

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 2. Hình 2.x1 — UML Class Diagram: @ticketing/common & @ticketing/outbox-inbox
 * ============================================================================ */
function buildFig2ObsClass() {
  const W = 1400;
  const H = 870;
  const p = [];

  // Two package frames
  p.push(
    vpPackage(
      26,
      20,
      650,
      828,
      "«package» @ticketing/common (HTTP Metrics & Structured Logging)",
      "#FAFCFF",
      410,
    ),
  );
  p.push(
    vpPackage(
      702,
      20,
      672,
      828,
      "«package» @ticketing/outbox-inbox (Async Trace Propagation & Metrics)",
      "#FAFCFF",
      430,
    ),
  );

  // --- Left package classes ---
  const cReqId = vpClassBox(46, 66, 282, {
    stereotype: "NestMiddleware",
    name: "RequestIdMiddleware",
    attrs: ["- SAFE_ID: RegExp", "- TRACEPARENT: RegExp"],
    methods: ["+ use(req, res, next): void"],
  });

  const cReqCtx = vpClassBox(384, 66, 272, {
    stereotype: "utility",
    name: "RequestContext",
    attrs: ["- storage: AsyncLocalStorage", "+ requestId: string", "+ traceId?: string"],
    methods: ["+ run<T>(ctx, fn): T", "+ get(): RequestContext?"],
  });

  const cHttpMetrics = vpClassBox(46, 286, 610, {
    stereotype: "service",
    name: "HttpMetrics",
    attrs: [
      "+ duration: Histogram<service|method|route|status_class>",
      "- observed: WeakSet<Response>",
      "- buckets: [0.005, 0.01, ..., 5, 10] (11 mốc)",
    ],
    methods: [
      "+ constructor(registry: Registry, service: string)",
      "+ observe(req: Request, res: Response, next): void",
    ],
  });

  const cLogger = vpClassBox(46, 520, 282, {
    stereotype: "factory",
    name: "LoggerFactory",
    attrs: ["- redact: 5 paths -> [REDACTED]", "- timestamp: isoTime"],
    methods: ["+ createLogger(svc, opts): Logger", "- mixin(): {request_id, trace_id, span_id}"],
  });

  const cRotSink = vpClassBox(384, 520, 272, {
    stereotype: "stream.Writable",
    name: "RotatingLogDestination",
    attrs: [
      "- queue: Buffer[] (maxQueue=10000)",
      "- bytes: number",
      "- maxBytes: number, maxFiles: number",
    ],
    methods: [
      "+ _write(chunk, enc, cb): void",
      "+ flush(): Promise<void>",
      "- drain(): Promise<void>",
      "- rotate(): Promise<void>",
    ],
  });

  // --- Right package classes ---
  const cStoredCtx = vpClassBox(722, 66, 280, {
    stereotype: "interface",
    name: "StoredTraceContext",
    headerFill: "url(#vpGold)",
    attrs: ["+ traceparent: string", "+ tracestate?: string"],
    methods: [],
  });

  const cProp = vpClassBox(1060, 66, 294, {
    stereotype: "utility",
    name: "TraceContextPropagator",
    attrs: ["- TRACEPARENT: /^00-[0-9a-f]{32}...$/"],
    methods: [
      "+ captureTraceContext(active?): Stored?",
      "+ parseStoredTraceContext(val): Stored?",
      "+ extractTraceContext(stored): Context",
    ],
  });

  const cOutboxSvc = vpClassBox(722, 276, 294, {
    stereotype: "service",
    name: "OutboxService",
    attrs: [],
    methods: ["+ add(exec, message, key): Promise"],
  });

  const cOutboxRelay = vpClassBox(722, 434, 294, {
    stereotype: "worker",
    name: "OutboxRelay",
    attrs: [
      "+ metrics: OutboxRelayMetrics",
      "- pollIntervalMs: number = 200",
      "- batchSize: number = 100",
    ],
    methods: ["+ start(): Promise<void>", "+ stop(): Promise<void>", "+ tick(): Promise<number>"],
  });

  const cRelayMet = vpClassBox(1080, 434, 274, {
    stereotype: "interface",
    name: "OutboxRelayMetrics",
    headerFill: "url(#vpGold)",
    attrs: [
      "+ registry: Registry",
      "+ published: Counter",
      "+ errors: Counter",
      "+ lag: Histogram (0.01..60s)",
    ],
    methods: ["+ createRelayMetrics(reg?): Metrics"],
  });

  const cInbox = vpClassBox(722, 664, 632, {
    stereotype: "consumer",
    name: "InboxProcessor",
    attrs: [
      "- maxAttempts: number = 5",
      "- baseBackoffMs: number = 200, maxBackoffMs: number = 10000",
    ],
    methods: [
      "+ process(record: InboxRecord): Promise<InboxOutcome>",
      "- processInternal(record): Promise<InboxOutcome>",
    ],
  });

  // --- Relationships (draw before boxes or clean orthogonal paths between boxes) ---
  // RequestIdMiddleware ..> RequestContext
  p.push(
    `<line x1="${cReqId.x + cReqId.w}" y1="126" x2="${cReqCtx.x - 2}" y2="126" stroke="#2C5E91" stroke-width="1.3" stroke-dasharray="5,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(356, 112, "«use»", { size: 9.8, style: "italic" }));

  // LoggerFactory ..> RequestContext (routed along right side of cReqId / vertical channel)
  p.push(
    `<path d="M 187,520 L 187,488 L 664,488 L 664,185 L ${cReqCtx.x + cReqCtx.w + 1},185" fill="none" stroke="#2C5E91" stroke-width="1.25" stroke-dasharray="5,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(
    labelPill(530, 478, "«use» mixin() đọc request_id / trace_id", { size: 9.8, style: "italic" }),
  );

  // LoggerFactory ..> RotatingLogDestination
  p.push(
    `<line x1="${cLogger.x + cLogger.w}" y1="598" x2="${cRotSink.x - 2}" y2="598" stroke="#2C5E91" stroke-width="1.3" stroke-dasharray="5,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(356, 582, "«create»", { size: 9.8, style: "italic" }));

  // TraceContextPropagator ..> StoredTraceContext
  p.push(
    `<line x1="${cProp.x}" y1="118" x2="${cStoredCtx.x + cStoredCtx.w + 2}" y2="118" stroke="#2C5E91" stroke-width="1.3" stroke-dasharray="5,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(1031, 104, "«use»", { size: 9.8, style: "italic" }));

  // OutboxService ..> TraceContextPropagator
  p.push(
    `<path d="M 869,276 L 869,238 L 1160,238 L 1160,${cProp.y + cProp.h + 2}" fill="none" stroke="#2C5E91" stroke-width="1.3" stroke-dasharray="5,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(1002, 228, "«use» captureTraceContext()", { size: 9.8, style: "italic" }));

  // OutboxRelay ..> TraceContextPropagator
  p.push(
    `<path d="M 1016,466 L 1044,466 L 1044,386 L 1220,386 L 1220,${cProp.y + cProp.h + 2}" fill="none" stroke="#2C5E91" stroke-width="1.3" stroke-dasharray="5,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(1138, 375, "«use» extract / inject", { size: 9.8, style: "italic" }));

  // OutboxRelay *--> OutboxRelayMetrics (composition)
  p.push(
    `<line x1="${cOutboxRelay.x + cOutboxRelay.w}" y1="534" x2="${cRelayMet.x - 2}" y2="534" stroke="#2C5E91" stroke-width="1.35" marker-start="url(#diamondSolid)" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(`<text x="1062" y="523" font-size="10.5" fill="#1E3A5F">1</text>`);

  // InboxProcessor ..> TraceContextPropagator (clean right corridor x=1364)
  p.push(
    `<path d="M 1354,728 L 1365,728 L 1365,146 L ${cProp.x + cProp.w + 2},146" fill="none" stroke="#2C5E91" stroke-width="1.25" stroke-dasharray="5,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(
    labelPill(1235, 646, "«use» extractTraceContext() riêng từng record", {
      size: 9.8,
      style: "italic",
    }),
  );

  // Draw all class boxes
  for (const box of [
    cReqId,
    cReqCtx,
    cHttpMetrics,
    cLogger,
    cRotSink,
    cStoredCtx,
    cProp,
    cOutboxSvc,
    cOutboxRelay,
    cRelayMet,
    cInbox,
  ]) {
    p.push(box.svg);
  }

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 3. Hình 2.x2 — UML Sequence Diagram: W3C Trace Context qua HTTP -> Outbox -> Kafka -> Inbox
 * ============================================================================ */
function buildFig2ObsSeqTrace() {
  const W = 1480;
  const H = 955;
  const X = {
    client: 66,
    kong: 210,
    svcA: 410,
    db: 615,
    relay: 810,
    kafka: 990,
    svcB: 1175,
    obs: 1385,
  };
  const botY = 890;
  const p = [];

  const starts = {
    client: 94,
    kong: 64,
    svcA: 64,
    db: 86,
    relay: 64,
    kafka: 64,
    svcB: 64,
    obs: 64,
  };
  for (const [k, x] of Object.entries(X)) {
    p.push(
      `<line x1="${x}" y1="${starts[k]}" x2="${x}" y2="${botY}" stroke="#2C5E91" stroke-width="1.15" stroke-dasharray="5,4"/>`,
    );
  }

  // Headers
  p.push(vpActor(X.client, 44, ["Người dùng"]));
  p.push(seqLifelineBox(X.kong, 20, 114, 44, ["Kong Gateway", "(block-metrics)"]));
  p.push(seqLifelineBox(X.svcA, 20, 146, 44, ["Dịch vụ phát (A)", "HTTP + OTel + Pino"]));
  p.push(seqDbHeader(X.db, 14, ["PostgreSQL", "(outbox_events)"]));
  p.push(seqLifelineBox(X.relay, 20, 126, 44, ["OutboxRelay", "(Worker 200ms)"]));
  p.push(seqLifelineBox(X.kafka, 20, 112, 44, ["Apache Kafka", "(Headers W3C)"]));
  p.push(seqLifelineBox(X.svcB, 20, 142, 44, ["Dịch vụ nhận (B)", "InboxProcessor"]));
  p.push(seqLifelineBox(X.obs, 20, 144, 44, ["Alloy / Loki /", "Jaeger / Prom"]));

  // Divider 1
  p.push(
    seqDivider(
      W,
      112,
      "Chặng 1: Giao dịch HTTP đồng bộ và lưu bền vững trace_context vào Transactional Outbox",
    ),
  );

  // Activations Stage 1
  p.push(seqAct(X.kong, 144, 404));
  p.push(seqAct(X.svcA, 166, 394));
  p.push(seqAct(X.db, 266, 326));

  // Messages Stage 1
  p.push(seqMsg(X.client, X.kong, 148, "1. POST /v1/orders"));
  p.push(seqMsg(X.kong, X.svcA, 170, "2. Chuyển tiếp (chặn /metrics)"));
  p.push(
    seqSelf(
      X.svcA,
      190,
      [
        "3. RequestIdMiddleware (X-Request-Id) & HttpMetrics (hrtime)",
        "OTel mở SERVER span S1 (trace_id = T, span_id = S1)",
      ],
      32,
    ),
  );
  p.push(
    seqMsg(X.svcA, X.db, 272, [
      "4. BEGIN TX: ghi nghiệp vụ + OutboxService.add()",
      "INSERT outbox_events (..., trace_context = {traceparent: 00-T-S1-01})",
    ]),
  );
  p.push(seqMsg(X.db, X.svcA, 322, "5. COMMIT OK", { dashed: true }));
  p.push(seqMsg(X.svcA, X.kong, 356, "6. HTTP 201 + X-Request-Id", { dashed: true }));
  p.push(seqMsg(X.kong, X.client, 398, "7. Trả kết quả cho khách", { dashed: true }));
  p.push(
    seqMsg(
      X.svcA,
      X.obs,
      378,
      "8. res.once('finish') → HttpMetrics; JSON log (T, S1) → Alloy/Loki; OTLP span S1 → Alloy/Jaeger",
      { dashed: true, color: "#8F6B20", labelX: 905 },
    ),
  );

  // Divider 2
  p.push(
    seqDivider(
      W,
      448,
      "Chặng 2: Lan truyền bất đồng bộ qua OutboxRelay → Kafka Headers → InboxProcessor",
    ),
  );

  // Activations Stage 2
  p.push(seqAct(X.relay, 478, 678));
  p.push(seqAct(X.db, 490, 528));
  p.push(seqAct(X.db, 624, 658));
  p.push(seqAct(X.kafka, 592, 704));
  p.push(seqAct(X.svcB, 700, 846));

  // Messages Stage 2
  p.push(
    seqMsg(X.relay, X.db, 494, [
      "9. SELECT ... FOR UPDATE SKIP LOCKED",
      "(đọc payload + trace_context)",
    ]),
  );
  p.push(seqMsg(X.db, X.relay, 526, "10. Trả lô ≤ 100 bản ghi", { dashed: true }));
  p.push(
    seqSelf(
      X.relay,
      538,
      [
        "11. extractTraceContext(S1) → mở PRODUCER span S2",
        "inject traceparent = 00-T-S2-01 vào Kafka headers",
      ],
      28,
    ),
  );
  p.push(seqMsg(X.relay, X.kafka, 596, "12. sendBatch(acks=-1, headers W3C)"));
  p.push(seqMsg(X.relay, X.db, 632, "13. UPDATE published_at = now()"));
  p.push(
    seqMsg(
      X.relay,
      X.obs,
      668,
      "14. OTLP span S2 + JSON log (T, S2) + outbox_relay_published_total / lag",
      { dashed: true, color: "#8F6B20", labelX: 1110 },
    ),
  );

  p.push(seqMsg(X.kafka, X.svcB, 704, "15. Poll record (headers: 00-T-S2-01)"));
  p.push(
    seqSelf(
      X.svcB,
      718,
      [
        "16. InboxProcessor: extract riêng từng record",
        "mở CONSUMER span S3 (cha S2, trace_id = T)",
      ],
      28,
    ),
  );

  // Transaction frame for idempotent inbox check (wide enough for full guard text)
  p.push(
    vpFrame(
      1018,
      760,
      344,
      54,
      "tx",
      "INSERT processed_events ON CONFLICT DO NOTHING",
      "rgba(244,249,255,0.55)",
      1068,
    ),
  );
  p.push(
    linesText(1190, 798, ["Chạy handler nghiệp vụ lũy đẳng trong span S3"], {
      size: 10.2,
      color: "#1E3A5F",
    }),
  );

  p.push(
    seqMsg(X.svcB, X.obs, 842, "17. OTLP span S3 + JSON log (T, S3) → Cây vết S1 → S2 → S3", {
      dashed: true,
      color: "#8F6B20",
      labelX: 1250,
      offsetY: 16,
    }),
  );

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 4. Hình 2.x3 — Component Architecture Diagram: Kiến trúc Observability 4 tầng
 * ============================================================================ */
function buildFig2ObsArch() {
  const W = 1390;
  const H = 975;
  const p = [];

  // Tier 1: Biên mạng & Vi dịch vụ ứng dụng
  p.push(
    vpPackage(
      34,
      18,
      1312,
      198,
      "Tầng 1: Biên mạng & Các vi dịch vụ nền tảng VENTIX (Instrumentation)",
      "#FAFCFF",
      435,
    ),
  );

  p.push(
    `<rect x="190" y="52" width="1000" height="40" rx="3" fill="url(#vpGold)" stroke="#8F6B20" stroke-width="1.35" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(
      690,
      72,
      [
        "Kong API Gateway — Quy tắc block-metrics: chặn toàn bộ GET / OPTIONS công khai tới /api/*/metrics (trả mã 404)",
      ],
      { size: 11.2, weight: "700", color: "#533F0A" },
    ),
  );

  const svcs = [
    ["identity (:3001)", "HttpMetrics · Pino · OTel"],
    ["event (:3002)", "HttpMetrics · Pino · OTel"],
    ["booking (:3003)", "RED · Outbox · SeatHold"],
    ["payment (:3004)", "RED · Outbox · Refunds"],
    ["ticket (:3005)", "RED · Inbox · Check-in"],
    ["services/ai (:3010)", "16 metric ai_* (RAG/LLM)"],
  ];
  svcs.forEach((lines, idx) => {
    const sx = 54 + idx * 214;
    p.push(vpComponent(sx, 110, 198, 86, lines));
  });

  // Tier 2: Hạ tầng dữ liệu, Thư mục log xoay vòng & Exporters
  p.push(
    vpPackage(
      34,
      276,
      1312,
      184,
      "Tầng 2: Hạ tầng dữ liệu, Bộ xuất chỉ số (Exporters) & Tệp nhật ký xoay vòng",
      "#FAFCFF",
      470,
    ),
  );

  p.push(
    vpDbCylinder(54, 314, 256, 128, [
      "4 cụm PostgreSQL 16 độc lập",
      "(shared, booking, payment, ticket)",
      "Vai trò: ticketing_monitor",
      "(pg_monitor, không đọc *_db)",
    ]),
  );
  p.push(
    vpComponent(348, 330, 240, 96, [
      "4 × postgres_exporter (v0.17.1)",
      "1 exporter / cụm (single-target)",
      "Nhãn cố định cluster ∈ {4 cụm}",
    ]),
  );
  p.push(
    vpComponent(
      618,
      330,
      214,
      96,
      ["kafka-exporter (v1.9.0)", "(:9308) → Kafka brokers", "& độ trễ consumer group"],
      "url(#vpNeutral)",
    ),
  );
  p.push(
    vpComponent(
      856,
      330,
      206,
      96,
      ["redis_exporter (v1.72.1)", "(:9121) → Redis clients,", "bộ nhớ & lệnh giữ ghế"],
      "url(#vpNeutral)",
    ),
  );
  p.push(
    vpComponent(
      1086,
      330,
      240,
      96,
      [
        "Thư mục JSON log xoay vòng",
        "/var/log/ticketing/*.log",
        "(App ghi RW · Alloy đọc RO,",
        "không dùng docker.sock)",
      ],
      "url(#vpGold)",
      "#8F6B20",
      "#533F0A",
    ),
  );

  // PG clusters -> PG exporters
  p.push(
    `<line x1="310" y1="378" x2="346" y2="378" stroke="#2C5E91" stroke-width="1.35" marker-end="url(#arrowSolid)"/>`,
  );

  // Tier 3: Thu thập & Lưu trữ Telemetry (expanded bottom channel for Alloy -> Jaeger)
  p.push(
    vpPackage(
      34,
      534,
      1312,
      192,
      "Tầng 3: Thu thập, Xử lý và Lưu trữ Telemetry (3 Trụ cột độc lập)",
      "#FAFCFF",
      425,
    ),
  );

  p.push(
    vpComponent(58, 570, 314, 110, [
      "Prometheus (v3.13.5 LTS · :9090)",
      "Pull /metrics mỗi 15s (3 job: app, exporters, postgres)",
      "sample_limit 20k/5k · label_limit 20",
      "TSDB WAL compression · lưu giữ 7 ngày / 1 GiB",
    ]),
  );
  p.push(
    vpComponent(
      412,
      570,
      290,
      110,
      [
        "Grafana Alloy (v1.10.2)",
        "Collector thống nhất (không docker.sock):",
        "• Tail *.log → stage.json/labels → Loki",
        "• OTLP :4318 → batch 512/1s → Jaeger",
      ],
      "url(#vpGold)",
      "#8F6B20",
      "#533F0A",
    ),
  );
  p.push(
    vpComponent(742, 570, 272, 110, [
      "Grafana Loki (v3.5.5 · :3100)",
      "Lược đồ TSDB v13 · chỉ mục 24h",
      "allow_structured_metadata = true",
      "Lưu giữ nhật ký 7 ngày",
    ]),
  );
  p.push(
    vpComponent(1054, 570, 268, 110, [
      "Jaeger (v2.8.0 · :16686 / :4317)",
      "Đường ống OTLP thuần (OpenTelemetry)",
      "Hàng đợi 1024 · batch 256–512",
      "Lưu trữ Badger bền vững (TTL 168h)",
    ]),
  );

  // Alloy -> Loki & Jaeger (routed inside Tier 3's dedicated bottom lane y=704)
  p.push(
    `<line x1="702" y1="614" x2="740" y2="614" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(721, 598, "Push", { size: 9.5 }));
  p.push(
    `<path d="M 557,680 L 557,706 L 1126,706 L 1126,682" fill="none" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(715, 706, "OTLP/gRPC :4317 (lô 512 spans)", { size: 9.8 }));

  // Tier 4: Trực quan hóa Grafana
  p.push(
    vpPackage(
      34,
      782,
      1312,
      174,
      "Tầng 4: Trực quan hóa & Phân tích Hợp nhất — Grafana (v13.3.2 · :3030, Provisioning Read-only)",
      "#FAFCFF",
      575,
    ),
  );

  const dashes = [
    ["VENTIX — HTTP RED", "7 panel (up, present,", "rate, 5xx, p50/p95/p99)"],
    ["VENTIX — System", "6 panel (exporters, Redis,", "Kafka, 4 cụm PG pg_up)"],
    ["VENTIX — Business", "2 panel (seat_hold,", "refunds_total)"],
    ["VENTIX — Logs & Traces", "2 panel (LogQL JSON", "+ liên kết Jaeger)"],
    ["VENTIX · AI quality", "16 panel (RAG/LLM,", "token, CTR, PII)"],
  ];
  dashes.forEach((lines, idx) => {
    const dx = 54 + idx * 256;
    p.push(vpComponent(dx, 824, 240, 108, lines));
  });

  // --- Inter-tier connectors (strictly separated horizontal tracks — ZERO overlaps!) ---
  // Tier 1 -> Log dir (RotatingLogDestination) straight down at x=1206
  p.push(
    `<path d="M 1206,196 L 1206,328" fill="none" stroke="#8F6B20" stroke-width="1.35" marker-end="url(#arrowSolidGold)"/>`,
  );
  p.push(labelPill(1206, 258, "Ghi tệp xoay vòng", { size: 9.8, color: "#744210" }));

  // Tier 1 -> Alloy (OTLP/HTTP :4318) routed cleanly on y=234 -> right corridor x=1366 -> Track C y=516
  p.push(
    `<path d="M 1010,196 L 1010,234 L 1366,234 L 1366,516 L 510,516 L 510,568" fill="none" stroke="#2C5E91" stroke-width="1.35" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(835, 516, "OTLP/HTTP traces (:4318)", { size: 9.8 }));

  // Track A (y=476): Prometheus -> Tier 2 Exporters (pull)
  p.push(
    `<path d="M 215,570 L 215,476 L 468,476 L 468,428" fill="none" stroke="#2C5E91" stroke-width="1.3" stroke-dasharray="6,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(
    `<path d="M 468,476 L 725,476 L 725,428" fill="none" stroke="#2C5E91" stroke-width="1.3" stroke-dasharray="6,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(
    `<path d="M 725,476 L 959,476 L 959,428" fill="none" stroke="#2C5E91" stroke-width="1.3" stroke-dasharray="6,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(330, 476, "Pull exporters (PG/Kafka/Redis)", { size: 9.8 }));

  // Track B (y=496): Log dir -> Alloy (read-only tail)
  p.push(
    `<path d="M 1206,426 L 1206,496 L 615,496 L 615,568" fill="none" stroke="#8F6B20" stroke-width="1.35" stroke-dasharray="5,3" marker-end="url(#arrowOpenGold)"/>`,
  );
  p.push(labelPill(1078, 496, "Đọc RO (*.log)", { size: 9.8, color: "#744210" }));

  // Prometheus -> Tier 1 (/metrics pull) via far-left corridor x=16
  p.push(
    `<path d="M 58,625 L 16,625 L 16,153 L 52,153" fill="none" stroke="#2C5E91" stroke-width="1.35" stroke-dasharray="6,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(126, 246, "Scrape /metrics (15s)", { size: 9.8 }));

  // Tier 3 -> Tier 4 Grafana (PromQL, LogQL, Jaeger Query API) — zero crossing with y=706!
  p.push(
    `<line x1="215" y1="680" x2="215" y2="780" stroke="#2C5E91" stroke-width="1.45" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(215, 754, "PromQL", { size: 10 }));

  p.push(
    `<line x1="920" y1="680" x2="920" y2="780" stroke="#2C5E91" stroke-width="1.45" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(920, 754, "LogQL", { size: 10 }));

  p.push(
    `<line x1="1210" y1="680" x2="1210" y2="780" stroke="#2C5E91" stroke-width="1.45" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(1210, 754, "Jaeger Query API", { size: 10 }));

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 5. Hình 3.x1 — UML Activity Diagram: Luồng kiểm soát Cardinality & Chống báo khỏe giả
 * ============================================================================ */
function buildFig3ObsPipeline() {
  const W = 1220;
  const H = 776;
  const cols = [225, 610, 995];
  const cw = 344;
  const p = [];

  // Start node + Fork bar
  p.push(`<circle cx="610" cy="24" r="9" fill="#1A202C"/>`);
  p.push(
    `<line x1="610" y1="33" x2="610" y2="56" stroke="#2C5E91" stroke-width="1.5" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(`<rect x="52" y="57" width="1116" height="5" rx="2" fill="#1A202C"/>`);

  const branches = [
    {
      title: "Nhánh 1: Đường ống Metrics (RED)",
      steps: [
        {
          y: 106,
          h: 72,
          lines: [
            "HttpMetrics gắn global Express middleware",
            "Ghi 1 lần tại res.once('finish') + WeakSet",
            "Bỏ qua đường dẫn /metrics",
          ],
        },
        {
          y: 208,
          h: 82,
          lines: [
            "Kiểm soát Cardinality ngay tại nguồn:",
            "route = req.route.path hoặc 'unmatched'",
            "method ∈ 9 chuẩn | status_class ∈ 2xx–5xx",
          ],
          fill: "url(#vpGold)",
          stroke: "#8F6B20",
          color: "#533F0A",
        },
        {
          y: 320,
          h: 76,
          lines: [
            "Prometheus scrape 15s (chặn Kong công khai)",
            "Giới hạn sample_limit (20k/5k), label_limit 20",
            "Lưu giữ TSDB 7 ngày / 1 GiB (nén WAL)",
          ],
        },
        {
          y: 426,
          h: 84,
          lines: [
            "Truy vấn PromQL chống báo khỏe giả:",
            "Tách up, metric present; bỏ /health/*",
            "Kẹp (rate > 0) & (up == 1) → trả No data",
          ],
        },
      ],
    },
    {
      title: "Nhánh 2: Đường ống Structured Logs",
      steps: [
        {
          y: 106,
          h: 72,
          lines: [
            "RequestIdMiddleware kiểm SAFE_ID regex",
            "Chống log injection; lưu AsyncLocalStorage",
            "Phản hồi tiêu đề X-Request-Id",
          ],
        },
        {
          y: 208,
          h: 82,
          lines: [
            "Pino JSON + redact 5 đường dẫn nhạy cảm",
            "mixin() tự chèn request_id, trace_id, span_id",
            "RotatingLogDestination (hàng đợi 10k, non-blocking)",
          ],
          fill: "url(#vpGold)",
          stroke: "#8F6B20",
          color: "#533F0A",
        },
        {
          y: 320,
          h: 76,
          lines: [
            "Grafana Alloy đọc tệp *.log chế độ chỉ đọc",
            "stage.json tách 4 trường chuẩn;",
            "stage.labels chỉ nâng service & level",
          ],
        },
        {
          y: 426,
          h: 84,
          lines: [
            "Loki v13 TSDB (allow_structured_metadata)",
            "Giữ trace_id & request_id ngoài chỉ mục nhãn",
            "Truy vấn LogQL trực tiếp theo service & trace_id",
          ],
        },
      ],
    },
    {
      title: "Nhánh 3: Đường ống Distributed Traces",
      steps: [
        {
          y: 106,
          h: 72,
          lines: [
            "startTelemetry() nạp lười OpenTelemetry SDK",
            "Tự động tạo SERVER span HTTP / Express",
            "Tắt hoàn toàn nếu không đặt OTLP endpoint",
          ],
        },
        {
          y: 208,
          h: 82,
          lines: [
            "Xác thực nghiêm ngặt W3C Trace Context:",
            "Chỉ lưu traceparent & tracestate (≤ 512 ký tự)",
            "Không lưu baggage; lỗi/thiếu dữ liệu tự fallback",
          ],
          fill: "url(#vpGold)",
          stroke: "#8F6B20",
          color: "#533F0A",
        },
        {
          y: 320,
          h: 76,
          lines: [
            "Lan truyền xuyên Outbox → Kafka → Inbox",
            "Tạo PRODUCER & CONSUMER span riêng từng record",
            "Alloy gộp lô OTLP (timeout 1s / 512 spans)",
          ],
        },
        {
          y: 426,
          h: 84,
          lines: [
            "Jaeger v2 tiếp nhận OTLP gRPC (:4317)",
            "Hàng đợi giới hạn 1024 · batch 256–512",
            "Lưu trữ Badger bền vững (TTL 168h / 7 ngày)",
          ],
        },
      ],
    },
  ];

  branches.forEach((b, idx) => {
    const cx = cols[idx];
    p.push(
      `<line x1="${cx}" y1="62" x2="${cx}" y2="${b.steps[0].y - 1}" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
    );
    p.push(labelPill(cx, 81, b.title, { size: 10, weight: "700" }));
    b.steps.forEach((s, i) => {
      p.push(vpActivity(cx - cw / 2, s.y, cw, s.h, s.lines, s.fill, s.stroke, s.color));
      const nextY = i < b.steps.length - 1 ? b.steps[i + 1].y - 1 : 547;
      p.push(
        `<line x1="${cx}" y1="${s.y + s.h}" x2="${cx}" y2="${nextY}" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
      );
    });
  });

  // Join bar
  p.push(`<rect x="52" y="548" width="1116" height="5" rx="2" fill="#1A202C"/>`);
  p.push(
    `<line x1="610" y1="553" x2="610" y2="586" stroke="#2C5E91" stroke-width="1.45" marker-end="url(#arrowOpen)"/>`,
  );

  // Unified Analysis node
  p.push(
    vpActivity(210, 588, 800, 88, [
      "Hợp nhất quan sát trên Grafana (5 bảng điều khiển: HTTP RED · System · Business · Logs & Traces · AI quality)",
      "Luồng điều tra sự cố: phát hiện bất thường RED/System → lọc nhật ký JSON trên Loki bằng service/thời gian",
      "→ lấy trace_id mở cây vết đầy đủ 3 chặng (HTTP → Outbox → Kafka Inbox) trên Jaeger",
    ]),
  );

  p.push(
    `<line x1="610" y1="676" x2="610" y2="716" stroke="#2C5E91" stroke-width="1.45" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(`<circle cx="610" cy="732" r="13" fill="#FFFFFF" stroke="#1A202C" stroke-width="1.8"/>`);
  p.push(`<circle cx="610" cy="732" r="8" fill="#1A202C"/>`);

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

function renderAll() {
  const browser = findBrowser();
  mkdirSync(IMG_DIR, { recursive: true });
  const tmpTmp = resolve(TMP_DIR, "tmp");
  const tmpProfile = resolve(TMP_DIR, "chrome");
  mkdirSync(tmpTmp, { recursive: true });
  mkdirSync(tmpProfile, { recursive: true });

  const jobs = [
    ["fig-1-obs-pillars", buildFig1ObsPillars()],
    ["fig-2-obs-class", buildFig2ObsClass()],
    ["fig-2-obs-seq-trace", buildFig2ObsSeqTrace()],
    ["fig-2-obs-arch", buildFig2ObsArch()],
    ["fig-3-obs-pipeline", buildFig3ObsPipeline()],
  ];

  const env = { ...process.env, TEMP: tmpTmp, TMP: tmpTmp };

  try {
    for (const [name, { w, h, svg }] of jobs) {
      const htmlPath = resolve(TMP_DIR, `${name}.html`);
      const outPng = resolve(IMG_DIR, `${name}.png`);
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff;overflow:hidden;width:${w}px;height:${h}px;}</style></head><body>${svg}</body></html>`;
      writeFileSync(htmlPath, html, "utf8");
      const url = `file:///${htmlPath.replace(/\\/g, "/")}`;
      execFileSync(
        browser,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-sandbox",
          "--hide-scrollbars",
          `--user-data-dir=${tmpProfile}`,
          "--force-device-scale-factor=2",
          `--window-size=${w},${h}`,
          `--screenshot=${outPng}`,
          url,
        ],
        { env, stdio: "ignore", timeout: 30_000 },
      );
      process.stdout.write(`rendered ${name}.png (${w}x${h} @2x)\n`);
    }
  } finally {
    rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

renderAll();
