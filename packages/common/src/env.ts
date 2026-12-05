import { readFileSync } from "node:fs";
import type { ZodTypeAny, z } from "zod";

const FILE_SUFFIX = "_FILE";

/**
 * Lấy tên các khóa mà schema tự khai báo (đi xuyên `superRefine`/`default`...).
 * Dùng để không coi `SEED_SEATS_FILE` (một đường dẫn có chủ đích) là bí mật Docker.
 */
function declaredKeys(schema: unknown): Set<string> {
  let current = schema as { shape?: Record<string, unknown>; _def?: Record<string, unknown> };
  for (let depth = 0; depth < 8 && current; depth++) {
    if (current.shape && typeof current.shape === "object")
      return new Set(Object.keys(current.shape));
    const next = current._def?.schema ?? current._def?.innerType;
    if (!next) break;
    current = next as typeof current;
  }
  return new Set();
}

/**
 * Hỗ trợ Docker/Kubernetes secret: `DB_PASSWORD_FILE=/run/secrets/x` được đọc thành
 * `DB_PASSWORD`. Giá trị trực tiếp và `_FILE` cùng lúc là cấu hình mơ hồ nên bị từ chối.
 * Thông báo lỗi chỉ nêu tên biến, không in đường dẫn hay nội dung bí mật.
 */
function resolveFileSecrets(
  source: Record<string, string | undefined>,
  declared: Set<string>,
): { env: Record<string, string | undefined>; errors: string[] } {
  const env = { ...source };
  const errors: string[] = [];
  for (const [key, path] of Object.entries(source)) {
    if (!key.endsWith(FILE_SUFFIX) || key.length === FILE_SUFFIX.length) continue;
    if (declared.has(key) || !path) continue;
    const target = key.slice(0, -FILE_SUFFIX.length);
    if (source[target]) {
      errors.push(`  - ${target}: set both ${target} and ${key}`);
      continue;
    }
    try {
      // Docker secret thường kết thúc bằng một dấu xuống dòng; chỉ cắt đúng một dấu đó.
      env[target] = readFileSync(path, "utf8").replace(/\r?\n$/, "");
    } catch {
      errors.push(`  - ${key}: cannot read secret file`);
    }
  }
  return { env, errors };
}

/**
 * Nạp và validate biến môi trường (fail-fast). Đây là nơi DUY NHẤT được đọc
 * `process.env`. Thông báo lỗi chỉ nêu tên biến, không in giá trị (tránh lộ bí mật).
 */
export function loadEnv<S extends ZodTypeAny>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const { env, errors: fileErrors } = resolveFileSecrets(source, declaredKeys(schema));
  const result = schema.safeParse(env);
  if (!result.success || fileErrors.length > 0) {
    const lines = [
      ...fileErrors,
      ...(result.success
        ? []
        : result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)),
    ];
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return result.data;
}
