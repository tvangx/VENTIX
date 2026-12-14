/**
 * Dựng 2 sơ đồ Observability phong cách kiến trúc hiện đại (Modern Cloud-Native Paper Style, 300 DPI @2x):
 *   1. fig-2-obs-arch-modern.png      — Kiến trúc hệ thống Observability 4 tầng (VENTIX)
 *   2. fig-3-obs-pipeline-modern.png  — Đường ống xử lý 3 trụ cột (hoàn toàn bằng ngôn ngữ tự nhiên tiếng Việt)
 * Dùng: node docs/report/observability/diagrams/render-modern-obs.mjs
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const IMG_DIR = resolve(HERE, "../images");
const TMP_DIR = resolve(HERE, "../../../../.tmp-report-modern-obs");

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

const FONT = "'Segoe UI', 'Inter', Arial, sans-serif";

// Bảng màu học thuật hiện đại — phân mã màu rõ rệt theo từng trụ cột Observability
const C = {
  ink: "#0F172A",
  ink2: "#334155",
  muted: "#64748B",
  border: "#CBD5E1",
  surface: "#F8FAFC",
  white: "#FFFFFF",

  // Metrics — Indigo
  metrics: "#4F46E5",
  metricsDark: "#312E81",
  metricsBg: "#EEF2FF",
  metricsBorder: "#A5B4FC",

  // Logs — Teal
  logs: "#0D9488",
  logsDark: "#134E4A",
  logsBg: "#F0FDFA",
  logsBorder: "#5EEAD4",

  // Traces — Amber
  traces: "#D97706",
  tracesDark: "#78350F",
  tracesBg: "#FFFBEB",
  tracesBorder: "#FCD34D",

  // Visualization — Violet
  viz: "#7C3AED",
  vizDark: "#4C1D95",
  vizBg: "#F5F3FF",
  vizBorder: "#C4B5FD",

  // Security — Rose
  sec: "#DC2626",
  secDark: "#7F1D1D",
  secBg: "#FEF2F2",
  secBorder: "#FCA5A5",
};

function svgWrap(w, h, body) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}">
  <defs>
    <filter id="cardShadow" x="-6%" y="-8%" width="114%" height="122%">
      <feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#0F172A" flood-opacity="0.06"/>
    </filter>
    <filter id="softShadow" x="-4%" y="-6%" width="110%" height="116%">
      <feDropShadow dx="0" dy="1.5" stdDeviation="2.5" flood-color="#0F172A" flood-opacity="0.05"/>
    </filter>
    <linearGradient id="hdrGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#0F172A"/>
      <stop offset="100%" stop-color="#1E293B"/>
    </linearGradient>
    <linearGradient id="vizGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#F5F3FF"/>
      <stop offset="50%" stop-color="#EEF2FF"/>
      <stop offset="100%" stop-color="#F0FDFA"/>
    </linearGradient>
    ${[
      ["arrIndigo", C.metrics],
      ["arrTeal", C.logs],
      ["arrAmber", C.traces],
      ["arrViolet", C.viz],
      ["arrSlate", "#475569"],
    ]
      .map(
        ([
          id,
          color,
        ]) => `<marker id="${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7.5" markerHeight="7.5" orient="auto-start-reverse">
      <path d="M 1.5 1.5 L 8.5 5 L 1.5 8.5 z" fill="${color}"/>
    </marker>`,
      )
      .join("\n    ")}
  </defs>
  <rect width="${w}" height="${h}" fill="#FFFFFF"/>
  ${body}
</svg>`;
}

function wrapText(x, y, lines, opts = {}) {
  const {
    size = 11.5,
    weight = "400",
    color = C.ink2,
    lineHeight = 16,
    anchor = "start",
    style = "normal",
  } = opts;
  return lines
    .map(
      (line, i) =>
        `<text x="${x}" y="${(y + i * lineHeight).toFixed(1)}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" font-style="${style}" fill="${color}">${esc(line)}</text>`,
    )
    .join("\n");
}

/** Pill badge căn theo mép phải (rightX) để luôn cách lề trong của card đúng 12px */
function badgeRight(rightX, y, text, bg, fg, border = "none", size = 9.6) {
  const w = Math.max(46, text.length * size * 0.58 + 16);
  const x = rightX - w;
  const h = 21;
  const strokeAttr = border !== "none" ? ` stroke="${border}" stroke-width="1"` : "";
  return `<g>
  <rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${h}" rx="10.5" fill="${bg}"${strokeAttr}/>
  <text x="${(x + w / 2).toFixed(1)}" y="${(y + 14.2).toFixed(1)}" text-anchor="middle" font-size="${size}" font-weight="600" fill="${fg}">${esc(text)}</text>
</g>`;
}

function badgeLeft(x, y, text, bg, fg, border = "none", size = 9.5) {
  const w = Math.max(48, text.length * size * 0.58 + 16);
  const h = 20;
  const strokeAttr = border !== "none" ? ` stroke="${border}" stroke-width="1"` : "";
  return `<g>
  <rect x="${x}" y="${y}" width="${w.toFixed(1)}" height="${h}" rx="10" fill="${bg}"${strokeAttr}/>
  <text x="${(x + w / 2).toFixed(1)}" y="${(y + 13.6).toFixed(1)}" text-anchor="middle" font-size="${size}" font-weight="600" fill="${fg}">${esc(text)}</text>
</g>`;
}

function pathPill(cx, cy, text, color, bg = "#FFFFFF", border = null) {
  const size = 10;
  const w = text.length * 5.7 + 16;
  const h = 20;
  const b = border ?? color;
  return `<g>
  <rect x="${(cx - w / 2).toFixed(1)}" y="${(cy - h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h}" rx="10" fill="${bg}" stroke="${b}" stroke-width="1"/>
  <text x="${cx}" y="${(cy + 3.6).toFixed(1)}" text-anchor="middle" font-size="${size}" font-weight="600" fill="${color}">${esc(text)}</text>
</g>`;
}

/** Bộ icon vector tối giản (20x20 coordinate box, dịch tới tx, ty) */
function icon(name, tx, ty, color) {
  const paths = {
    shield: `<path d="M10 1.8 L17 4.6 V9.8 C17 14.1 13.9 17.5 10 18.8 C6.1 17.5 3 14.1 3 9.8 V4.6 Z" fill="none" stroke="${color}" stroke-width="1.7" stroke-linejoin="round"/><path d="M7.2 10.2 L9.2 12.2 L13.2 8.2" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
    pulse: `<polyline points="1.8,11 5.2,11 7.2,4.5 10.6,15.5 13,8.5 14.8,11 18.2,11" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    doc: `<rect x="3.5" y="2" width="13" height="16" rx="2" fill="none" stroke="${color}" stroke-width="1.6"/><line x1="6.5" y1="6.8" x2="13.5" y2="6.8" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/><line x1="6.5" y1="10.2" x2="13.5" y2="10.2" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/><line x1="6.5" y1="13.6" x2="10.8" y2="13.6" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/>`,
    trace: `<circle cx="4" cy="5" r="2.2" fill="${color}"/><circle cx="11" cy="10" r="2.2" fill="${color}"/><circle cx="16.2" cy="15" r="2.2" fill="${color}"/><path d="M6.2 5 H11 V7.8 M13.2 10 H16.2 V12.8" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round"/>`,
    funnel: `<path d="M2.5 3.5 H17.5 L12 10.2 V16.2 L8 18 V10.2 Z" fill="none" stroke="${color}" stroke-width="1.65" stroke-linejoin="round"/>`,
    db: `<ellipse cx="10" cy="4.8" rx="6.5" ry="2.6" fill="none" stroke="${color}" stroke-width="1.6"/><path d="M3.5 4.8 V15.2 C3.5 16.6 6.4 17.8 10 17.8 C13.6 17.8 16.5 16.6 16.5 15.2 V4.8" fill="none" stroke="${color}" stroke-width="1.6"/><path d="M3.5 10 C3.5 11.4 6.4 12.5 10 12.5 C13.6 12.5 16.5 11.4 16.5 10" fill="none" stroke="${color}" stroke-width="1.4"/>`,
    grid: `<rect x="2.5" y="2.5" width="6.2" height="6.2" rx="1.4" fill="none" stroke="${color}" stroke-width="1.6"/><rect x="11.3" y="2.5" width="6.2" height="6.2" rx="1.4" fill="none" stroke="${color}" stroke-width="1.6"/><rect x="2.5" y="11.3" width="6.2" height="6.2" rx="1.4" fill="none" stroke="${color}" stroke-width="1.6"/><rect x="11.3" y="11.3" width="6.2" height="6.2" rx="1.4" fill="none" stroke="${color}" stroke-width="1.6"/>`,
    lock: `<rect x="4.2" y="9" width="11.6" height="8.5" rx="2" fill="none" stroke="${color}" stroke-width="1.6"/><path d="M6.8 9 V6.4 C6.8 4.4 8.2 3 10 3 C11.8 3 13.2 4.4 13.2 6.4 V9" fill="none" stroke="${color}" stroke-width="1.6"/>`,
    cube: `<path d="M10 2 L17 5.8 V14.2 L10 18 L3 14.2 V5.8 Z" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round"/><path d="M3 5.8 L10 9.6 L17 5.8 M10 9.6 V18" fill="none" stroke="${color}" stroke-width="1.4"/>`,
    folder: `<path d="M2.5 5.2 C2.5 4.2 3.3 3.5 4.3 3.5 H8.2 L10 5.5 H15.7 C16.7 5.5 17.5 6.3 17.5 7.3 V15.2 C17.5 16.2 16.7 17 15.7 17 H4.3 C3.3 17 2.5 16.2 2.5 15.2 Z" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/>`,
  };
  return `<g transform="translate(${tx}, ${ty})">${paths[name] || ""}</g>`;
}

/* ============================================================================
 * SƠ ĐỒ 1: KIẾN TRÚC OBSERVABILITY HIỆN ĐẠI — KHÔNG CHỒNG NÉT (fig-2-obs-arch-modern.png)
 * Bố cục Tầng 3 tối ưu: Prometheus | Grafana Loki ← Grafana Alloy → Jaeger v2
 * ============================================================================ */
function buildModernArch() {
  const W = 1480;
  const H = 995;
  const p = [];

  // --- Header Banner ---
  p.push(
    `<rect x="28" y="20" width="${W - 56}" height="74" rx="14" fill="url(#hdrGrad)" filter="url(#cardShadow)"/>`,
  );
  p.push(
    `<text x="52" y="51" font-size="18.5" font-weight="700" fill="#FFFFFF">Kiến trúc Khả năng quan sát hệ thống (Observability) — Nền tảng VENTIX</text>`,
  );
  p.push(
    `<text x="52" y="75" font-size="12" fill="#CBD5E1">Thiết kế 4 tầng tách biệt: thu thập đồng bộ Chỉ số · Nhật ký · Vết phân tán không làm ảnh hưởng hiệu năng nghiệp vụ</text>`,
  );

  const legItems = [
    { x: 965, dot: "#818CF8", label: "Chỉ số (Metrics)" },
    { x: 1102, dot: "#2DD4BF", label: "Nhật ký (Logs)" },
    { x: 1226, dot: "#FBBF24", label: "Vết phân tán (Traces)" },
  ];
  for (const li of legItems) {
    p.push(`<circle cx="${li.x}" cy="57" r="5" fill="${li.dot}"/>`);
    p.push(
      `<text x="${li.x + 11}" y="61" font-size="11.2" font-weight="600" fill="#F1F5F9">${esc(li.label)}</text>`,
    );
  }

  function tierZone(
    y,
    h,
    num,
    title,
    subtitle,
    tint = C.surface,
    stroke = "#E2E8F0",
    numBg = "#1E293B",
  ) {
    p.push(
      `<rect x="28" y="${y}" width="${W - 56}" height="${h}" rx="14" fill="${tint}" stroke="${stroke}" stroke-width="1.2"/>`,
    );
    p.push(`<rect x="44" y="${y + 13}" width="26" height="22" rx="6" fill="${numBg}"/>`);
    p.push(
      `<text x="57" y="${y + 28}" text-anchor="middle" font-size="11" font-weight="700" fill="#FFFFFF">${num}</text>`,
    );
    p.push(
      `<text x="80" y="${y + 28}" font-size="13" font-weight="700" fill="${C.ink}">${esc(title)}</text>`,
    );
    if (subtitle) {
      p.push(
        `<text x="${W - 48}" y="${y + 27}" text-anchor="end" font-size="10.8" fill="${C.muted}">${esc(subtitle)}</text>`,
      );
    }
  }

  // ==================== TẦNG 1: BIÊN MẠNG & VI DỊCH VỤ ====================
  tierZone(
    112,
    186,
    "01",
    "Tầng Nguồn phát sinh tín hiệu (Biên mạng & Các vi dịch vụ ứng dụng)",
    "Gắn đo lường dùng chung tại @ticketing/common & @ticketing/outbox-inbox",
  );

  p.push(
    `<rect x="48" y="150" width="${W - 96}" height="38" rx="9" fill="${C.secBg}" stroke="${C.secBorder}" stroke-width="1.2"/>`,
  );
  p.push(icon("shield", 62, 159, C.sec));
  p.push(
    `<text x="90" y="173" font-size="11.6" font-weight="700" fill="${C.secDark}">Kong API Gateway — Bảo vệ biên mạng:</text>`,
  );
  p.push(
    `<text x="330" y="173" font-size="11.4" fill="${C.secDark}">Quy tắc chặn công khai mọi yêu cầu GET / OPTIONS tới /api/*/metrics (trả mã 404), chỉ cho phép thu thập qua mạng nội bộ.</text>`,
  );

  const svcs = [
    {
      name: "identity",
      port: ":3001",
      line1: "HTTP RED · Pino JSON",
      line2: "OpenTelemetry · X-Request-Id",
      accent: C.metrics,
    },
    {
      name: "event",
      port: ":3002",
      line1: "HTTP RED · Pino JSON",
      line2: "OpenTelemetry · Outbox",
      accent: C.metrics,
    },
    {
      name: "booking",
      port: ":3003",
      line1: "HTTP RED · SeatHold",
      line2: "Outbox → Kafka W3C Trace",
      accent: C.metrics,
    },
    {
      name: "payment",
      port: ":3004",
      line1: "HTTP RED · Refunds",
      line2: "Outbox → Kafka W3C Trace",
      accent: C.metrics,
    },
    {
      name: "ticket",
      port: ":3005",
      line1: "HTTP RED · Check-in",
      line2: "Inbox Consumer W3C Trace",
      accent: C.metrics,
    },
    {
      name: "services/ai",
      port: ":3010",
      line1: "16 chỉ số chất lượng AI",
      line2: "Độ trễ LLM · Token · PII · CTR",
      accent: C.viz,
    },
  ];
  svcs.forEach((s, i) => {
    const x = 48 + i * 234;
    const w = 218;
    p.push(
      `<rect x="${x}" y="202" width="${w}" height="82" rx="10" fill="${C.white}" stroke="${C.border}" stroke-width="1.15" filter="url(#softShadow)"/>`,
    );
    p.push(`<rect x="${x}" y="202" width="${w}" height="5" rx="2.5" fill="${s.accent}"/>`);
    p.push(icon("cube", x + 12, 216, s.accent));
    p.push(
      `<text x="${x + 38}" y="231" font-size="12.5" font-weight="700" fill="${C.ink}">${esc(s.name)}</text>`,
    );
    p.push(
      badgeRight(
        x + w - 12,
        215,
        s.port,
        s.accent === C.viz ? C.vizBg : C.metricsBg,
        s.accent,
        "none",
        9.6,
      ),
    );
    p.push(
      wrapText(x + 14, 253, [s.line1, s.line2], { size: 10.5, color: C.ink2, lineHeight: 15.5 }),
    );
  });

  // ==================== TẦNG 2: HẠ TẦNG DỮ LIỆU & EXPORTERS ====================
  tierZone(
    366,
    162,
    "02",
    "Tầng Hạ tầng dữ liệu, Bộ xuất chỉ số (Exporters) & Vùng đệm nhật ký",
    "",
  );
  p.push(
    `<text x="1264" y="393" text-anchor="end" font-size="10.8" fill="${C.muted}">Cô lập quyền truy cập dữ liệu · Không dùng Docker socket</text>`,
  );

  p.push(
    `<rect x="48" y="408" width="276" height="108" rx="11" fill="${C.white}" stroke="${C.border}" stroke-width="1.2" filter="url(#softShadow)"/>`,
  );
  p.push(icon("db", 62, 422, C.metrics));
  p.push(
    `<text x="90" y="436" font-size="12.2" font-weight="700" fill="${C.ink}">4 cụm PostgreSQL 16 độc lập</text>`,
  );
  p.push(
    wrapText(62, 458, ["shared · booking · payment · ticket"], {
      size: 10.6,
      weight: "600",
      color: C.metrics,
    }),
  );
  p.push(
    `<rect x="60" y="470" width="252" height="36" rx="7" fill="${C.metricsBg}" stroke="${C.metricsBorder}" stroke-width="0.9"/>`,
  );
  p.push(icon("lock", 67, 478, C.metricsDark));
  p.push(
    wrapText(
      91,
      485,
      ["Vai trò ticketing_monitor (pg_monitor)", "Chỉ đọc thống kê, cấm vào CSDL nghiệp vụ"],
      { size: 9.6, color: C.metricsDark, lineHeight: 13.5 },
    ),
  );

  p.push(
    `<line x1="324" y1="462" x2="360" y2="462" stroke="${C.metrics}" stroke-width="1.8" marker-end="url(#arrIndigo)"/>`,
  );

  p.push(
    `<rect x="364" y="408" width="256" height="108" rx="11" fill="${C.metricsBg}" stroke="${C.metricsBorder}" stroke-width="1.25" filter="url(#softShadow)"/>`,
  );
  p.push(icon("pulse", 378, 422, C.metrics));
  p.push(
    `<text x="406" y="436" font-size="12.1" font-weight="700" fill="${C.metricsDark}">4 × postgres_exporter</text>`,
  );
  p.push(badgeRight(608, 421, "v0.17.1", C.white, C.metrics, C.metricsBorder, 9.2));
  p.push(
    wrapText(
      378,
      460,
      [
        "Mỗi cụm 1 bộ xuất đơn đích độc lập",
        "Gắn nhãn cố định theo từng cụm",
        "Đo kết nối, dung lượng & trạng thái",
      ],
      { size: 10.5, color: C.ink2, lineHeight: 16 },
    ),
  );

  p.push(
    `<rect x="640" y="408" width="230" height="108" rx="11" fill="${C.white}" stroke="${C.border}" stroke-width="1.2" filter="url(#softShadow)"/>`,
  );
  p.push(icon("pulse", 654, 422, C.metrics));
  p.push(
    `<text x="682" y="436" font-size="12.2" font-weight="700" fill="${C.ink}">kafka-exporter</text>`,
  );
  p.push(badgeRight(858, 421, ":9308", C.metricsBg, C.metrics, "none", 9.5));
  p.push(
    wrapText(
      654,
      460,
      ["Giám sát Apache Kafka", "• Trạng thái broker", "• Độ trễ các nhóm tiêu thụ"],
      { size: 10.5, color: C.ink2, lineHeight: 16 },
    ),
  );

  p.push(
    `<rect x="890" y="408" width="230" height="108" rx="11" fill="${C.white}" stroke="${C.border}" stroke-width="1.2" filter="url(#softShadow)"/>`,
  );
  p.push(icon("pulse", 904, 422, C.metrics));
  p.push(
    `<text x="932" y="436" font-size="12.2" font-weight="700" fill="${C.ink}">redis_exporter</text>`,
  );
  p.push(badgeRight(1108, 421, ":9121", C.metricsBg, C.metrics, "none", 9.5));
  p.push(
    wrapText(
      904,
      460,
      ["Giám sát cụm Redis giữ ghế", "• Số kết nối hiện thời", "• Bộ nhớ & tải thực thi lệnh"],
      { size: 10.5, color: C.ink2, lineHeight: 16 },
    ),
  );

  p.push(
    `<rect x="1140" y="408" width="292" height="108" rx="11" fill="${C.logsBg}" stroke="${C.logsBorder}" stroke-width="1.3" filter="url(#softShadow)"/>`,
  );
  p.push(icon("folder", 1154, 422, C.logs));
  p.push(
    `<text x="1182" y="436" font-size="12.2" font-weight="700" fill="${C.logsDark}">Thư mục tệp nhật ký xoay vòng</text>`,
  );
  p.push(
    wrapText(
      1154,
      460,
      [
        "• Ứng dụng ghi bất đồng bộ (không chặn)",
        "• Giữ nguyên luồng chuẩn stdout",
        "• Bộ thu thập chỉ được gắn quyền đọc",
      ],
      { size: 10.5, color: C.ink2, lineHeight: 16 },
    ),
  );

  // ==================== TẦNG 3: THU THẬP & LƯU TRỮ (Prometheus | Loki <- Alloy -> Jaeger) ====================
  tierZone(
    606,
    174,
    "03",
    "Tầng Thu thập & Lưu trữ ba trụ cột",
    "Lưu giữ 7 ngày cho cả 3 kho dữ liệu · Giới hạn bộ nhớ và chống bùng nổ nhãn",
  );

  // Card 3.1: Prometheus (x=48..356, w=308)
  p.push(
    `<rect x="48" y="648" width="308" height="118" rx="12" fill="${C.white}" stroke="${C.metricsBorder}" stroke-width="1.4" filter="url(#cardShadow)"/>`,
  );
  p.push(`<rect x="48" y="648" width="308" height="34" rx="12" fill="${C.metricsBg}"/>`);
  p.push(`<rect x="48" y="670" width="308" height="12" fill="${C.metricsBg}"/>`);
  p.push(icon("pulse", 62, 655, C.metrics));
  p.push(
    `<text x="90" y="670" font-size="13" font-weight="700" fill="${C.metricsDark}">Prometheus</text>`,
  );
  p.push(badgeRight(344, 655, "v3.13.5 · :9090", C.white, C.metrics, C.metricsBorder, 9.2));
  p.push(
    wrapText(
      62,
      702,
      [
        "• Kéo chỉ số 15s (ứng dụng & exporters)",
        "• Trần số mẫu (20k / 5k) và số nhãn (20)",
        "• Lưu trữ TSDB nén WAL: 7 ngày / 1 GiB",
      ],
      { size: 10.5, color: C.ink2, lineHeight: 17.5 },
    ),
  );

  // Card 3.2: Grafana Loki (x=402..704, w=302) — nhận thẳng từ Alloy ở bên phải!
  p.push(
    `<rect x="402" y="648" width="302" height="118" rx="12" fill="${C.white}" stroke="${C.logsBorder}" stroke-width="1.4" filter="url(#cardShadow)"/>`,
  );
  p.push(`<rect x="402" y="648" width="302" height="34" rx="12" fill="${C.logsBg}"/>`);
  p.push(`<rect x="402" y="670" width="302" height="12" fill="${C.logsBg}"/>`);
  p.push(icon("doc", 416, 655, C.logs));
  p.push(
    `<text x="444" y="670" font-size="13" font-weight="700" fill="${C.logsDark}">Grafana Loki</text>`,
  );
  p.push(badgeRight(692, 655, "v3.5.5 · :3100", C.white, C.logs, C.logsBorder, 9.2));
  p.push(
    wrapText(
      416,
      702,
      [
        "• Lược đồ TSDB v13, chỉ mục 24 giờ",
        "• Chỉ đánh chỉ mục nhãn service & level",
        "• Giữ trace_id ở siêu dữ liệu · 7 ngày",
      ],
      { size: 10.5, color: C.ink2, lineHeight: 17.5 },
    ),
  );

  // Card 3.3: Grafana Alloy (x=766..1080, w=314) — ở giữa Loki và Jaeger!
  p.push(
    `<rect x="766" y="648" width="314" height="118" rx="12" fill="${C.white}" stroke="#94A3B8" stroke-width="1.4" filter="url(#cardShadow)"/>`,
  );
  p.push(`<rect x="766" y="648" width="314" height="34" rx="12" fill="#F1F5F9"/>`);
  p.push(`<rect x="766" y="670" width="314" height="12" fill="#F1F5F9"/>`);
  p.push(icon("funnel", 780, 655, C.ink));
  p.push(
    `<text x="808" y="670" font-size="13" font-weight="700" fill="${C.ink}">Grafana Alloy</text>`,
  );
  p.push(badgeRight(1068, 655, "Collector thống nhất", C.white, C.ink2, C.border, 9.2));
  p.push(
    `<rect x="780" y="691" width="286" height="30" rx="7" fill="${C.logsBg}" stroke="${C.logsBorder}" stroke-width="1"/>`,
  );
  p.push(
    `<text x="790" y="710" font-size="10.2" font-weight="600" fill="${C.logsDark}">Nhật ký: Đọc tệp RO → tách nhãn → Loki</text>`,
  );
  p.push(
    `<rect x="780" y="727" width="286" height="30" rx="7" fill="${C.tracesBg}" stroke="${C.tracesBorder}" stroke-width="1"/>`,
  );
  p.push(
    `<text x="790" y="746" font-size="10.2" font-weight="600" fill="${C.tracesDark}">Vết: OTLP (:4318) → gom lô 512 → Jaeger</text>`,
  );

  // Card 3.4: Jaeger v2 (x=1142..1432, w=290) — nhận thẳng từ Alloy ở bên trái!
  p.push(
    `<rect x="1142" y="648" width="290" height="118" rx="12" fill="${C.white}" stroke="${C.tracesBorder}" stroke-width="1.4" filter="url(#cardShadow)"/>`,
  );
  p.push(`<rect x="1142" y="648" width="290" height="34" rx="12" fill="${C.tracesBg}"/>`);
  p.push(`<rect x="1142" y="670" width="290" height="12" fill="${C.tracesBg}"/>`);
  p.push(icon("trace", 1156, 655, C.traces));
  p.push(
    `<text x="1184" y="670" font-size="13" font-weight="700" fill="${C.tracesDark}">Jaeger v2</text>`,
  );
  p.push(badgeRight(1420, 655, "v2.8.0 · :16686", C.white, C.traces, C.tracesBorder, 9.2));
  p.push(
    wrapText(
      1156,
      702,
      [
        "• Đường ống OTLP thuần (:4317)",
        "• Hàng đợi 1.024, gom lô 256–512",
        "• Lưu bền vững Badger (7 ngày)",
      ],
      { size: 10.5, color: C.ink2, lineHeight: 17.5 },
    ),
  );

  // Alloy -> Loki (short clean straight LEFT Teal arrow)
  p.push(
    `<line x1="766" y1="706" x2="708" y2="706" stroke="${C.logs}" stroke-width="2" marker-end="url(#arrTeal)"/>`,
  );
  p.push(
    `<text x="735" y="698" text-anchor="middle" font-size="9.5" font-weight="700" fill="${C.logsDark}">Push</text>`,
  );

  // Alloy -> Jaeger (short clean straight RIGHT Amber arrow)
  p.push(
    `<line x1="1080" y1="742" x2="1138" y2="742" stroke="${C.traces}" stroke-width="2" marker-end="url(#arrAmber)"/>`,
  );
  p.push(
    `<text x="1110" y="733" text-anchor="middle" font-size="9.4" font-weight="700" fill="${C.tracesDark}">OTLP</text>`,
  );

  // ==================== TẦNG 4: TRỰC QUAN HÓA GRAFANA ====================
  tierZone(
    832,
    148,
    "04",
    "Tầng Trực quan hóa & Điều tra sự cố Hợp nhất — Grafana (v13.3.2 · :3030)",
    "Khai báo nguồn dữ liệu & 5 bảng điều khiển tự động · Tương quan xuyên suốt bằng trace_id",
    "url(#vizGrad)",
    C.vizBorder,
    C.viz,
  );

  const dashes = [
    {
      name: "VENTIX — HTTP RED",
      count: "7 biểu đồ",
      desc1: "Lưu lượng · Tỷ lệ lỗi 5xx",
      desc2: "Độ trễ p50/p95/p99 chống báo khỏe giả",
      tag: C.metrics,
    },
    {
      name: "VENTIX — System",
      count: "6 biểu đồ",
      desc1: "Exporters · Redis · Kafka",
      desc2: "Kết nối & dung lượng 4 cụm PostgreSQL",
      tag: C.metrics,
    },
    {
      name: "VENTIX — Business",
      count: "2 biểu đồ",
      desc1: "Kết quả giữ ghế sự kiện",
      desc2: "Trạng thái xử lý hoàn tiền",
      tag: C.metrics,
    },
    {
      name: "VENTIX — Logs & Traces",
      count: "2 khung",
      desc1: "Lọc nhật ký JSON trên Loki",
      desc2: "Liên kết thẳng cây vết Jaeger",
      tag: C.logs,
    },
    {
      name: "VENTIX · AI Quality",
      count: "16 biểu đồ",
      desc1: "Độ trễ RAG/LLM · Token · CTR",
      desc2: "Tỷ lệ từ chối · Hạ cấp · Che PII",
      tag: C.viz,
    },
  ];
  dashes.forEach((d, i) => {
    const x = 48 + i * 280;
    const w = 264;
    p.push(
      `<rect x="${x}" y="872" width="${w}" height="94" rx="10" fill="${C.white}" stroke="${C.vizBorder}" stroke-width="1.2" filter="url(#softShadow)"/>`,
    );
    p.push(icon("grid", x + 12, 884, d.tag));
    p.push(
      `<text x="${x + 38}" y="898" font-size="11.8" font-weight="700" fill="${C.ink}">${esc(d.name)}</text>`,
    );
    p.push(badgeLeft(x + 12, 908, d.count, C.vizBg, C.vizDark, "none", 9.4));
    p.push(wrapText(x + 12, 944, [d.desc1], { size: 10.2, color: C.ink2 }));
    p.push(wrapText(x + 12, 958, [d.desc2], { size: 9.8, color: C.muted }));
  });

  // ==================== ĐƯỜNG KẾT NỐI GIỮA CÁC TẦNG (3 LÀN NGANG TÁCH BIỆT TUYỆT ĐỐI) ====================
  // 1. Tầng 1 -> Thư mục log xoay vòng (Teal solid straight down at x=1286)
  p.push(
    `<line x1="1286" y1="284" x2="1286" y2="404" stroke="${C.logs}" stroke-width="1.9" marker-end="url(#arrTeal)"/>`,
  );
  p.push(pathPill(1286, 344, "Ghi JSON xoay vòng", C.logsDark, C.logsBg, C.logsBorder));

  // 2. Track 1 (y=542): Prometheus -> Tầng 2 Exporters (Indigo dashed via clean corridor x=380)
  p.push(
    `<path d="M 356,676 L 374,676 Q 380,676 380,670 L 380,548 Q 380,542 386,542 L 492,542 L 492,520" fill="none" stroke="${C.metrics}" stroke-width="1.75" stroke-dasharray="6,4" marker-end="url(#arrIndigo)"/>`,
  );
  p.push(
    `<path d="M 492,542 L 755,542 L 755,520" fill="none" stroke="${C.metrics}" stroke-width="1.75" stroke-dasharray="6,4" marker-end="url(#arrIndigo)"/>`,
  );
  p.push(
    `<path d="M 755,542 L 1005,542 L 1005,520" fill="none" stroke="${C.metrics}" stroke-width="1.75" stroke-dasharray="6,4" marker-end="url(#arrIndigo)"/>`,
  );
  p.push(pathPill(622, 542, "Kéo exporters (15s)", C.metricsDark, C.metricsBg, C.metricsBorder));

  // 3. Track 2 (y=564): Thư mục log -> Grafana Alloy (Teal dashed — hoàn toàn tách khỏi y=542 và y=588!)
  p.push(
    `<path d="M 1286,516 L 1286,558 Q 1286,564 1280,564 L 871,564 Q 865,564 865,570 L 865,644" fill="none" stroke="${C.logs}" stroke-width="1.8" stroke-dasharray="6,4" marker-end="url(#arrTeal)"/>`,
  );
  p.push(pathPill(1170, 564, "Đọc chỉ đọc (*.log)", C.logsDark, C.logsBg, C.logsBorder));

  // 4. Track 3 (y=588): Tầng 1 -> Grafana Alloy (Traces OTLP/HTTP, Amber solid via top y=316 -> right lane x=1460 -> y=588)
  p.push(
    `<path d="M 1055,284 L 1055,310 Q 1055,316 1061,316 L 1454,316 Q 1460,316 1460,322 L 1460,582 Q 1460,588 1454,588 L 986,588 Q 980,588 980,594 L 980,644" fill="none" stroke="${C.traces}" stroke-width="1.9" marker-end="url(#arrAmber)"/>`,
  );
  p.push(
    pathPill(1240, 588, "Đẩy vết OTLP/HTTP (:4318)", C.tracesDark, C.tracesBg, C.tracesBorder),
  );

  // 5. Prometheus -> Tầng 1 /metrics (Indigo dashed via far-left corridor x=14)
  p.push(
    `<path d="M 48,706 L 18,706 Q 12,706 12,700 L 12,248 Q 12,242 18,242 L 44,242" fill="none" stroke="${C.metrics}" stroke-width="1.8" stroke-dasharray="6,4" marker-end="url(#arrIndigo)"/>`,
  );
  p.push(
    pathPill(138, 336, "Kéo /metrics nội bộ (15s)", C.metricsDark, C.metricsBg, C.metricsBorder),
  );

  // 6. Tầng 3 -> Tầng 4 Grafana (3 clean straight vertical arrows — ZERO intersections!)
  p.push(
    `<line x1="202" y1="766" x2="202" y2="828" stroke="${C.metrics}" stroke-width="2" marker-end="url(#arrIndigo)"/>`,
  );
  p.push(pathPill(202, 804, "Truy vấn PromQL", C.metricsDark, C.metricsBg, C.metricsBorder));

  p.push(
    `<line x1="553" y1="766" x2="553" y2="828" stroke="${C.logs}" stroke-width="2" marker-end="url(#arrTeal)"/>`,
  );
  p.push(pathPill(553, 804, "Truy vấn LogQL", C.logsDark, C.logsBg, C.logsBorder));

  p.push(
    `<line x1="1287" y1="766" x2="1287" y2="828" stroke="${C.traces}" stroke-width="2" marker-end="url(#arrAmber)"/>`,
  );
  p.push(pathPill(1287, 804, "Truy vấn Jaeger API", C.tracesDark, C.tracesBg, C.tracesBorder));

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * SƠ ĐỒ 2: ĐƯỜNG ỐNG XỬ LÝ 3 TRỤ CỘT BẰNG NGÔN NGỮ TỰ NHIÊN (fig-3-obs-pipeline-modern.png)
 * ============================================================================ */
function buildModernPipeline() {
  const W = 1540;
  const H = 880;
  const p = [];

  // --- Header Banner ---
  p.push(
    `<rect x="28" y="20" width="${W - 56}" height="74" rx="14" fill="url(#hdrGrad)" filter="url(#cardShadow)"/>`,
  );
  p.push(
    `<text x="52" y="51" font-size="18.5" font-weight="700" fill="#FFFFFF">Đường ống xử lý tín hiệu Observability — Từ ứng dụng tới điều tra sự cố</text>`,
  );
  p.push(
    `<text x="52" y="75" font-size="12" fill="#CBD5E1">Trình tự 5 giai đoạn bảo đảm đo lường đầy đủ, che thông tin nhạy cảm, kiểm soát tải bộ nhớ và chống báo khỏe giả</text>`,
  );

  // --- 5 Stage Column Headers ---
  const leftRailW = 148;
  const startX = 28 + leftRailW + 16; // 192
  const cardW = 244;
  const gapX = 25;
  const stages = [
    { num: "Bước 1", label: "Ghi nhận tại ứng dụng" },
    { num: "Bước 2", label: "Chuẩn hóa & Bảo vệ" },
    { num: "Bước 3", label: "Thu thập & Vận chuyển" },
    { num: "Bước 4", label: "Lưu trữ & Chỉ mục" },
    { num: "Bước 5", label: "Trực quan & Điều tra" },
  ];

  stages.forEach((st, i) => {
    const cx = startX + i * (cardW + gapX);
    p.push(
      `<rect x="${cx}" y="112" width="${cardW}" height="44" rx="10" fill="${C.surface}" stroke="#CBD5E1" stroke-width="1.15"/>`,
    );
    p.push(
      `<text x="${cx + cardW / 2}" y="130" text-anchor="middle" font-size="10.2" font-weight="700" fill="${C.muted}">${esc(st.num.toUpperCase())}</text>`,
    );
    p.push(
      `<text x="${cx + cardW / 2}" y="147" text-anchor="middle" font-size="12" font-weight="700" fill="${C.ink}">${esc(st.label)}</text>`,
    );
    if (i < stages.length - 1) {
      p.push(
        `<line x1="${cx + cardW + 4}" y1="134" x2="${cx + cardW + gapX - 5}" y2="134" stroke="#94A3B8" stroke-width="1.6" marker-end="url(#arrSlate)"/>`,
      );
    }
  });

  // --- 3 Horizontal Natural-Language Swimlanes ---
  const lanes = [
    {
      y: 174,
      h: 184,
      iconName: "pulse",
      title: "Đường ống",
      title2: "Chỉ số",
      sub: "(Metrics · RED)",
      color: C.metrics,
      dark: C.metricsDark,
      bg: C.metricsBg,
      border: C.metricsBorder,
      arrowId: "arrIndigo",
      cards: [
        {
          head: "Đo toàn diện mọi yêu cầu",
          lines: [
            "Ghi nhận thời gian xử lý đúng một",
            "lần khi phản hồi hoàn tất, bao phủ",
            "cả lỗi xác thực và đường dẫn lạ;",
            "loại bỏ lượt tự thu thập chỉ số.",
          ],
        },
        {
          head: "Chặn bùng nổ nhãn dữ liệu",
          lines: [
            "Chuẩn hóa đường dẫn động về mẫu",
            "chung để không lộ mã đơn hay mã",
            "người dùng; giới hạn phương thức",
            "HTTP và gộp nhóm mã phản hồi.",
          ],
          highlight: true,
        },
        {
          head: "Kéo định kỳ trong mạng nội bộ",
          lines: [
            "Prometheus kéo chỉ số mỗi 15 giây",
            "từ các dịch vụ và bộ xuất hạ tầng;",
            "áp trần số mẫu mỗi lượt kéo và",
            "chặn công khai tại cổng API.",
          ],
        },
        {
          head: "Lưu chuỗi thời gian có nén",
          lines: [
            "Ghi nhận phân bố độ trễ theo 11",
            "mốc khoảng thời gian để tính chính",
            "xác phân vị; nén dữ liệu và giới",
            "hạn lưu giữ 7 ngày hoặc 1 GiB.",
          ],
        },
        {
          head: "Hiển thị chống báo khỏe giả",
          lines: [
            "Tách rõ trạng thái kết nối với tốc",
            "độ và độ trễ; khi mất kết nối hoặc",
            "chưa có lưu lượng, biểu đồ báo",
            "thiếu dữ liệu thay vì báo 0% lỗi.",
          ],
        },
      ],
    },
    {
      y: 378,
      h: 184,
      iconName: "doc",
      title: "Đường ống",
      title2: "Nhật ký",
      sub: "(Structured Logs)",
      color: C.logs,
      dark: C.logsDark,
      bg: C.logsBg,
      border: C.logsBorder,
      arrowId: "arrTeal",
      cards: [
        {
          head: "Chuẩn hóa nhật ký có cấu trúc",
          lines: [
            "Kiểm tra mã yêu cầu đầu vào để",
            "chống chèn ký tự độc hại; tự động",
            "đính kèm mã yêu cầu, mã vết và",
            "mã chặng vào mọi dòng nhật ký.",
          ],
        },
        {
          head: "Che dữ liệu mật & không chặn",
          lines: [
            "Tự động che mã xác thực, cookie,",
            "vé phòng chờ và mật khẩu trước khi",
            "xuất; ghi tệp xoay vòng qua hàng đợi",
            "đệm để lỗi đĩa không làm chậm xử lý.",
          ],
          highlight: true,
        },
        {
          head: "Thu thập chỉ đọc, tách nhãn gọn",
          lines: [
            "Grafana Alloy đọc tệp nhật ký ở",
            "chế độ chỉ đọc (không cần quyền",
            "quản trị container), chỉ trích tên",
            "dịch vụ và mức độ làm nhãn luồng.",
          ],
        },
        {
          head: "Lưu nén tách siêu dữ liệu",
          lines: [
            "Grafana Loki chỉ đánh chỉ mục các",
            "nhãn ít biến thiên; giữ mã vết và",
            "mã yêu cầu ở phần siêu dữ liệu để",
            "tra nhanh không phình bộ nhớ (7 ngày).",
          ],
        },
        {
          head: "Lọc nhanh gắn liền với vết",
          lines: [
            "Truy vấn dòng nhật ký JSON theo",
            "dịch vụ, mốc thời gian hoặc mã vết,",
            "từ đó mở trực tiếp cây thực thi",
            "tương ứng chỉ bằng một liên kết.",
          ],
        },
      ],
    },
    {
      y: 582,
      h: 184,
      iconName: "trace",
      title: "Đường ống",
      title2: "Vết phân tán",
      sub: "(Distributed Traces)",
      color: C.traces,
      dark: C.tracesDark,
      bg: C.tracesBg,
      border: C.tracesBorder,
      arrowId: "arrAmber",
      cards: [
        {
          head: "Mở vết tự động ở chặng đầu",
          lines: [
            "Chỉ kích hoạt khi cấu hình theo vết",
            "được bật; tự động ghi nhận chặng",
            "xử lý HTTP gốc theo chuẩn quốc tế",
            "mà không gây tải nếu tính năng tắt.",
          ],
        },
        {
          head: "Truyền vết xuyên hàng đợi sự kiện",
          lines: [
            "Xác thực chặt định danh vết chuẩn",
            "W3C, không lưu dữ liệu thừa; lưu bền",
            "vững cùng giao dịch đặt vé rồi truyền",
            "qua Kafka sang dịch vụ tiêu thụ.",
          ],
          highlight: true,
        },
        {
          head: "Gom lô vết tối ưu băng thông",
          lines: [
            "Toàn bộ chặng xử lý ở dịch vụ gửi,",
            "bộ chuyển tiếp và dịch vụ nhận",
            "được đẩy về Grafana Alloy để gom lô",
            "tối đa 512 chặng hoặc mỗi 1 giây.",
          ],
        },
        {
          head: "Lưu vết bền vững chống tràn",
          lines: [
            "Jaeger v2 nhận vết qua giao thức",
            "chuẩn mở, kiểm soát hàng đợi tối đa",
            "1.024 mục để tránh tràn bộ nhớ và",
            "lưu bền vững cục bộ trong 7 ngày.",
          ],
        },
        {
          head: "Dựng cây thực thi đầu-cuối",
          lines: [
            "Tái hiện đầy đủ hành trình giao dịch",
            "qua 3 chặng (HTTP → Phát sự kiện",
            "→ Xử lý đích) giúp xác định chính",
            "xác dịch vụ hay truy vấn gây nghẽn.",
          ],
        },
      ],
    },
  ];

  for (const lane of lanes) {
    p.push(
      `<rect x="28" y="${lane.y}" width="${W - 56}" height="${lane.h}" rx="14" fill="${lane.bg}" fill-opacity="0.48" stroke="${lane.border}" stroke-width="1.1"/>`,
    );

    // Left Pillar Rail Card
    p.push(
      `<rect x="40" y="${lane.y + 14}" width="${leftRailW - 14}" height="${lane.h - 28}" rx="11" fill="${lane.color}" filter="url(#softShadow)"/>`,
    );
    p.push(
      `<circle cx="${40 + (leftRailW - 14) / 2}" cy="${lane.y + 52}" r="18" fill="#FFFFFF" fill-opacity="0.18"/>`,
    );
    p.push(icon(lane.iconName, 40 + (leftRailW - 14) / 2 - 10, lane.y + 42, "#FFFFFF"));
    p.push(
      `<text x="${40 + (leftRailW - 14) / 2}" y="${lane.y + 98}" text-anchor="middle" font-size="13" font-weight="700" fill="#FFFFFF">${esc(lane.title)}</text>`,
    );
    p.push(
      `<text x="${40 + (leftRailW - 14) / 2}" y="${lane.y + 117}" text-anchor="middle" font-size="14" font-weight="800" fill="#FFFFFF">${esc(lane.title2)}</text>`,
    );
    p.push(
      `<text x="${40 + (leftRailW - 14) / 2}" y="${lane.y + 140}" text-anchor="middle" font-size="10.2" fill="#FFFFFF" fill-opacity="0.9">${esc(lane.sub)}</text>`,
    );

    lane.cards.forEach((c, i) => {
      const cx = startX + i * (cardW + gapX);
      const cy = lane.y + 14;
      const ch = lane.h - 28;
      const cardStroke = c.highlight ? lane.color : lane.border;
      const strokeW = c.highlight ? "1.8" : "1.15";

      p.push(
        `<rect x="${cx}" y="${cy}" width="${cardW}" height="${ch}" rx="11" fill="${C.white}" stroke="${cardStroke}" stroke-width="${strokeW}" filter="url(#softShadow)"/>`,
      );
      if (c.highlight) {
        p.push(
          `<rect x="${cx}" y="${cy}" width="${cardW}" height="28" rx="10" fill="${lane.bg}"/>`,
        );
        p.push(`<rect x="${cx}" y="${cy + 18}" width="${cardW}" height="10" fill="${lane.bg}"/>`);
        p.push(
          `<line x1="${cx}" y1="${cy + 28}" x2="${cx + cardW}" y2="${cy + 28}" stroke="${lane.border}" stroke-width="0.9"/>`,
        );
        p.push(
          `<text x="${cx + 12}" y="${cy + 19}" font-size="11.2" font-weight="700" fill="${lane.dark}">${esc(c.head)}</text>`,
        );
        p.push(
          wrapText(cx + 12, cy + 49, c.lines, { size: 10.6, color: C.ink2, lineHeight: 17.5 }),
        );
      } else {
        p.push(
          `<rect x="${cx}" y="${cy}" width="4.5" height="${ch}" rx="2.2" fill="${lane.color}" fill-opacity="0.75"/>`,
        );
        p.push(
          `<text x="${cx + 14}" y="${cy + 24}" font-size="11.4" font-weight="700" fill="${lane.dark}">${esc(c.head)}</text>`,
        );
        p.push(
          `<line x1="${cx + 14}" y1="${cy + 33}" x2="${cx + cardW - 12}" y2="${cy + 33}" stroke="#E2E8F0" stroke-width="0.9"/>`,
        );
        p.push(
          wrapText(cx + 14, cy + 53, c.lines, { size: 10.6, color: C.ink2, lineHeight: 17.5 }),
        );
      }

      if (i < lane.cards.length - 1) {
        const ax1 = cx + cardW + 2;
        const ax2 = cx + cardW + gapX - 3;
        const ay = cy + ch / 2;
        p.push(
          `<line x1="${ax1}" y1="${ay}" x2="${ax2}" y2="${ay}" stroke="${lane.color}" stroke-width="2" marker-end="url(#${lane.arrowId})"/>`,
        );
      }
    });
  }

  // --- Bottom Unified Correlation Strip (3 evenly balanced step pills!) ---
  p.push(
    `<rect x="28" y="786" width="${W - 56}" height="74" rx="13" fill="url(#vizGrad)" stroke="${C.vizBorder}" stroke-width="1.4" filter="url(#softShadow)"/>`,
  );
  p.push(icon("grid", 44, 798, C.viz));
  p.push(
    `<text x="72" y="813" font-size="12.2" font-weight="700" fill="${C.vizDark}">Vòng khép kín điều tra sự cố trên Grafana (tương quan xuyên suốt bằng mã yêu cầu và mã vết chung):</text>`,
  );

  const chips = [
    {
      x: 44,
      w: 448,
      bg: C.white,
      border: C.metricsBorder,
      fg: C.metricsDark,
      text: "① Phát hiện tăng lỗi hoặc độ trễ trên biểu đồ Chỉ số",
    },
    {
      x: 540,
      w: 454,
      bg: C.white,
      border: C.logsBorder,
      fg: C.logsDark,
      text: "② Lọc dòng Nhật ký lỗi theo dịch vụ để lấy mã vết",
    },
    {
      x: 1042,
      w: 454,
      bg: C.white,
      border: C.tracesBorder,
      fg: C.tracesDark,
      text: "③ Mở cây Vết phân tán 3 chặng tìm đúng điểm nghẽn",
    },
  ];
  chips.forEach((ch, idx) => {
    p.push(
      `<rect x="${ch.x}" y="824" width="${ch.w}" height="28" rx="8" fill="${ch.bg}" stroke="${ch.border}" stroke-width="1.15"/>`,
    );
    p.push(
      `<text x="${ch.x + ch.w / 2}" y="842" text-anchor="middle" font-size="11.2" font-weight="600" fill="${ch.fg}">${esc(ch.text)}</text>`,
    );
    if (idx < chips.length - 1) {
      const midX = ch.x + ch.w + 24;
      p.push(
        `<line x1="${ch.x + ch.w + 6}" y1="838" x2="${midX + 14}" y2="838" stroke="${C.viz}" stroke-width="2" marker-end="url(#arrViolet)"/>`,
      );
    }
  });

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
    ["fig-2-obs-arch-modern", buildModernArch()],
    ["fig-3-obs-pipeline-modern", buildModernPipeline()],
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
