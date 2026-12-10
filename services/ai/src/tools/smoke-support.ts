import { existsSync } from "node:fs";
import { resolve } from "node:path";

const ENV_ERROR_HEADER = "Invalid environment configuration:";

/**
 * Thông báo cố định do `loadEnv` (packages/common) tự sinh cho biến *_FILE: không chứa giá trị nên
 * in nguyên được. Thông báo của zod thì KHÔNG in (ví dụ lỗi enum có thể lặp lại giá trị nhận được).
 */
const SAFE_MESSAGES = [
  /^set either \w+ or \w+, not both$/,
  /^file is not readable$/,
  /^file is empty$/,
];

/**
 * Chọn file .env cho smoke:llm:
 * 1. DOTENV_CONFIG_PATH nếu có đặt (giữ hành vi của `dotenv/config`).
 * 2. `services/ai/.env`.
 * 3. `.env` ở gốc repo.
 * Trả `undefined` nếu không có file nào (chỉ dùng biến môi trường của shell).
 */
export function resolveDotenvPath(
  serviceRoot: string,
  env: Record<string, string | undefined>,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  const explicit = env.DOTENV_CONFIG_PATH;
  if (explicit) return explicit;
  const candidates = [resolve(serviceRoot, ".env"), resolve(serviceRoot, "..", "..", ".env")];
  return candidates.find((path) => exists(path));
}

/**
 * Mô tả lỗi để in ra stderr, không bao giờ chứa giá trị cấu hình, khóa, prompt hay câu trả lời.
 * - Lỗi AI (`AiDegradedError`…): mã `reason`.
 * - Lỗi `loadEnv`: danh sách tên biến lỗi (kèm thông báo cố định an toàn nếu có).
 * - Còn lại: `UNEXPECTED`.
 */
export function describeSmokeFailure(err: unknown): string {
  if (err && typeof err === "object" && "reason" in err) return String(err.reason);
  if (err instanceof Error && err.message.startsWith(ENV_ERROR_HEADER)) {
    const items = err.message
      .slice(ENV_ERROR_HEADER.length)
      .split("\n")
      .map((line) => /^\s*-\s*([A-Za-z_][A-Za-z0-9_.]*|\(root\)):\s*(.*)$/.exec(line))
      .filter((m): m is RegExpExecArray => m !== null)
      .map(([, name, message]) =>
        SAFE_MESSAGES.some((safe) => safe.test(message)) ? `${name} (${message})` : name,
      );
    return `INVALID_ENV: ${items.length > 0 ? items.join(", ") : "(unknown)"}`;
  }
  return "UNEXPECTED";
}
