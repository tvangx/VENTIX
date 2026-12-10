import "reflect-metadata";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { createLogger, loadEnv } from "@ticketing/common";
import { config as loadDotenv } from "dotenv";
import { AppModule } from "../app.module";
import { envSchema, FILE_ENV_VARS } from "../config/env.schema";
import { RecommenderJob } from "../modules/recommend/recommend.job";
import { SERVICE_NAME } from "../service.constants";
import { describeSmokeFailure, resolveDotenvPath } from "./smoke-support";

/**
 * Chạy một lượt job tính sẵn gợi ý (AI-03) rồi thoát: `pnpm --filter @ticketing/ai reco:rebuild`.
 * Cần DATABASE_URL tới ai_db. Không bật consumer Kafka, không bật hẹn giờ.
 * Với LLM_PROVIDER=gemini, item thiếu embedding sẽ được embed (tốn quota, qua trần token/ngày).
 */
async function main(): Promise<void> {
  const dotenvPath = resolveDotenvPath(resolve(__dirname, "..", ".."), process.env);
  if (dotenvPath) loadDotenv({ path: dotenvPath });
  const env = loadEnv(
    envSchema,
    { ...process.env, AI_INGEST_ENABLED: "false", RECO_REFRESH_INTERVAL_S: "0" },
    { fileVars: FILE_ENV_VARS },
  );
  const logger = createLogger(SERVICE_NAME, { level: env.LOG_LEVEL });
  const app = await NestFactory.createApplicationContext(AppModule.register(env, logger), {
    logger: false,
  });
  try {
    const result = await app.get(RecommenderJob).run();
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`reco:rebuild failed: ${describeSmokeFailure(err)}\n`);
  process.exit(1);
});
