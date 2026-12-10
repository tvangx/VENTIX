import "reflect-metadata";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { createLogger, loadEnv } from "@ticketing/common";
import { config as loadDotenv } from "dotenv";
import { AppModule } from "../app.module";
import { envSchema, FILE_ENV_VARS } from "../config/env.schema";
import { DEFAULT_FAQ_PATH, DEFAULT_POLICIES_DIR, loadKbSources } from "../modules/kb/kb-sources";
import { KbService } from "../modules/kb/kb.service";
import { SERVICE_NAME } from "../service.constants";
import { describeSmokeFailure, resolveDotenvPath } from "./smoke-support";

/**
 * Nạp kho tri thức nội bộ (AI-05) rồi thoát:
 *   pnpm --filter @ticketing/ai kb:seed [--policies <dir>] [--faq <faq.json>] [--reindex]
 * Id tài liệu tất định theo khóa nguồn nên chạy lại an toàn; tài liệu không đổi thì không embed lại.
 * `--reindex`: embed lại MỌI chunk bằng Embedder hiện tại, ví dụ KB đã seed bằng Mock nay chuyển
 * sang Gemini (nội dung không đổi nên seed thường không embed lại; vector khác model không so được).
 * Với LLM_PROVIDER=gemini, chunk mới được embed theo lô (tốn quota, qua trần token/ngày).
 */
function arg(name: string): string | undefined {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(): Promise<void> {
  const dotenvPath = resolveDotenvPath(resolve(__dirname, "..", ".."), process.env);
  if (dotenvPath) loadDotenv({ path: dotenvPath });
  const env = loadEnv(
    envSchema,
    { ...process.env, AI_INGEST_ENABLED: "false", RECO_REFRESH_INTERVAL_S: "0" },
    { fileVars: FILE_ENV_VARS },
  );
  const sources = loadKbSources(
    arg("policies") ?? DEFAULT_POLICIES_DIR,
    arg("faq") ?? DEFAULT_FAQ_PATH,
  );
  const logger = createLogger(SERVICE_NAME, { level: env.LOG_LEVEL });
  const app = await NestFactory.createApplicationContext(AppModule.register(env, logger), {
    logger: false,
  });
  try {
    const kb = app.get(KbService);
    const result = await kb.seed(sources);
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (process.argv.includes("--reindex")) {
      process.stdout.write(`${JSON.stringify({ reindex: await kb.reindex() })}\n`);
    }
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`kb:seed failed: ${describeSmokeFailure(err)}\n`);
  process.exit(1);
});
