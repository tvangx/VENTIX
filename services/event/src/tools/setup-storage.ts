import { CreateBucketCommand, PutBucketPolicyCommand, type S3Client } from "@aws-sdk/client-s3";

/** Policy chỉ cho đọc ẩn danh object dưới `public/`; không cho liệt kê, ghi hay xóa. */
export function publicReadPolicy(bucket: string): string {
  return JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "PublicReadBannerObjects",
        Effect: "Allow",
        Principal: { AWS: ["*"] },
        Action: ["s3:GetObject"],
        Resource: [`arn:aws:s3:::${bucket}/public/*`],
      },
    ],
  });
}

function isAlreadyThere(error: unknown): boolean {
  const name = (error as { name?: string })?.name;
  return name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists";
}

/** Tạo bucket (nếu chưa có) và đặt policy đọc công khai cho `public/*`. Idempotent. */
export async function setupBannerBucket(
  client: Pick<S3Client, "send">,
  bucket: string,
): Promise<{ created: boolean }> {
  let created = true;
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  } catch (error) {
    if (!isAlreadyThere(error)) throw error;
    created = false;
  }
  await client.send(
    new PutBucketPolicyCommand({ Bucket: bucket, Policy: publicReadPolicy(bucket) }),
  );
  return { created };
}
