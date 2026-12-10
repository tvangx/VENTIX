import { aiApi } from "./client";

const STORAGE_KEY = "ventix.ai.anonymous_id";
/** Khớp ANONYMOUS_ID_PATTERN của ai-service: chỉ chuỗi ngẫu nhiên, không phải email/số điện thoại. */
const ANONYMOUS_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

let memoryId: string | null = null;

/** Định danh ngẫu nhiên của trình duyệt cho khách chưa đăng nhập (không chứa thông tin cá nhân). */
export function anonymousId(): string {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && ANONYMOUS_ID_RE.test(stored)) return stored;
    const id = crypto.randomUUID();
    window.localStorage.setItem(STORAGE_KEY, id);
    return id;
  } catch {
    // Trình duyệt chặn localStorage: dùng định danh trong bộ nhớ của tab.
    memoryId ??= crypto.randomUUID();
    return memoryId;
  }
}

export interface TrackInput {
  item_type: "EVENT" | "MERCH";
  ref_id: string;
  kind: "VIEW" | "CLICK";
}

/**
 * Gửi lượt xem/click về ai-service (POST /v1/interactions), kiểu "bắn rồi quên": không chờ,
 * không retry, nuốt mọi lỗi. Gửi lặp (tải lại trang) đã được backend gộp trong 30 phút.
 */
export function trackInteraction(input: TrackInput): void {
  try {
    aiApi
      .post("/v1/interactions", { body: { ...input, anonymous_id: anonymousId() } })
      .catch(() => undefined);
  } catch {
    // Tín hiệu thống kê không bao giờ được làm hỏng trang.
  }
}
