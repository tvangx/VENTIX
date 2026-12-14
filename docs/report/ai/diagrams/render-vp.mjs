/**
 * Dựng toàn bộ 7 sơ đồ UML của báo cáo AI theo phong cách Visual Paradigm Classic Blue (300 DPI).
 * Không phụ thuộc thư viện ngoài: sinh SVG chuẩn tọa độ và kết xuất PNG bằng Chrome/Edge headless.
 * Dùng: node docs/report/ai/diagrams/render-vp.mjs
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const IMG_DIR = resolve(HERE, "../images");
const TMP_DIR = resolve(HERE, "../../../../.tmp-report-vp");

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
    <marker id="arrowSolid" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 1 L 9 5 L 1 9 Z" fill="#2C5E91" stroke="#2C5E91" stroke-width="0.8"/>
    </marker>
    <marker id="arrowInherit" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse">
      <path d="M 1 1 L 11 6 L 1 11 Z" fill="#FFFFFF" stroke="#2C5E91" stroke-width="1.4"/>
    </marker>
  </defs>
  <rect width="${w}" height="${h}" fill="#FFFFFF"/>
  ${body}
</svg>`;
}

function linesText(cx, cy, lines, opts = {}) {
  const {
    size = 12,
    weight = "normal",
    color = "#1A202C",
    lineHeight = 16,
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
  return `<rect x="${(cx - approxW / 2).toFixed(1)}" y="${(cy - h / 2).toFixed(1)}" width="${approxW.toFixed(1)}" height="${h}" rx="2" fill="#FFFFFF" fill-opacity="0.94"/>
<text x="${cx}" y="${(cy + size * 0.35).toFixed(1)}" text-anchor="middle" font-size="${size}" font-weight="${weight}" font-style="${style}" fill="${color}">${esc(text)}</text>`;
}

function vpActor(cx, cy, lines) {
  return `<g>
  <circle cx="${cx}" cy="${cy - 24}" r="11" fill="url(#vpBlue)" stroke="#2C5E91" stroke-width="1.6" filter="url(#vpShadow)"/>
  <line x1="${cx}" y1="${cy - 13}" x2="${cx}" y2="${cy + 13}" stroke="#2C5E91" stroke-width="1.7"/>
  <line x1="${cx - 17}" y1="${cy - 4}" x2="${cx + 17}" y2="${cy - 4}" stroke="#2C5E91" stroke-width="1.7" stroke-linecap="round"/>
  <line x1="${cx}" y1="${cy + 13}" x2="${cx - 13}" y2="${cy + 31}" stroke="#2C5E91" stroke-width="1.7" stroke-linecap="round"/>
  <line x1="${cx}" y1="${cy + 13}" x2="${cx + 13}" y2="${cy + 31}" stroke="#2C5E91" stroke-width="1.7" stroke-linecap="round"/>
  ${linesText(cx, cy + 46 + (lines.length - 1) * 7, lines, { size: 12, weight: "600", lineHeight: 15 })}
</g>`;
}

function vpUseCase(cx, cy, rx, ry, lines) {
  return `<g>
  <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#vpBlue)" stroke="#2C5E91" stroke-width="1.35" filter="url(#vpShadow)"/>
  ${linesText(cx, cy, lines, { size: 11.5, lineHeight: 15 })}
</g>`;
}

function vpActivity(x, y, w, h, lines, fill = "url(#vpBlue)", stroke = "#2C5E91") {
  return `<g>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="1.35" filter="url(#vpShadow)"/>
  ${linesText(x + w / 2, y + h / 2, lines, { size: 11.5, lineHeight: 16 })}
</g>`;
}

function vpDecision(cx, cy, rx, ry, lines) {
  const pts = `${cx},${cy - ry} ${cx + rx},${cy} ${cx},${cy + ry} ${cx - rx},${cy}`;
  return `<g>
  <polygon points="${pts}" fill="url(#vpGold)" stroke="#8F6B20" stroke-width="1.4" filter="url(#vpShadow)"/>
  ${linesText(cx, cy, lines, { size: 11, weight: "600", color: "#533F0A", lineHeight: 14 })}
</g>`;
}

function vpComponent(x, y, w, h, lines, fill = "url(#vpBlue)", stroke = "#2C5E91") {
  const ix = x + w - 20;
  const iy = y + 7;
  return `<g>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="1.3" filter="url(#vpShadow)"/>
  <g stroke="${stroke}" stroke-width="1" fill="#FFFFFF">
    <rect x="${ix}" y="${iy}" width="12" height="14"/>
    <rect x="${ix - 4}" y="${iy + 2.5}" width="7" height="3.2"/>
    <rect x="${ix - 4}" y="${iy + 8.3}" width="7" height="3.2"/>
  </g>
  ${linesText(x + w / 2 - 4, y + h / 2 + 2, lines, { size: 11, lineHeight: 15 })}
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
  const ry = 10;
  const cx = x + rx;
  return `<g filter="url(#vpShadow)">
  <path d="M ${x},${y + ry} L ${x},${y + h - ry} A ${rx},${ry} 0 0 0 ${x + w},${y + h - ry} L ${x + w},${y + ry} Z" fill="${fill}" stroke="${stroke}" stroke-width="1.3"/>
  <ellipse cx="${cx}" cy="${y + ry}" rx="${rx}" ry="${ry}" fill="#E4F0FC" stroke="${stroke}" stroke-width="1.3"/>
  ${linesText(cx, y + h / 2 + 5, lines, { size: 11, lineHeight: 14.5 })}
</g>`;
}

function vpFrame(x, y, w, h, op, guard, bg = "rgba(244,249,255,0.45)", guardX = null) {
  const tabW = Math.max(46, op.length * 9 + 20);
  const tabH = 20;
  const gx = guardX ?? x + tabW + 8;
  return `<g>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg}" stroke="#2C5E91" stroke-width="1.2"/>
  <polygon points="${x},${y} ${x + tabW},${y} ${x + tabW},${y + tabH - 6} ${x + tabW - 7},${y + tabH} ${x},${y + tabH}" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.2"/>
  <text x="${x + 8}" y="${y + 14}" font-size="11" font-weight="700" fill="#1E3A5F">${esc(op)}</text>
  ${guard ? `<text x="${gx}" y="${y + 14}" font-size="11" font-weight="700" fill="#1A202C" paint-order="stroke" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round">[${esc(guard)}]</text>` : ""}
</g>`;
}

/* ============================================================================
 * 1. Hình 1.7 — Activity Diagram: Quy trình tính điểm gợi ý lai (Visual Paradigm)
 * ============================================================================ */
function buildFig17() {
  const W = 1120;
  const H = 845;
  const cols = [215, 560, 905];
  const cw = 310;
  const p = [];

  // Start node + Fork bar
  p.push(`<circle cx="560" cy="24" r="9" fill="#1A202C"/>`);
  p.push(
    `<line x1="560" y1="33" x2="560" y2="56" stroke="#2C5E91" stroke-width="1.5" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(`<rect x="65" y="57" width="990" height="5" rx="2" fill="#1A202C"/>`);

  const branches = [
    [
      {
        y: 88,
        h: 64,
        lines: ["Thông tin sự kiện, vật phẩm", "(tên, địa điểm, thể loại, nghệ sĩ, mô tả)"],
      },
      {
        y: 180,
        h: 98,
        lines: [
          "Chuẩn hóa Unicode NFC, chữ thường,",
          "tách âm tiết (unigram + bigram),",
          "TF-IDF (sublinear TF + smoothed IDF + L2)",
          "và vector nhúng 768 chiều (gemini-embedding-2)",
        ],
      },
      {
        y: 306,
        h: 78,
        lines: [
          "Tính độ tương đồng nội dung",
          "content = 0,5·cos_TFIDF + 0,5·cos_embed",
          "(thiếu vector nhúng thì chỉ dùng TF-IDF)",
        ],
      },
    ],
    [
      { y: 88, h: 64, lines: ["Lịch sử đơn hàng đã xác nhận", "(OrderConfirmed qua Kafka Inbox)"] },
      {
        y: 180,
        h: 98,
        lines: ["Đếm người dùng phân biệt mua chung", "từng cặp đối tượng (n_ab, n_a, n_b)"],
      },
      { y: 306, h: 78, lines: ["Tính điểm đồng mua Ochiai", "cooccur = n_ab / sqrt(n_a · n_b)"] },
    ],
    [
      {
        y: 88,
        h: 64,
        lines: ["Tương tác trong cửa sổ 30 ngày", "(PURCHASE = 3, CLICK = 2, VIEW = 1)"],
      },
      {
        y: 180,
        h: 98,
        lines: ["Tính độ thịnh hành suy giảm", "theo thời gian với chu kỳ bán rã 72 giờ"],
      },
      {
        y: 306,
        h: 78,
        lines: ["Chuẩn hóa về đoạn [0, 1]", "theo giá trị lớn nhất trong danh mục"],
      },
    ],
  ];

  branches.forEach((steps, idx) => {
    const cx = cols[idx];
    p.push(
      `<line x1="${cx}" y1="62" x2="${cx}" y2="${steps[0].y - 1}" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
    );
    steps.forEach((s, i) => {
      p.push(vpActivity(cx - cw / 2, s.y, cw, s.h, s.lines));
      const nextY = i < steps.length - 1 ? steps[i + 1].y - 1 : 413;
      p.push(
        `<line x1="${cx}" y1="${s.y + s.h}" x2="${cx}" y2="${nextY}" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
      );
    });
  });

  // Join bar
  p.push(`<rect x="65" y="414" width="990" height="5" rx="2" fill="#1A202C"/>`);
  p.push(
    `<line x1="560" y1="419" x2="560" y2="447" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );

  const tail = [
    {
      y: 448,
      h: 70,
      lines: [
        "Tổ hợp điểm gợi ý lai",
        "score = α·content + β·cooccur + γ·popularity",
        "(mặc định α = 0,6; β = 0,3; γ = 0,1)",
      ],
    },
    {
      y: 544,
      h: 58,
      lines: [
        "Lọc sự kiện ẩn, đã hủy, đã bắt đầu hoặc hết đợt bán cuối;",
        "ưu tiên vật phẩm còn tồn kho",
      ],
    },
    {
      y: 628,
      h: 66,
      lines: [
        "Suy luận 8 thể loại (luật từ khóa + tâm cụm vector nhúng)",
        "và lưu tối đa 20 hàng xóm cao điểm nhất vào item_neighbors (600 giây)",
      ],
    },
    {
      y: 720,
      h: 58,
      lines: [
        "API gợi ý đọc trực tiếp kết quả tính sẵn",
        "(dự phòng cold start: thể loại ưa thích → thịnh hành → sắp diễn ra)",
      ],
    },
  ];

  tail.forEach((s, i) => {
    p.push(vpActivity(250, s.y, 620, s.h, s.lines));
    const nextY = i < tail.length - 1 ? tail[i + 1].y - 1 : 803;
    p.push(
      `<line x1="560" y1="${s.y + s.h}" x2="560" y2="${nextY}" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
    );
  });

  // Activity Final node
  p.push(`<circle cx="560" cy="818" r="13" fill="#FFFFFF" stroke="#1A202C" stroke-width="1.8"/>`);
  p.push(`<circle cx="560" cy="818" r="8" fill="#1A202C"/>`);

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 2. Hình 1.8 — Activity Diagram: Tìm kiếm sự kiện bằng ngôn ngữ tự nhiên
 * ============================================================================ */
function buildFig18() {
  const W = 1080;
  const H = 780;
  const cx = 370;
  const fx = 865;
  const p = [];

  p.push(`<circle cx="${cx}" cy="24" r="9" fill="#1A202C"/>`);
  p.push(
    `<line x1="${cx}" y1="33" x2="${cx}" y2="54" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );

  p.push(
    vpActivity(105, 55, 530, 52, [
      "Nhập câu tìm kiếm tiếng Việt tự nhiên",
      "(1–200 ký tự, có thể kèm ngày, khoảng giá, thể loại hoặc không dấu)",
    ]),
  );
  p.push(
    `<line x1="${cx}" y1="107" x2="${cx}" y2="128" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );

  p.push(
    vpActivity(105, 129, 530, 50, [
      "Lọc ký tự điều khiển, che PII (maskPii)",
      "và vô hiệu hóa ký tự thẻ phân cách (<query>)",
    ]),
  );
  p.push(
    `<line x1="${cx}" y1="179" x2="${cx}" y2="200" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );

  p.push(
    vpActivity(105, 201, 530, 54, [
      "Gọi Gemini API (search-parse.v1, temperature = 0)",
      "kèm ngày hiện tại (UTC+7) và danh sách 8 thể loại chuẩn",
    ]),
  );
  p.push(
    `<line x1="${cx}" y1="255" x2="${cx}" y2="278" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );

  // Decision 1
  p.push(vpDecision(cx, 316, 130, 37, ["LLM phản hồi OK và", "JSON hợp lệ?"]));

  // Decision 1 -> No (right to fallback)
  p.push(
    `<path d="M ${cx + 130},316 L ${fx},316 L ${fx},422" fill="none" stroke="#8F6B20" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(
    labelPill(685, 304, "[Không / timeout 8s / 429 / CB]", {
      size: 10.5,
      color: "#744210",
      weight: "600",
    }),
  );

  // Decision 1 -> Yes
  p.push(
    `<line x1="${cx}" y1="353" x2="${cx}" y2="380" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(cx + 26, 366, "[Có]", { size: 10.5, color: "#2C5E91", weight: "600" }));

  // Validation box
  p.push(
    vpActivity(80, 381, 580, 96, [
      "Xác thực lược đồ zod.strict() và hậu kiểm 4 điều kiện chống bịa:",
      "• category thuộc đúng 8 thể loại trong bảng categories",
      "• q là chuỗi con không dấu của câu truy vấn gốc (UNGROUNDED_KEYWORD)",
      "• ngày tồn tại trên lịch dương; khoảng ngày và khoảng giá không đảo ngược",
    ]),
  );
  p.push(
    `<line x1="${cx}" y1="477" x2="${cx}" y2="499" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );

  // Decision 2
  p.push(vpDecision(cx, 533, 110, 33, ["Đạt hậu kiểm?"]));

  // Decision 2 -> No -> Fallback
  p.push(
    `<path d="M ${cx + 110},533 L ${fx},533 L ${fx},507" fill="none" stroke="#8F6B20" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(
    labelPill(615, 521, "[Không — trượt hậu kiểm]", {
      size: 10.5,
      color: "#744210",
      weight: "600",
    }),
  );

  // Fallback box (right)
  p.push(
    vpActivity(
      695,
      423,
      340,
      83,
      [
        "Hạ cấp về tìm kiếm từ khóa dự phòng",
        "keywordFilters() (suy luận thể loại",
        "theo luật từ khóa AI-03, mode = KEYWORD)",
      ],
      "url(#vpGold)",
      "#8F6B20",
    ),
  );

  // Decision 2 -> Yes -> Keep LLM filters
  p.push(
    `<line x1="${cx}" y1="566" x2="${cx}" y2="590" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(cx + 26, 578, "[Có]", { size: 10.5, color: "#2C5E91", weight: "600" }));
  p.push(vpActivity(180, 591, 380, 44, ["Giữ bộ lọc có cấu trúc (mode = LLM)"]));

  // Merge both into catalog query
  p.push(
    `<line x1="${cx}" y1="635" x2="${cx}" y2="660" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(
    `<path d="M 1035,464 L 1052,464 L 1052,688 L 936,688" fill="none" stroke="#8F6B20" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );

  p.push(
    vpActivity(105, 661, 830, 56, [
      "Gọi GET /api/event/v1/events qua Kong (sắp theo start_at; nếu có category thì giao tập thể loại trên ai_db)",
      "Trả danh sách sự kiện, bộ lọc đã tách và mode (không lưu và không ghi log câu tìm kiếm)",
    ]),
  );

  p.push(
    `<line x1="520" y1="717" x2="520" y2="739" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(`<circle cx="520" cy="754" r="13" fill="#FFFFFF" stroke="#1A202C" stroke-width="1.8"/>`);
  p.push(`<circle cx="520" cy="754" r="8" fill="#1A202C"/>`);

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 3. Hình 2.1 — Use Case Diagram chuẩn Visual Paradigm (không còn sales-summary)
 * ============================================================================ */
function buildFig21() {
  const W = 1280;
  const H = 820;
  const p = [];

  // System boundary (Visual Paradigm rectangular subject frame)
  p.push(
    `<rect x="210" y="20" width="860" height="780" rx="2" fill="#FFFFFF" stroke="#2C5E91" stroke-width="1.6"/>`,
  );
  p.push(
    `<rect x="210" y="20" width="860" height="30" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.6"/>`,
  );
  p.push(
    `<text x="640" y="40" text-anchor="middle" font-size="13" font-weight="700" fill="#1E3A5F">Phân hệ Trí tuệ nhân tạo — VENTIX (services/ai)</text>`,
  );

  // 3 Package frames inside system boundary
  p.push(vpPackage(232, 66, 816, 286, "UC-06: Khám phá, tìm kiếm & gợi ý", "#FAFCFF", 260));
  p.push(vpPackage(232, 368, 816, 294, "UC-16: Trợ lý hỏi đáp RAG", "#FAFCFF", 230));
  p.push(vpPackage(232, 678, 816, 106, "Mở rộng cho Ban tổ chức", "#FAFCFF", 220));

  // Actors
  p.push(vpActor(92, 235, ["Khách vãng lai"]));
  p.push(vpActor(92, 515, ["Người dùng", "(USER)"]));
  p.push(vpActor(1182, 608, ["Quản trị viên", "(ADMIN)"]));
  p.push(vpActor(1182, 740, ["Ban tổ chức", "(ORGANIZER)"]));

  // Generalization: User --|> Guest
  p.push(
    `<line x1="92" y1="478" x2="92" y2="296" stroke="#2C5E91" stroke-width="1.5" marker-end="url(#arrowInherit)"/>`,
  );

  // Use cases — UC-06
  const ucSim = { cx: 445, cy: 126, rx: 168, ry: 26 };
  const ucSearch = { cx: 445, cy: 190, rx: 168, ry: 26 };
  const ucMerch = { cx: 445, cy: 254, rx: 168, ry: 26 };
  const ucMe = { cx: 445, cy: 316, rx: 168, ry: 26 };
  const ucInter = { cx: 855, cy: 218, rx: 158, ry: 28 };

  // Use cases — UC-16 (UC_Sup ngang hàng UC_ChatPub để <<extend>> đi thẳng ngang, không cắt <<include>>)
  const ucChatPub = { cx: 445, cy: 426, rx: 168, ry: 26 };
  const ucChatPers = { cx: 445, cy: 492, rx: 168, ry: 26 };
  const ucFb = { cx: 445, cy: 558, rx: 168, ry: 26 };
  const ucKb = { cx: 445, cy: 622, rx: 168, ry: 26 };
  const ucSup = { cx: 855, cy: 426, rx: 162, ry: 27 };
  const ucRoute = { cx: 855, cy: 516, rx: 162, ry: 28 };

  // Use case — Organizer
  const ucDraft = { cx: 640, cy: 740, rx: 220, ry: 27 };

  // Associations — Guest (clean straight/routed lines, zero border mess)
  const assoc = (d) => `<path d="${d}" fill="none" stroke="#2C5E91" stroke-width="1.35"/>`;
  p.push(assoc(`M 118,220 L ${ucSim.cx - ucSim.rx},${ucSim.cy}`));
  p.push(assoc(`M 118,228 L ${ucSearch.cx - ucSearch.rx},${ucSearch.cy}`));
  p.push(assoc(`M 118,238 L ${ucMerch.cx - ucMerch.rx},${ucMerch.cy}`));
  // Route Guest -> UC_ChatPub cleanly between actors & boundary without crossing User
  p.push(assoc(`M 118,250 L 166,250 L 166,426 L ${ucChatPub.cx - ucChatPub.rx},${ucChatPub.cy}`));

  // Associations — User (clean corridor at x=188)
  p.push(assoc(`M 118,496 L 188,496 L 188,316 L ${ucMe.cx - ucMe.rx},${ucMe.cy}`));
  p.push(assoc(`M 118,512 L ${ucChatPers.cx - ucChatPers.rx},${ucChatPers.cy}`));
  p.push(assoc(`M 118,526 L ${ucFb.cx - ucFb.rx},${ucFb.cy}`));

  // Associations — Admin & Organizer (right side, zero crossings)
  p.push(assoc(`M 1156,622 L ${ucKb.cx + ucKb.rx},${ucKb.cy}`));
  p.push(
    assoc(`M 1156,635 L 1098,635 L 1098,728 L ${ucDraft.cx + ucDraft.rx - 4},${ucDraft.cy - 10}`),
  );
  p.push(assoc(`M 1156,740 L ${ucDraft.cx + ucDraft.rx},${ucDraft.cy}`));

  // <<include>> & <<extend>> dashed arrows
  const dep = (x1, y1, x2, y2, label, lx, ly) =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#2C5E91" stroke-width="1.25" stroke-dasharray="6,4" marker-end="url(#arrowOpen)"/>
${labelPill(lx, ly, label, { size: 10.5, style: "italic" })}`;

  p.push(
    dep(
      ucSim.cx + ucSim.rx,
      ucSim.cy + 4,
      ucInter.cx - ucInter.rx + 8,
      ucInter.cy - 16,
      "«include»",
      662,
      162,
    ),
  );
  p.push(
    dep(
      ucMe.cx + ucMe.rx,
      ucMe.cy - 4,
      ucInter.cx - ucInter.rx + 8,
      ucInter.cy + 16,
      "«include»",
      662,
      278,
    ),
  );
  p.push(
    dep(
      ucSup.cx - ucSup.rx,
      ucSup.cy,
      ucChatPub.cx + ucChatPub.rx,
      ucChatPub.cy,
      "«extend»",
      654,
      414,
    ),
  );
  p.push(
    dep(
      ucChatPub.cx + ucChatPub.rx - 14,
      ucChatPub.cy + 16,
      ucRoute.cx - ucRoute.rx + 8,
      ucRoute.cy - 14,
      "«include»",
      672,
      466,
    ),
  );
  p.push(
    dep(
      ucChatPers.cx + ucChatPers.rx,
      ucChatPers.cy + 6,
      ucRoute.cx - ucRoute.rx + 2,
      ucRoute.cy + 8,
      "«include»",
      654,
      518,
    ),
  );

  // Draw all use case ovals on top of lines
  p.push(
    vpUseCase(ucSim.cx, ucSim.cy, ucSim.rx, ucSim.ry, [
      "Xem gợi ý sự kiện tương tự",
      "và sự kiện thịnh hành",
    ]),
  );
  p.push(
    vpUseCase(ucSearch.cx, ucSearch.cy, ucSearch.rx, ucSearch.ry, [
      "Lọc theo 8 thể loại",
      "và tìm kiếm ngôn ngữ tự nhiên",
    ]),
  );
  p.push(
    vpUseCase(ucMerch.cx, ucMerch.cy, ucMerch.rx, ucMerch.ry, [
      "Nhận gợi ý vật phẩm",
      "liên quan (ưu tiên còn hàng)",
    ]),
  );
  p.push(
    vpUseCase(ucMe.cx, ucMe.cy, ucMe.rx, ucMe.ry, [
      "Nhận gợi ý cá nhân hóa",
      "(Dành cho bạn + lý do)",
    ]),
  );
  p.push(
    vpUseCase(ucInter.cx, ucInter.cy, ucInter.rx, ucInter.ry, [
      "Ghi nhận hành vi",
      "xem / nhấp (VIEW/CLICK)",
    ]),
  );

  p.push(
    vpUseCase(ucChatPub.cx, ucChatPub.cy, ucChatPub.rx, ucChatPub.ry, [
      "Hỏi đáp chính sách",
      "và thông tin sự kiện",
    ]),
  );
  p.push(
    vpUseCase(ucChatPers.cx, ucChatPers.cy, ucChatPers.rx, ucChatPers.ry, [
      "Tra cứu vé và đơn hàng",
      "cá nhân (công cụ chỉ đọc)",
    ]),
  );
  p.push(
    vpUseCase(ucFb.cx, ucFb.cy, ucFb.rx, ucFb.ry, ["Chấm phản hồi", "(hài lòng / không hài lòng)"]),
  );
  p.push(
    vpUseCase(ucKb.cx, ucKb.cy, ucKb.rx, ucKb.ry, [
      "Quản lý kho tri thức",
      "và lập lại chỉ mục vector",
    ]),
  );
  p.push(
    vpUseCase(ucRoute.cx, ucRoute.cy, ucRoute.rx, ucRoute.ry, [
      "Phân tích ý định 2 tầng",
      "và che PII / chống injection",
    ]),
  );
  p.push(
    vpUseCase(ucSup.cx, ucSup.cy, ucSup.rx, ucSup.ry, ["Chuyển hướng hỗ trợ", "khi thiếu căn cứ"]),
  );

  p.push(
    vpUseCase(ucDraft.cx, ucDraft.cy, ucDraft.rx, ucDraft.ry, [
      "Tạo bản nháp mô tả sự kiện",
      "từ prompt tự do bằng AI",
    ]),
  );

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * Helpers cho Sequence Diagrams kiểu Visual Paradigm
 * ============================================================================ */
function seqLifelineBox(cx, y, w, h, lines) {
  return `<g>
  <rect x="${cx - w / 2}" y="${y}" width="${w}" height="${h}" rx="2" fill="url(#vpBlue)" stroke="#2C5E91" stroke-width="1.3" filter="url(#vpShadow)"/>
  ${linesText(cx, y + h / 2, lines, { size: 11, weight: "600", lineHeight: 14 })}
</g>`;
}

function seqDbHeader(cx, y, lines) {
  return `<g>
  ${vpDbCylinder(cx - 34, y, 68, 44, [])}
  ${linesText(cx, y + 58, lines, { size: 10.5, weight: "600", lineHeight: 13 })}
</g>`;
}

function seqAct(cx, y1, y2) {
  return `<rect x="${cx - 5}" y="${y1}" width="10" height="${y2 - y1}" fill="#EBF4FD" stroke="#2C5E91" stroke-width="1.15"/>`;
}

function seqMsg(x1, x2, y, text, opts = {}) {
  const { dashed = false, labelX, offsetY = -7 } = opts;
  const dir = x2 >= x1 ? 1 : -1;
  const sx = x1 + dir * 5;
  const ex = x2 - dir * 6;
  const lx = labelX ?? (x1 + x2) / 2;
  const marker = dashed ? "url(#arrowOpen)" : "url(#arrowSolid)";
  const dash = dashed ? ' stroke-dasharray="6,4"' : "";
  const lines = Array.isArray(text) ? text : [text];
  const textY = y + offsetY - (lines.length - 1) * 13;
  return `<line x1="${sx}" y1="${y}" x2="${ex}" y2="${y}" stroke="#2C5E91" stroke-width="1.3"${dash} marker-end="${marker}"/>
${lines
  .map(
    (l, i) =>
      `<text x="${lx}" y="${textY + i * 13}" text-anchor="middle" font-size="10.5" fill="#1A202C" paint-order="stroke" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round">${esc(l)}</text>`,
  )
  .join("\n")}`;
}

function seqSelf(cx, y, text, h = 24) {
  const lines = Array.isArray(text) ? text : [text];
  return `<path d="M ${cx + 5},${y} L ${cx + 38},${y} L ${cx + 38},${y + h} L ${cx + 6},${y + h}" fill="none" stroke="#2C5E91" stroke-width="1.3" marker-end="url(#arrowSolid)"/>
${lines
  .map(
    (l, i) =>
      `<text x="${cx + 44}" y="${y + 11 + i * 13}" text-anchor="start" font-size="10.5" fill="#1A202C" paint-order="stroke" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round">${esc(l)}</text>`,
  )
  .join("\n")}`;
}

function seqGuard(x, y, text, size = 11) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="700" fill="#1A202C" paint-order="stroke" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round">[${esc(text)}]</text>`;
}

function seqDivider(W, y, title) {
  return `<line x1="22" y1="${y - 2}" x2="${W - 22}" y2="${y - 2}" stroke="#2C5E91" stroke-width="1"/>
<line x1="22" y1="${y + 2}" x2="${W - 22}" y2="${y + 2}" stroke="#2C5E91" stroke-width="1"/>
<rect x="${W / 2 - 225}" y="${y - 12}" width="450" height="24" rx="2" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.2"/>
<text x="${W / 2}" y="${y + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#1E3A5F">${esc(title)}</text>`;
}

/* ============================================================================
 * 4. Hình 2.2 — Sequence Diagram: Kafka Inbox & Gợi ý cá nhân hóa (Visual Paradigm)
 * ============================================================================ */
function buildFig22() {
  const W = 1420;
  const H = 900;
  const X = {
    user: 72,
    web: 215,
    kong: 395,
    kafka: 535,
    ingest: 705,
    catalog: 895,
    reco: 1065,
    db: 1335,
  };
  const botY = 800;
  const p = [];

  // Lifelines (bắt đầu sát đáy từng hộp tiêu đề)
  const starts = {
    user: 96,
    web: 64,
    kong: 64,
    kafka: 64,
    ingest: 64,
    catalog: 64,
    reco: 64,
    db: 86,
  };
  for (const [k, x] of Object.entries(X)) {
    p.push(
      `<line x1="${x}" y1="${starts[k]}" x2="${x}" y2="${botY}" stroke="#2C5E91" stroke-width="1.15" stroke-dasharray="5,4"/>`,
    );
  }

  // Top headers
  p.push(vpActor(X.user, 45, ["Người dùng"]));
  p.push(seqLifelineBox(X.web, 22, 102, 42, ["apps/web"]));
  p.push(seqLifelineBox(X.kong, 22, 108, 42, ["Kong", "(/api/ai)"]));
  p.push(seqLifelineBox(X.kafka, 22, 92, 42, ["Kafka"]));
  p.push(seqLifelineBox(X.ingest, 22, 126, 42, ["IngestService", "(Inbox)"]));
  p.push(seqLifelineBox(X.catalog, 22, 110, 42, ["Catalog", "REST"]));
  p.push(seqLifelineBox(X.reco, 22, 134, 42, ["Recommend", "Service / Job"]));
  p.push(seqDbHeader(X.db, 16, ["ai_db (pgvector)"]));

  // Divider 1
  p.push(seqDivider(W, 116, "Nhánh 1: Đồng bộ dữ liệu qua Kafka Inbox"));

  // Alt frame (Branch 1) — bắt đầu hẳn bên trái thanh kích hoạt IngestService
  p.push(vpFrame(605, 222, 765, 204, "alt", "Đã xử lý trước đó", "rgba(244,249,255,0.45)", 722));
  p.push(
    `<line x1="605" y1="278" x2="1370" y2="278" stroke="#2C5E91" stroke-width="1" stroke-dasharray="5,4"/>`,
  );
  p.push(seqGuard(722, 294, "Thông điệp mới"));

  // Activation bars (Branch 1)
  p.push(seqAct(X.ingest, 158, 418));
  p.push(seqAct(X.db, 200, 268));
  p.push(seqAct(X.catalog, 318, 360));
  p.push(seqAct(X.db, 392, 414));

  // Messages (Branch 1)
  p.push(
    seqMsg(X.kafka, X.ingest, 164, ["1: EventApproved / EventUpdated /", "OrderConfirmed"], {
      dashed: true,
      offsetY: -6,
    }),
  );
  p.push(seqMsg(X.ingest, X.db, 204, "2: BEGIN TX + INSERT processed_events (idempotent)"));
  p.push(seqMsg(X.db, X.ingest, 262, "3: Trùng khóa → bỏ qua", { dashed: true }));
  p.push(seqMsg(X.ingest, X.catalog, 322, "4: GET /events/:id & /products?event_id="));
  p.push(seqMsg(X.catalog, X.ingest, 358, "5: Tiêu đề, mô tả, địa điểm, merch", { dashed: true }));
  p.push(
    seqMsg(
      X.ingest,
      X.db,
      400,
      "6: UPSERT items (kiểm source_version) / INSERT interactions + COMMIT",
    ),
  );

  // Periodic background note
  p.push(
    `<rect x="540" y="440" width="380" height="22" rx="2" fill="url(#vpGold)" stroke="#8F6B20" stroke-width="1"/>`,
  );
  p.push(
    `<text x="730" y="455" text-anchor="middle" font-size="10.5" font-style="italic" fill="#533F0A">RecommendJob chạy nền mỗi 600 giây (khóa advisory)</text>`,
  );
  p.push(seqAct(X.reco, 474, 508));
  p.push(seqAct(X.db, 480, 504));
  p.push(
    seqMsg(
      X.reco,
      X.db,
      494,
      ["7: Tính TF-IDF/embedding, Ochiai, bán rã 72h", "→ lưu top-20 vào item_neighbors"],
      { labelX: 1200, offsetY: -6 },
    ),
  );

  // Divider 2
  p.push(seqDivider(W, 534, "Nhánh 2: Phục vụ gợi ý cá nhân hóa (GET /v1/recommendations/me)"));

  // Activation bars (Branch 2)
  p.push(seqAct(X.web, 566, 778));
  p.push(seqAct(X.kong, 598, 750));
  p.push(seqAct(X.reco, 622, 730));
  p.push(seqAct(X.db, 662, 692));

  // Messages (Branch 2)
  p.push(seqMsg(X.user, X.web, 570, '8: Mở mục "Dành cho bạn"'));
  p.push(
    seqMsg(X.web, X.kong, 602, ["9: GET /api/ai/v1/", "recommendations/me (JWT)"], { offsetY: -6 }),
  );
  p.push(seqMsg(X.kong, X.reco, 626, "10: Chuyển tiếp yêu cầu (kiểm AI_ENABLED)", { labelX: 730 }));
  p.push(seqSelf(X.reco, 632, "11: Xác thực JWT → lấy user_id", 18));
  p.push(
    seqMsg(X.reco, X.db, 666, "12: Đọc 20 sự kiện gần nhất + nối item_neighbors", { labelX: 1200 }),
  );
  p.push(
    seqMsg(X.db, X.reco, 690, "13: Ứng viên kèm content_score, cooccur_score", {
      dashed: true,
      labelX: 1200,
    }),
  );
  p.push(
    seqSelf(
      X.reco,
      696,
      ["14: Lọc ẩn/hủy/đóng bán; chọn lý do", "(SIMILAR_TO / ALSO_BOUGHT ≥ 3)"],
      20,
    ),
  );
  p.push(
    seqMsg(X.reco, X.kong, 728, "15: 200 OK (Cache-Control: private, no-store)", {
      dashed: true,
      labelX: 730,
    }),
  );
  p.push(seqMsg(X.kong, X.web, 752, "16: Danh sách gợi ý + lý do", { dashed: true }));
  p.push(seqMsg(X.web, X.user, 776, "17: Hiển thị danh sách", { dashed: true }));

  // Bottom headers
  p.push(vpActor(X.user, 836, ["Người dùng"]));
  p.push(seqLifelineBox(X.web, 806, 102, 42, ["apps/web"]));
  p.push(seqLifelineBox(X.kong, 806, 108, 42, ["Kong", "(/api/ai)"]));
  p.push(seqLifelineBox(X.kafka, 806, 92, 42, ["Kafka"]));
  p.push(seqLifelineBox(X.ingest, 806, 126, 42, ["IngestService", "(Inbox)"]));
  p.push(seqLifelineBox(X.catalog, 806, 110, 42, ["Catalog", "REST"]));
  p.push(seqLifelineBox(X.reco, 806, 134, 42, ["Recommend", "Service / Job"]));
  p.push(seqDbHeader(X.db, 802, ["ai_db (pgvector)"]));

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 5. Hình 2.3 — Sequence Diagram: Trợ lý RAG 2 tầng (Visual Paradigm)
 * ============================================================================ */
function buildFig23() {
  const W = 1420;
  const H = 1280;
  const X = {
    user: 72,
    web: 235,
    kong: 390,
    chat: 565,
    kb: 775,
    core: 965,
    llm: 1145,
    db: 1325,
  };
  const botY = 1158;
  const p = [];

  const starts = { user: 102, web: 66, kong: 66, chat: 66, kb: 66, core: 66, llm: 66, db: 86 };
  for (const [k, x] of Object.entries(X)) {
    p.push(
      `<line x1="${x}" y1="${starts[k]}" x2="${x}" y2="${botY}" stroke="#2C5E91" stroke-width="1.15" stroke-dasharray="5,4"/>`,
    );
  }

  // Top headers
  p.push(vpActor(X.user, 45, ["Người dùng /", "Khách"]));
  p.push(seqLifelineBox(X.web, 22, 118, 44, ["ChatWidget", "(apps/web)"]));
  p.push(seqLifelineBox(X.kong, 22, 108, 44, ["Kong", "(20/phút)"]));
  p.push(seqLifelineBox(X.chat, 22, 128, 44, ["ChatService", "& Guardrail"]));
  p.push(seqLifelineBox(X.kb, 22, 126, 44, ["KbRetriever", "(RRF k = 60)"]));
  p.push(seqLifelineBox(X.core, 22, 142, 44, ["Catalog / Booking", "/ Ticket REST"]));
  p.push(seqLifelineBox(X.llm, 22, 124, 44, ["Gemini API", "(Executor)"]));
  p.push(seqDbHeader(X.db, 16, ["ai_db"]));

  // Outer alt: Injection check (khung mở rộng sang trái của ChatWidget để thanh kích hoạt không đè nhãn)
  p.push(vpFrame(126, 254, 1266, 882, "alt", "Nghi ngờ injection", "rgba(244,249,255,0.45)", 250));
  p.push(
    `<line x1="126" y1="308" x2="1392" y2="308" stroke="#2C5E91" stroke-width="1" stroke-dasharray="5,4"/>`,
  );
  p.push(seqGuard(250, 324, "Hợp lệ"));

  // Nested alt: Personal intent tier 1
  p.push(
    vpFrame(
      144,
      366,
      1232,
      756,
      "alt",
      "Khớp ý định cá nhân tầng 1 (A3)",
      "rgba(244,249,255,0.45)",
      250,
    ),
  );
  p.push(
    `<line x1="144" y1="556" x2="1376" y2="556" stroke="#2C5E91" stroke-width="1" stroke-dasharray="5,4"/>`,
  );
  p.push(seqGuard(250, 572, "Không khớp tầng 1"));

  // Inner alt: Logged in vs guest
  p.push(vpFrame(162, 392, 1196, 152, "alt", "Chưa đăng nhập", "rgba(244,249,255,0.45)", 250));
  p.push(
    `<line x1="162" y1="442" x2="1358" y2="442" stroke="#2C5E91" stroke-width="1" stroke-dasharray="5,4"/>`,
  );
  p.push(seqGuard(250, 458, "Đã đăng nhập — JWT hợp lệ", 10.5));

  // Opt: Smart Trigger tier 2 router (đặt hẳn bên trái ChatService để tab opt không đè thanh kích hoạt)
  p.push(
    vpFrame(
      492,
      582,
      866,
      120,
      "opt",
      "Smart Trigger (có lịch sử ≤ 4 cặp, event_id, hỏi sự kiện, hoặc trượt FAQ ngôi 1)",
      "rgba(244,249,255,0.45)",
      580,
    ),
  );

  // Alt: EVENT_INFO vs PUBLIC_FAQ
  p.push(vpFrame(162, 716, 1196, 338, "alt", "Nhánh EVENT_INFO", "rgba(244,249,255,0.45)", 250));
  p.push(
    `<line x1="162" y1="846" x2="1358" y2="846" stroke="#2C5E91" stroke-width="1" stroke-dasharray="5,4"/>`,
  );
  p.push(seqGuard(250, 862, "Nhánh PUBLIC_FAQ"));

  // Inner alt: Confidence threshold
  p.push(
    vpFrame(
      178,
      942,
      1164,
      100,
      "alt",
      "Dưới ngưỡng (cosine < 0,6 VÀ lexical < 0,5)",
      "rgba(244,249,255,0.45)",
      250,
    ),
  );
  p.push(
    `<line x1="178" y1="986" x2="1342" y2="986" stroke="#2C5E91" stroke-width="1" stroke-dasharray="5,4"/>`,
  );
  p.push(seqGuard(250, 1000, "Đạt ngưỡng", 10.5));

  // Activation bars
  p.push(seqAct(X.web, 118, 1118));
  p.push(seqAct(X.kong, 144, 178));
  p.push(seqAct(X.chat, 166, 1104));
  p.push(seqAct(X.core, 470, 498));
  p.push(seqAct(X.db, 508, 526));
  p.push(seqAct(X.db, 616, 634));
  p.push(seqAct(X.llm, 654, 688));
  p.push(seqAct(X.core, 752, 780));
  p.push(seqAct(X.llm, 802, 824));
  p.push(seqAct(X.kb, 884, 928));
  p.push(seqAct(X.db, 898, 922));
  p.push(seqAct(X.llm, 1012, 1030));
  p.push(seqAct(X.db, 1064, 1082));

  // Messages
  p.push(
    seqMsg(X.user, X.web, 122, ["1: Gửi câu hỏi", "(+ session_id, event_id)"], { offsetY: -6 }),
  );
  p.push(
    seqMsg(X.web, X.kong, 148, ["2: POST /api/ai/v1/chat", "(JWT tùy chọn)"], { offsetY: -6 }),
  );
  p.push(seqMsg(X.kong, X.chat, 170, "3: Chuyển tiếp (kiểm AI_ENABLED)"));
  p.push(seqSelf(X.chat, 180, "4: Lọc ký tự điều khiển + Che PII (maskPii)", 22));
  p.push(seqSelf(X.chat, 216, "5: Kiểm tra prompt injection (VI/EN có & không dấu)", 22));

  p.push(
    seqMsg(X.chat, X.web, 294, "6: 200 REFUSED (INJECTION_SUSPECTED, 0 token)", { dashed: true }),
  );
  p.push(seqSelf(X.chat, 330, "7: Kiểm tra ý định cá nhân tầng 1 (regex)", 22));

  p.push(seqMsg(X.chat, X.web, 428, "8: 200 TEMPLATE (LOGIN_REQUIRED + /login)", { dashed: true }));
  p.push(seqMsg(X.chat, X.core, 474, "9: Gọi get_my_order / list_my_tickets bằng JWT user"));
  p.push(seqMsg(X.core, X.chat, 496, "10: Đơn hàng / tối đa 5 vé", { dashed: true }));
  p.push(seqMsg(X.chat, X.db, 514, '11: Lưu "[TOOL_RESULT:...]" (TTL 30 ngày)', { labelX: 950 }));
  p.push(
    seqMsg(X.chat, X.web, 536, "12: 200 TEMPLATE (không gửi dữ liệu cá nhân sang LLM)", {
      dashed: true,
    }),
  );

  p.push(
    seqMsg(X.chat, X.db, 624, "13: Nạp ≤ 4 cặp lịch sử sạch (lọc [TOOL_RESULT:%])", {
      labelX: 950,
    }),
  );
  p.push(seqMsg(X.chat, X.llm, 660, "14: chat-route.v1 (temp = 0, zod.strict)", { labelX: 860 }));
  p.push(
    seqMsg(X.llm, X.chat, 686, "15: Nhãn ý định + standalone_question + event_query", {
      dashed: true,
      labelX: 860,
    }),
  );

  p.push(seqMsg(X.chat, X.core, 756, "16a: GET /events/:id (hoặc ?q=...) + merch"));
  p.push(
    seqMsg(X.core, X.chat, 778, "17a: Dữ liệu sự kiện công khai (giờ, địa điểm, sức chứa, giá)", {
      dashed: true,
    }),
  );
  p.push(
    seqMsg(
      X.chat,
      X.llm,
      806,
      "18a: chat-event-answer.v1 (<event_facts> tách <event_description>)",
      { labelX: 860 },
    ),
  );
  p.push(seqSelf(X.chat, 814, "19a: Hậu kiểm số (lỗi/timeout 8s → 200 RETRIEVAL_ONLY)", 20));

  p.push(
    seqMsg(X.chat, X.kb, 888, ["16b: Truy xuất song song", "pgvector + tsvector (20/nhánh)"], {
      labelX: 670,
      offsetY: -6,
    }),
  );
  p.push(
    seqMsg(X.kb, X.db, 904, "17b: RRF (k = 60) → top 5 phân đoạn (Embedder lỗi → lexical)", {
      labelX: 1050,
    }),
  );
  p.push(
    seqMsg(X.db, X.chat, 926, "18b: 5 phân đoạn + cosine & độ phủ từ khóa", {
      dashed: true,
      labelX: 950,
    }),
  );

  p.push(
    seqMsg(X.chat, X.web, 976, "19b: 200 REFUSED (LOW_CONFIDENCE + link hỗ trợ)", { dashed: true }),
  );
  p.push(
    seqMsg(X.chat, X.llm, 1014, "20: chat-answer.v1 (temp = 0,1, thẻ phân cách)", { labelX: 860 }),
  );
  p.push(seqSelf(X.chat, 1018, "21: Hậu kiểm [Sx] & số liệu (lỗi/timeout → RETRIEVAL_ONLY)", 16));

  p.push(
    seqMsg(X.chat, X.db, 1074, "22: Lưu chat_sessions & chat_messages (đã che PII, TTL 30 ngày)", {
      labelX: 950,
    }),
  );
  p.push(
    seqMsg(X.chat, X.web, 1102, "23: 200 OK (answer, citations, links, answer_mode)", {
      dashed: true,
    }),
  );

  // Bottom headers (dư lề đáy để không bao giờ cắt chữ)
  p.push(vpActor(X.user, 1196, ["Người dùng /", "Khách"]));
  p.push(seqLifelineBox(X.web, 1166, 118, 44, ["ChatWidget", "(apps/web)"]));
  p.push(seqLifelineBox(X.kong, 1166, 108, 44, ["Kong", "(20/phút)"]));
  p.push(seqLifelineBox(X.chat, 1166, 128, 44, ["ChatService", "& Guardrail"]));
  p.push(seqLifelineBox(X.kb, 1166, 126, 44, ["KbRetriever", "(RRF k = 60)"]));
  p.push(seqLifelineBox(X.core, 1166, 142, 44, ["Catalog / Booking", "/ Ticket REST"]));
  p.push(seqLifelineBox(X.llm, 1166, 124, 44, ["Gemini API", "(Executor)"]));
  p.push(seqDbHeader(X.db, 1162, ["ai_db"]));

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 6. Hình 2.4 — ERD chuẩn Visual Paradigm (12 bảng ai_db + Crow's Foot)
 * ============================================================================ */
function erdTable(x, y, w, name, cols) {
  const hdrH = 26;
  const rowH = 19;
  const pkCount = cols.filter((c) => c.pk).length;
  const h = hdrH + cols.length * rowH + 8;
  const parts = [];
  parts.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="#FFFFFF" stroke="#2C5E91" stroke-width="1.35" filter="url(#vpShadow)"/>`,
  );
  parts.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${hdrH}" rx="2" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.35"/>`,
  );
  parts.push(
    `<text x="${x + w / 2}" y="${y + 17}" text-anchor="middle" font-size="12" font-weight="700" fill="#1E3A5F">${esc(name)}</text>`,
  );

  let curY = y + hdrH + 4;
  cols.forEach((c, idx) => {
    if (idx === pkCount && pkCount > 0) {
      parts.push(
        `<line x1="${x}" y1="${curY - 2}" x2="${x + w}" y2="${curY - 2}" stroke="#2C5E91" stroke-width="1"/>`,
      );
    }
    const ty = curY + 12.5;
    if (c.pk && c.fk) {
      parts.push(
        `<rect x="${x + 6}" y="${curY + 2}" width="32" height="13" rx="2" fill="#FEF3C7" stroke="#B7791F" stroke-width="0.8"/>`,
      );
      parts.push(
        `<text x="${x + 22}" y="${curY + 11.5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#92400E">PK,FK</text>`,
      );
    } else if (c.pk) {
      parts.push(
        `<rect x="${x + 6}" y="${curY + 2}" width="22" height="13" rx="2" fill="#FEF3C7" stroke="#B7791F" stroke-width="0.8"/>`,
      );
      parts.push(
        `<text x="${x + 17}" y="${curY + 11.5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#92400E">PK</text>`,
      );
    } else if (c.fk) {
      parts.push(
        `<rect x="${x + 6}" y="${curY + 2}" width="22" height="13" rx="2" fill="#E3F0FC" stroke="#2C5E91" stroke-width="0.8"/>`,
      );
      parts.push(
        `<text x="${x + 17}" y="${curY + 11.5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#1E3A5F">FK</text>`,
      );
    } else if (c.nn) {
      parts.push(`<circle cx="${x + 17}" cy="${curY + 8.5}" r="2.3" fill="#2C5E91"/>`);
    }
    parts.push(
      `<text x="${x + 44}" y="${ty}" font-size="10.5" font-weight="${c.pk ? "700" : "500"}" fill="#1A202C">${esc(c.name)}</text>`,
    );
    parts.push(
      `<text x="${x + w - 8}" y="${ty}" text-anchor="end" font-family="${MONO}" font-size="9.5" fill="#4A5568">${esc(c.type)}</text>`,
    );
    curY += rowH;
  });

  return { x, y, w, h, svg: parts.join("\n") };
}

/** Vẽ ký hiệu chân gà Crow's Foot: one (||) tại (x1,y1) và zero-or-many (o<) tại (x2,y2) theo hướng chuẩn. */
function crowsFootOne(x, y, dir) {
  // dir: 'down' | 'up' | 'right' | 'left' (hướng đi ra khỏi bảng)
  if (dir === "down") {
    return `<line x1="${x - 6}" y1="${y + 5}" x2="${x + 6}" y2="${y + 5}" stroke="#2C5E91" stroke-width="1.35"/>
<line x1="${x - 6}" y1="${y + 10}" x2="${x + 6}" y2="${y + 10}" stroke="#2C5E91" stroke-width="1.35"/>`;
  }
  if (dir === "right") {
    return `<line x1="${x + 5}" y1="${y - 6}" x2="${x + 5}" y2="${y + 6}" stroke="#2C5E91" stroke-width="1.35"/>
<line x1="${x + 10}" y1="${y - 6}" x2="${x + 10}" y2="${y + 6}" stroke="#2C5E91" stroke-width="1.35"/>`;
  }
  if (dir === "left") {
    return `<line x1="${x - 5}" y1="${y - 6}" x2="${x - 5}" y2="${y + 6}" stroke="#2C5E91" stroke-width="1.35"/>
<line x1="${x - 10}" y1="${y - 6}" x2="${x - 10}" y2="${y + 6}" stroke="#2C5E91" stroke-width="1.35"/>`;
  }
  return "";
}

function crowsFootMany(x, y, dir) {
  // dir: hướng đi vào bảng đích ('down' nghĩa là đường đi từ trên xuống chạm cạnh trên bảng đích)
  if (dir === "down") {
    return `<line x1="${x}" y1="${y - 12}" x2="${x - 7}" y2="${y}" stroke="#2C5E91" stroke-width="1.35"/>
<line x1="${x}" y1="${y - 12}" x2="${x + 7}" y2="${y}" stroke="#2C5E91" stroke-width="1.35"/>
<circle cx="${x}" cy="${y - 16}" r="3.5" fill="#FFFFFF" stroke="#2C5E91" stroke-width="1.3"/>`;
  }
  if (dir === "right") {
    return `<line x1="${x - 12}" y1="${y}" x2="${x}" y2="${y - 7}" stroke="#2C5E91" stroke-width="1.35"/>
<line x1="${x - 12}" y1="${y}" x2="${x}" y2="${y + 7}" stroke="#2C5E91" stroke-width="1.35"/>
<circle cx="${x - 16}" cy="${y}" r="3.5" fill="#FFFFFF" stroke="#2C5E91" stroke-width="1.3"/>`;
  }
  return "";
}

function buildFig24() {
  const W = 1480;
  const H = 980;
  const p = [];

  // Column 1 (Operational & Inbox/Outbox)
  const tLlm = erdTable(26, 26, 300, "llm_usage", [
    { pk: true, name: "id", type: "uuid" },
    { nn: true, name: "purpose", type: "text" },
    { nn: true, name: "provider", type: "text" },
    { nn: true, name: "model", type: "text" },
    { nn: true, name: "status", type: "text" },
    { name: "input_tokens", type: "int" },
    { name: "output_tokens", type: "int" },
    { name: "tokens_estimated", type: "boolean" },
    { name: "latency_ms", type: "int" },
    { name: "error_code", type: "text" },
    { name: "created_at", type: "timestamptz" },
  ]);

  const tEval = erdTable(26, 298, 300, "eval_cases", [
    { pk: true, name: "id", type: "uuid" },
    { nn: true, name: "suite", type: "text" },
    { nn: true, name: "question", type: "text" },
    { name: "expected_answer", type: "text" },
    { name: "expected_chunk_id", type: "uuid" },
    { name: "expected_source", type: "text" },
    { nn: true, name: "category", type: "text" },
    { name: "synthetic", type: "boolean" },
  ]);

  const tOutbox = erdTable(26, 518, 300, "outbox_events", [
    { pk: true, name: "id", type: "uuid" },
    { nn: true, name: "topic", type: "text" },
    { nn: true, name: "message_key", type: "text" },
    { nn: true, name: "event_type", type: "text" },
    { nn: true, name: "payload", type: "jsonb" },
    { name: "published_at", type: "timestamptz" },
  ]);

  const tProc = erdTable(26, 704, 300, "processed_events", [
    { pk: true, name: "message_id", type: "uuid" },
    { pk: true, name: "consumer", type: "text" },
    { name: "processed_at", type: "timestamptz" },
  ]);

  // Column 2 (Recommender domain)
  const tCat = erdTable(378, 26, 330, "categories", [
    { pk: true, name: "id", type: "uuid" },
    { nn: true, name: "slug", type: "text «UK»" },
    { nn: true, name: "name", type: "text" },
    { name: "wikidata_ids", type: "text[]" },
    { name: "keywords", type: "text[]" },
  ]);

  const tItems = erdTable(378, 206, 330, "items", [
    { pk: true, name: "id", type: "uuid" },
    { nn: true, name: "item_type", type: "text «UK1»" },
    { nn: true, name: "ref_id", type: "uuid «UK1»" },
    { nn: true, name: "title", type: "text" },
    { nn: true, name: "content", type: "text" },
    { fk: true, name: "category_slug", type: "text" },
    { nn: true, name: "status", type: "text" },
    { name: "starts_at", type: "timestamptz" },
    { name: "metadata", type: "jsonb" },
    { name: "source_version", type: "int" },
    { name: "synthetic", type: "boolean" },
    { name: "embedding", type: "vector(768) «HNSW»" },
    { name: "embedding_model", type: "text" },
    { name: "tsv", type: "tsvector «GIN»" },
  ]);

  const tInter = erdTable(362, 622, 326, "interactions", [
    { pk: true, name: "id", type: "bigserial" },
    { name: "user_id", type: "uuid" },
    { name: "anonymous_id", type: "text" },
    { fk: true, name: "item_id", type: "uuid" },
    { nn: true, name: "kind", type: "text" },
    { name: "order_id", type: "uuid «UK_PART»" },
    { name: "synthetic", type: "boolean" },
    { name: "created_at", type: "timestamptz" },
  ]);

  const tNeigh = erdTable(738, 636, 322, "item_neighbors", [
    { pk: true, fk: true, name: "item_id", type: "uuid" },
    { pk: true, fk: true, name: "neighbor_id", type: "uuid" },
    { nn: true, name: "score", type: "real" },
    { name: "content_score", type: "real" },
    { name: "cooccur_score", type: "real" },
    { nn: true, name: "algo_version", type: "text" },
    { name: "computed_at", type: "timestamptz" },
  ]);

  // Column 3 (Knowledge Base)
  const tFaqDoc = erdTable(752, 26, 328, "faq_documents", [
    { pk: true, name: "id", type: "uuid" },
    { name: "event_id", type: "uuid" },
    { nn: true, name: "title", type: "text" },
    { nn: true, name: "source", type: "text" },
    { name: "source_url", type: "text" },
    { nn: true, name: "content", type: "text" },
    { nn: true, name: "trusted", type: "bool (def false)" },
    { nn: true, name: "status", type: "text" },
    { name: "version", type: "int" },
  ]);

  const tFaqChunk = erdTable(752, 294, 328, "faq_chunks", [
    { pk: true, name: "id", type: "uuid" },
    { fk: true, name: "document_id", type: "uuid «UK1»" },
    { nn: true, name: "ord", type: "int «UK1»" },
    { name: "heading", type: "text" },
    { nn: true, name: "content", type: "text" },
    { name: "embedding", type: "vector(768) «HNSW»" },
    { name: "embedding_model", type: "text" },
    { name: "tsv", type: "tsvector «GIN»" },
  ]);

  // Column 4 (Chat RAG sessions/messages)
  const tSess = erdTable(1126, 26, 328, "chat_sessions", [
    { pk: true, name: "id", type: "uuid" },
    { name: "user_id", type: "uuid" },
    { name: "created_at", type: "timestamptz" },
    { name: "last_active_at", type: "timestamptz" },
    { nn: true, name: "expires_at", type: "timestamptz (30d)" },
  ]);

  const tMsg = erdTable(1126, 224, 328, "chat_messages", [
    { pk: true, name: "id", type: "uuid" },
    { fk: true, name: "session_id", type: "uuid" },
    { nn: true, name: "role", type: "text" },
    { nn: true, name: "content", type: "text (masked PII)" },
    { name: "intent", type: "text" },
    { name: "retrieved_chunk_ids", type: "uuid[]" },
    { name: "cited_chunk_ids", type: "uuid[] «CHK»" },
    { name: "confidence", type: "real" },
    { name: "answer_mode", type: "text" },
    { name: "model", type: "text" },
    { name: "prompt_version", type: "text" },
    { name: "latency_ms", type: "int" },
    { name: "feedback", type: "smallint (-1 / 1)" },
    { nn: true, name: "expires_at", type: "timestamptz (30d)" },
  ]);

  // Subtle domain grouping labels at bottom
  p.push(
    `<rect x="14" y="838" width="324" height="122" rx="4" fill="#F8FAFC" stroke="#CBD5E0" stroke-dasharray="4,3"/>`,
  );
  p.push(
    linesText(
      176,
      899,
      [
        "Chú thích ký hiệu ERD:",
        "PK = Khóa chính  ·  FK = Khóa ngoại",
        "|| = Duy nhất 1  ·  o< = 0 hoặc nhiều",
        "«HNSW» = vector cosine · «GIN» = tsvector",
      ],
      { size: 10.5, color: "#4A5568", lineHeight: 17 },
    ),
  );

  // Relationships (orthogonal Crow's Foot, zero collisions)
  // 1. categories -> items
  const catX = tCat.x + tCat.w / 2;
  p.push(
    `<line x1="${catX}" y1="${tCat.y + tCat.h}" x2="${catX}" y2="${tItems.y}" stroke="#2C5E91" stroke-width="1.35"/>`,
  );
  p.push(crowsFootOne(catX, tCat.y + tCat.h, "down"));
  p.push(crowsFootMany(catX, tItems.y, "down"));
  p.push(labelPill(catX + 54, (tCat.y + tCat.h + tItems.y) / 2, "category_slug", { size: 10 }));

  // 2. items -> interactions
  const interX = tInter.x + tInter.w / 2;
  p.push(
    `<line x1="${interX}" y1="${tItems.y + tItems.h}" x2="${interX}" y2="${tInter.y}" stroke="#2C5E91" stroke-width="1.35"/>`,
  );
  p.push(crowsFootOne(interX, tItems.y + tItems.h, "down"));
  p.push(crowsFootMany(interX, tInter.y, "down"));
  p.push(labelPill(interX - 36, (tItems.y + tItems.h + tInter.y) / 2, "item_id", { size: 10 }));

  // 3. items -> item_neighbors (2 distinct clean tracks: item_id & neighbor_id)
  const itBot = tItems.y + tItems.h;
  p.push(
    `<path d="M 622,${itBot} L 622,554 L 845,554 L 845,${tNeigh.y}" fill="none" stroke="#2C5E91" stroke-width="1.35"/>`,
  );
  p.push(crowsFootOne(622, itBot, "down"));
  p.push(crowsFootMany(845, tNeigh.y, "down"));
  p.push(labelPill(740, 544, "item_id", { size: 10 }));

  p.push(
    `<path d="M 678,${itBot} L 678,526 L 945,526 L 945,${tNeigh.y}" fill="none" stroke="#2C5E91" stroke-width="1.35"/>`,
  );
  p.push(crowsFootOne(678, itBot, "down"));
  p.push(crowsFootMany(945, tNeigh.y, "down"));
  p.push(labelPill(835, 516, "neighbor_id", { size: 10 }));

  // 4. faq_documents -> faq_chunks
  const faqX = tFaqDoc.x + tFaqDoc.w / 2;
  p.push(
    `<line x1="${faqX}" y1="${tFaqDoc.y + tFaqDoc.h}" x2="${faqX}" y2="${tFaqChunk.y}" stroke="#2C5E91" stroke-width="1.35"/>`,
  );
  p.push(crowsFootOne(faqX, tFaqDoc.y + tFaqDoc.h, "down"));
  p.push(crowsFootMany(faqX, tFaqChunk.y, "down"));
  p.push(
    labelPill(faqX + 54, (tFaqDoc.y + tFaqDoc.h + tFaqChunk.y) / 2, "document_id", { size: 10 }),
  );

  // 5. chat_sessions -> chat_messages
  const chatX = tSess.x + tSess.w / 2;
  p.push(
    `<line x1="${chatX}" y1="${tSess.y + tSess.h}" x2="${chatX}" y2="${tMsg.y}" stroke="#2C5E91" stroke-width="1.35"/>`,
  );
  p.push(crowsFootOne(chatX, tSess.y + tSess.h, "down"));
  p.push(crowsFootMany(chatX, tMsg.y, "down"));
  p.push(labelPill(chatX + 46, (tSess.y + tSess.h + tMsg.y) / 2, "session_id", { size: 10 }));

  // Draw all 12 tables
  for (const t of [
    tLlm,
    tEval,
    tOutbox,
    tProc,
    tCat,
    tItems,
    tInter,
    tNeigh,
    tFaqDoc,
    tFaqChunk,
    tSess,
    tMsg,
  ]) {
    p.push(t.svg);
  }

  return { w: W, h: H, svg: svgWrap(W, H, p.join("\n")) };
}

/* ============================================================================
 * 7. Hình 2.5 — Component Architecture Diagram chuẩn Visual Paradigm (React 18 + Vite, no sales-summary)
 * ============================================================================ */
function buildFig25() {
  const W = 1320;
  const H = 920;
  const p = [];

  // Tier 1: Presentation Layer (apps/web — React 18 + Vite)
  p.push(
    vpPackage(40, 18, 1240, 126, "Tầng Giao diện (apps/web — React 18 + Vite)", "#FAFCFF", 320),
  );
  p.push(
    vpComponent(72, 54, 360, 72, [
      "RecommendationStrip & CategoryChips",
      "(AiBoundary, timeout ~1s, gửi VIEW/CLICK)",
    ]),
  );
  p.push(
    vpComponent(480, 54, 360, 72, [
      "ChatWidget",
      "(Thông báo bên thứ 3, trích nguồn gọn,",
      "FAQ dự phòng A4, chấm phản hồi)",
    ]),
  );
  p.push(
    vpComponent(888, 54, 360, 72, [
      "DescriptionDraftAssist",
      "(Ô prompt tự do 1.000 ký tự + 4 mẫu nhanh,",
      "chọn dùng / ghép bản nháp, không tự ghi đè)",
    ]),
  );

  // Tier 2: Kong Gateway
  p.push(
    `<rect x="210" y="182" width="900" height="58" rx="3" fill="url(#vpGold)" stroke="#8F6B20" stroke-width="1.4" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(
      660,
      211,
      [
        "Kong API Gateway (:8000) — /api/ai/* (chặn công khai /api/ai/docs*)",
        "ai-chat, ai-search, ai-organizer: 20 lượt/phút/IP  |  ai-interactions: 60 lượt/phút/IP",
      ],
      { size: 11.5, weight: "600", color: "#533F0A", lineHeight: 17 },
    ),
  );

  // Tier 3: AI Service
  p.push(
    vpPackage(
      40,
      280,
      1240,
      434,
      "Dịch vụ Trí tuệ nhân tạo — services/ai (:3010, TypeScript / NestJS)",
      "#FAFCFF",
      435,
    ),
  );

  // Entry middleware bar
  p.push(
    `<rect x="290" y="314" width="740" height="36" rx="2" fill="url(#vpBlueStrong)" stroke="#2C5E91" stroke-width="1.3"/>`,
  );
  p.push(
    `<text x="660" y="336" text-anchor="middle" font-size="11.5" font-weight="700" fill="#1E3A5F">AiSwitch (AI_ENABLED = false → 503 AI_DEGRADED)  &amp;  AuthGuard (JWT RS256)</text>`,
  );

  // 3 Domain sub-packages
  p.push(
    vpPackage(62, 376, 470, 166, "Trụ cột 1: Khám phá, Gợi ý & Tìm kiếm (UC-06)", "#FFFFFF", 300),
  );
  p.push(vpComponent(78, 410, 210, 56, ["RecommendService &", "RecommendJob (600s)"]));
  p.push(vpComponent(304, 410, 212, 56, ["InteractionsService", "(chống trùng 30 phút)"]));
  p.push(
    vpComponent(78, 478, 438, 50, [
      "SearchService — Tìm kiếm ngôn ngữ tự nhiên",
      "(search-parse.v1, zod.strict → hạ cấp KEYWORD)",
    ]),
  );

  p.push(
    vpPackage(552, 376, 396, 166, "Trụ cột 2: Kho tri thức & Trợ lý RAG (UC-16)", "#FFFFFF", 285),
  );
  p.push(
    vpComponent(568, 410, 364, 54, [
      "KbService & KbRetriever",
      "(24 tài liệu KB · pgvector HNSW + tsvector + RRF k=60)",
    ]),
  );
  p.push(
    vpComponent(568, 476, 364, 54, [
      "ChatService + ChatRouter (2 tầng)",
      "+ PersonalToolRunner (2 công cụ chỉ đọc bằng JWT)",
    ]),
  );

  p.push(vpPackage(968, 376, 290, 166, "Mở rộng BTC & Quan sát", "#FFFFFF", 185));
  p.push(
    vpComponent(984, 410, 258, 58, [
      "OrganizerAiService",
      "(nháp mô tả từ prompt tự do,",
      "kiểm số & chặn injection)",
    ]),
  );
  p.push(vpComponent(984, 480, 258, 48, ["Metrics (/metrics)", "& Health (/health/*)"]));

  // Shared Core package
  p.push(vpPackage(62, 574, 1196, 122, "Nền tảng dùng chung (AI Core)", "#FFFFFF", 220));
  p.push(
    vpComponent(80, 610, 276, 70, [
      "LlmClient + ResilientExecutor",
      "(timeout 8s, CB 5/30s,",
      "ngân sách 200k token/ngày)",
    ]),
  );
  p.push(
    vpComponent(376, 610, 276, 70, [
      "Embedder",
      "(gemini-embedding-2, 768d L2",
      "/ 134 Fixture CI)",
    ]),
  );
  p.push(
    vpComponent(672, 610, 276, 70, [
      "Guardrail",
      "(maskPii, looksLikeInjection,",
      "neutralizeDelimiters, citations)",
    ]),
  );
  p.push(
    vpComponent(968, 610, 272, 70, [
      "IngestService",
      "(Kafka Inbox + retry 8 lần",
      "+ hàng đợi thư chết DLQ)",
    ]),
  );

  // Tier 4: Infrastructure & External services (5 aligned boxes)
  p.push(
    vpDbCylinder(52, 774, 224, 118, [
      "postgres-ai (:5433)",
      "PostgreSQL 16 + pgvector",
      "(ai_db: 12 bảng,",
      "HNSW + GIN)",
    ]),
  );

  p.push(
    `<rect x="304" y="782" width="218" height="106" rx="3" fill="url(#vpGold)" stroke="#8F6B20" stroke-width="1.3" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(413, 835, ["Apache Kafka", "(event.lifecycle,", "booking.orders,", "topic *.dlq)"], {
      size: 11,
      color: "#533F0A",
      lineHeight: 15.5,
    }),
  );

  p.push(
    `<rect x="550" y="782" width="230" height="106" rx="3" fill="url(#vpNeutral)" stroke="#2C5E91" stroke-width="1.3" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(
      665,
      835,
      [
        "Dịch vụ lõi qua Kong REST",
        "(event, merch,",
        "booking, ticket)",
        "REST công khai & JWT user",
      ],
      { size: 11, lineHeight: 15.5 },
    ),
  );

  p.push(
    `<rect x="808" y="782" width="228" height="106" rx="18" fill="url(#vpBlue)" stroke="#2C5E91" stroke-width="1.4" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(
      922,
      835,
      ["Google Gemini API", "(gemini-3.5-flash-lite,", "gemini-embedding-2)", "HTTPS (đã che PII)"],
      { size: 11, lineHeight: 15.5 },
    ),
  );

  p.push(
    `<rect x="1064" y="782" width="216" height="106" rx="3" fill="url(#vpGold)" stroke="#8F6B20" stroke-width="1.3" filter="url(#vpShadow)"/>`,
  );
  p.push(
    linesText(
      1172,
      835,
      ["Prometheus & Grafana", "(16 biểu đồ giám sát", "hiệu năng & an toàn AI)"],
      { size: 11, color: "#533F0A", lineHeight: 16 },
    ),
  );

  // Clean orthogonal connectors between tiers
  // Tier 1 -> Tier 2
  p.push(
    `<line x1="660" y1="144" x2="660" y2="180" stroke="#2C5E91" stroke-width="1.45" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(718, 162, "HTTPS REST", { size: 10.5 }));

  // Tier 2 -> Tier 3 Switch
  p.push(
    `<line x1="660" y1="240" x2="660" y2="312" stroke="#2C5E91" stroke-width="1.45" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(726, 262, "Rate limit & route", { size: 10.5 }));

  // Switch -> 3 Domain Packages
  p.push(
    `<path d="M 460,350 L 460,364 L 297,364 L 297,375" fill="none" stroke="#2C5E91" stroke-width="1.35" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(
    `<line x1="750" y1="350" x2="750" y2="375" stroke="#2C5E91" stroke-width="1.35" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(
    `<path d="M 860,350 L 860,364 L 1113,364 L 1113,375" fill="none" stroke="#2C5E91" stroke-width="1.35" marker-end="url(#arrowSolid)"/>`,
  );

  // 3 Domain Packages -> Shared AI Core
  p.push(
    `<line x1="297" y1="542" x2="297" y2="573" stroke="#2C5E91" stroke-width="1.35" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(
    `<line x1="750" y1="542" x2="750" y2="573" stroke="#2C5E91" stroke-width="1.35" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(
    `<line x1="1060" y1="542" x2="1060" y2="573" stroke="#2C5E91" stroke-width="1.35" marker-end="url(#arrowSolid)"/>`,
  );

  // Tier 3 -> Tier 4 (clean dedicated vertical drop lanes, zero crossings!)
  // Core -> postgres-ai
  p.push(
    `<line x1="164" y1="696" x2="164" y2="772" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(164, 742, "SQL / pgvector / llm_usage", { size: 10 }));

  // Kafka ..> IngestService (async inbox)
  p.push(
    `<path d="M 413,782 L 413,752 L 1055,752 L 1055,681" fill="none" stroke="#8F6B20" stroke-width="1.35" stroke-dasharray="6,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(413, 742, "Inbox async", { size: 10, color: "#744210" }));

  // Core -> Core Services REST
  p.push(
    `<line x1="665" y1="696" x2="665" y2="780" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(665, 738, "REST qua Kong", { size: 10 }));

  // LlmClient / Embedder -> Gemini API
  p.push(
    `<path d="M 514,680 L 514,724 L 922,724 L 922,780" fill="none" stroke="#2C5E91" stroke-width="1.4" marker-end="url(#arrowSolid)"/>`,
  );
  p.push(labelPill(922, 744, "HTTPS (đã che PII)", { size: 10 }));

  // Prometheus ..> Metrics (/metrics)
  p.push(
    `<path d="M 1172,782 L 1172,732 L 1296,732 L 1296,504 L 1244,504" fill="none" stroke="#8F6B20" stroke-width="1.35" stroke-dasharray="6,4" marker-end="url(#arrowOpen)"/>`,
  );
  p.push(labelPill(1196, 744, "Scrape /metrics", { size: 10, color: "#744210" }));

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
    ["fig-1-7-hybrid-reco-flow", buildFig17()],
    ["fig-1-8-nl-search-flow", buildFig18()],
    ["fig-2-1-uc-ai", buildFig21()],
    ["fig-2-2-seq-ingest-reco", buildFig22()],
    ["fig-2-3-seq-chat-rag", buildFig23()],
    ["fig-2-4-ai-erd", buildFig24()],
    ["fig-2-5-ai-architecture", buildFig25()],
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
