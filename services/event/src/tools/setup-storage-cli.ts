import "dotenv/config";
import { S3Client } from "@aws-sdk/client-s3";
import { loadEnv } from "@ticketing/common";
import { envSchema } from "../config/env.schema";
import { setupBannerBucket } from "./setup-storage";

async function main() {
  const env = loadEnv(envSchema);
  if (!env.MINIO_ACCESS_KEY || !env.MINIO_SECRET_KEY) throw new Error("storage");
  const client = new S3Client({
    endpoint: env.MINIO_ENDPOINT,
    region: "us-east-1",
    forcePathStyle: true,
    maxAttempts: 2,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId: env.MINIO_ACCESS_KEY, secretAccessKey: env.MINIO_SECRET_KEY },
  });
  try {
    const { created } = await setupBannerBucket(client, env.MINIO_BUCKET);
    process.stdout.write(
      `Bucket ${env.MINIO_BUCKET}: ${created ? "created" : "already exists"}; public read set for public/*.\n`,
    );
  } finally {
    client.destroy();
  }
}

main().catch(() => {
  process.stderr.write(
    "Storage setup failed. Check MINIO_ENDPOINT, MINIO_* credentials and that MinIO is running.\n",
  );
  process.exitCode = 1;
});
