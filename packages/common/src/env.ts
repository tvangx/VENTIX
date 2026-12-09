import { readFileSync } from "node:fs";
import type { ZodTypeAny, z } from "zod";

export interface LoadEnvOptions {
  /**
   * Biến được phép đọc từ file (`<K>_FILE` trỏ tới file chứa giá trị, ví dụ Docker secret).
   * Opt-in theo từng biến để service khác không đổi hành vi. Đặt cả `K` lẫn `K_FILE` là lỗi
   * cấu hình, vì không rõ nguồn nào thắng.
   */
  fileVars?: readonly string[];
}

const isSet = (value: string | undefined): value is string => value !== undefined && value !== "";

function resolveFileVars(
  source: Record<string, string | undefined>,
  fileVars: readonly string[],
): { resolved: Record<string, string | undefined>; errors: string[] } {
  const resolved = { ...source };
  const errors: string[] = [];
  for (const key of fileVars) {
    const fileKey = `${key}_FILE`;
    const path = source[fileKey];
    delete resolved[fileKey];
    if (!isSet(path)) continue;
    if (isSet(source[key])) {
      errors.push(`  - ${key}: set either ${key} or ${fileKey}, not both`);
      continue;
    }
    let content: string;
    try {
      content = readFileSync(path, "utf8").trim();
    } catch {
      // Không in đường dẫn hay nội dung: chỉ nêu tên biến.
      errors.push(`  - ${fileKey}: file is not readable`);
      continue;
    }
    if (content === "") {
      errors.push(`  - ${fileKey}: file is empty`);
      continue;
    }
    resolved[key] = content;
  }
  return { resolved, errors };
}

/**
 * Nạp và validate biến môi trường (fail-fast). Đây là nơi DUY NHẤT được đọc
 * `process.env`. Thông báo lỗi chỉ nêu tên biến, không in giá trị (tránh lộ bí mật).
 */
export function loadEnv<S extends ZodTypeAny>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
  options: LoadEnvOptions = {},
): z.infer<S> {
  const { resolved, errors } = resolveFileVars(source, options.fileVars ?? []);
  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration:\n${errors.join("\n")}`);
  }
  const result = schema.safeParse(resolved);
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return result.data;
}
