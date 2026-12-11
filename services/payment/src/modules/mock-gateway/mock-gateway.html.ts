import { GatewayTxn } from "./mock-gateway.core";
import { SCENARIO_NAMES, SCENARIOS } from "./scenarios";

const esc = (value: unknown): string =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const vnd = (value: string | number): string => `${Number(value).toLocaleString("vi-VN")} ₫`;

const STYLE = `
body{font-family:system-ui,Segoe UI,Arial,sans-serif;background:#f3f4f6;margin:0;color:#111827}
.banner{background:#b91c1c;color:#fff;padding:10px 16px;text-align:center;font-weight:600;letter-spacing:.02em}
main{max-width:720px;margin:24px auto;padding:0 16px}
.card{background:#fff;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.12);padding:20px;margin-bottom:16px}
h1{font-size:20px;margin:0 0 12px}h2{font-size:15px;margin:16px 0 8px;color:#374151}
dl{display:grid;grid-template-columns:170px 1fr;gap:6px 12px;margin:0}dt{color:#6b7280}dd{margin:0;word-break:break-all}
.scenarios{display:grid;gap:8px}
button{width:100%;text-align:left;border:1px solid #d1d5db;background:#fff;border-radius:8px;padding:10px 12px;cursor:pointer}
button:hover{background:#eff6ff;border-color:#2563eb}
button strong{display:block;font-size:14px}button span{color:#6b7280;font-size:12px}
button.primary{border-color:#16a34a;background:#f0fdf4}
.ok{color:#15803d}.bad{color:#b91c1c}.muted{color:#6b7280;font-size:13px}
a{color:#2563eb}code{background:#f3f4f6;padding:1px 4px;border-radius:4px}
`;

function layout(title: string, body: string, head = ""): string {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${head}<style>${STYLE}</style></head><body><div class="banner">CỔNG THANH TOÁN GIẢ LẬP (MOCK) — chỉ dùng để demo, không có tiền thật</div><main>${body}</main></body></html>`;
}

export function errorPage(code: string, message: string): string {
  return layout(
    "Lỗi thanh toán",
    `<div class="card"><h1 class="bad">Không thể mở trang thanh toán</h1><p>${esc(message)}</p><p class="muted">Mã lỗi VNPay giả lập: <code>${esc(code)}</code></p></div>`,
  );
}

export function checkoutPage(txn: GatewayTxn, token: string, decideAction: string): string {
  const expired = txn.expire_at.getTime() <= Date.now();
  const header = `<div class="card"><h1>Thanh toán đơn hàng</h1><dl>
<dt>Merchant (vnp_TmnCode)</dt><dd>MOCKTMN1 — VENTIX (giả lập)</dd>
<dt>Mã giao dịch (vnp_TxnRef)</dt><dd><code>${esc(txn.txn_ref)}</code></dd>
<dt>Nội dung</dt><dd>${esc(txn.order_info)}</dd>
<dt>Số tiền</dt><dd><strong>${esc(vnd(txn.amount_vnd))}</strong></dd>
<dt>Hết hạn thanh toán</dt><dd>${esc(txn.expire_at.toISOString())}</dd></dl></div>`;
  if (txn.status !== "CREATED")
    return layout(
      "Giao dịch đã xử lý",
      `${header}<div class="card"><p>Giao dịch này đã có kết quả (<strong>${esc(txn.scenario ?? txn.status)}</strong>). Không thể thay đổi.</p><p><a href="${esc(txn.return_url)}">Về cửa hàng</a></p></div>`,
    );
  if (expired)
    return layout(
      "Hết hạn",
      `${header}<div class="card"><h1 class="bad">Giao dịch đã hết hạn thanh toán (11)</h1><p><a href="${esc(txn.return_url)}">Về cửa hàng</a></p></div>`,
    );
  const buttons = SCENARIO_NAMES.map((name) => {
    const spec = SCENARIOS[name];
    return `<form method="post" action="${esc(decideAction)}"><input type="hidden" name="txn_ref" value="${esc(txn.txn_ref)}"><input type="hidden" name="token" value="${esc(token)}"><input type="hidden" name="scenario" value="${esc(name)}"><button type="submit"${name === "SUCCESS" ? ' class="primary"' : ""}><strong>${esc(spec.label)}</strong><span>${esc(spec.description)}</span></button></form>`;
  }).join("");
  return layout(
    "Chọn kết quả thanh toán",
    `${header}<div class="card"><h1>Chọn kết quả mô phỏng</h1><p class="muted">Đây là trang giả thay cho trang thanh toán VNPay. Mỗi lựa chọn là một kịch bản có tên, cho kết quả xác định (không ngẫu nhiên).</p><div class="scenarios">${buttons}</div><p class="muted">Muốn bỏ dở: đóng tab. Giao dịch sẽ nằm ở trạng thái chờ tới khi hết hạn.</p></div>`,
  );
}

export function resultPage(txn: GatewayTxn, returnTo: string | null, replayed: boolean): string {
  const spec = txn.scenario ? SCENARIOS[txn.scenario] : null;
  const good = txn.status === "PAID" || txn.status === "REVERSED";
  const ipnLine =
    txn.ipn_mode === "NONE"
      ? "Cổng KHÔNG gửi IPN cho giao dịch này (mô phỏng IPN thất lạc / không có)."
      : txn.ipn_mode === "DELAYED"
        ? `IPN sẽ được gửi trễ (lên lịch lúc ${txn.ipn_due_at ? txn.ipn_due_at.toISOString() : "?"}).`
        : `IPN đã được gửi tới merchant${txn.ipn_last_rsp ? ` (phản hồi RspCode ${txn.ipn_last_rsp})` : ""}.`;
  const refresh = returnTo ? `<meta http-equiv="refresh" content="3;url=${esc(returnTo)}">` : "";
  const next = returnTo
    ? `<p>Đang chuyển về cửa hàng sau 3 giây… <a href="${esc(returnTo)}">Về ngay</a></p>`
    : `<p class="muted">Cổng không chuyển trình duyệt về cửa hàng trong kịch bản này (khách đã đóng trình duyệt). <a href="${esc(txn.return_url)}">Mở cửa hàng</a></p>`;
  return layout(
    "Kết quả",
    `<div class="card"><h1 class="${good ? "ok" : "bad"}">${esc(spec?.label ?? txn.status)}</h1>${replayed ? '<p class="muted">Giao dịch đã được xử lý trước đó; hiển thị lại kết quả cũ.</p>' : ""}<dl>
<dt>Kịch bản</dt><dd>${esc(txn.scenario ?? "-")}</dd>
<dt>vnp_ResponseCode / TransactionStatus</dt><dd>${esc(txn.response_code ?? "-")} / ${esc(txn.transaction_status ?? "-")}</dd>
<dt>Số tiền cổng đã thu</dt><dd>${txn.paid_amount_vnd ? esc(vnd(txn.paid_amount_vnd)) : "—"}</dd>
<dt>Mã giao dịch VNPay</dt><dd>${esc(txn.transaction_no ?? "-")}</dd></dl>
<p>${esc(ipnLine)}</p>${next}</div>`,
    refresh,
  );
}
