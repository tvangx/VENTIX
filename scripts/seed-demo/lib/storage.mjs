// Ảnh thật từ Unsplash (giấy phép Unsplash: dùng miễn phí, không cần ghi công) → xử lý như service
// (WebP, cạnh dài 1920 + thumbnail 480) → lưu vào MinIO local. Không hotlink.
import fs from "node:fs";
import path from "node:path";
import { env, requireFrom, root, warn } from "./core.mjs";

const fromEvent = requireFrom("services/event");
const sharp = fromEvent("sharp");
const s3 = fromEvent("@aws-sdk/client-s3");

const endpoint = env.SEED_MINIO_URL ?? "http://localhost:9000";
const client = new s3.S3Client({
  region: "us-east-1",
  endpoint,
  forcePathStyle: true,
  requestChecksumCalculation: "WHEN_REQUIRED",
  credentials: {
    accessKeyId: env.MINIO_ROOT_USER ?? "minioadmin",
    secretAccessKey: env.MINIO_ROOT_PASSWORD ?? "minioadmin_dev",
  },
});

export const BUCKETS = {
  banners: "event-banners",
  merch: "merch-images",
  docs: "organizer-docs",
};

const cacheDir = path.join(root, ".seed-tmp", "images");

/** Tải ảnh Unsplash theo ID (có cache trên đĩa để chạy lại không tải lại). */
async function download(photoId, { width, height }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = path.join(cacheDir, `${photoId}-${width}x${height}.jpg`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const url = `https://images.unsplash.com/photo-${photoId}?w=${width}&h=${height}&fit=crop&crop=entropy&q=85&fm=jpg`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(file, body);
      return body;
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  throw new Error("unreachable");
}

const toWebp = (input, edge, quality) =>
  sharp(input, { failOn: "error" })
    .rotate()
    .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
    .webp({ quality })
    .toBuffer();

async function put(bucket, key, body, contentType) {
  await client.send(
    new s3.PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
  );
}

/** Tải, xử lý và lưu một cặp ảnh (ảnh chính + `_thumb`). Trả khóa ảnh chính, null nếu lỗi. */
export async function storeImage(bucket, baseKey, photoId, size) {
  try {
    const source = await download(photoId, size);
    const [main, thumb] = await Promise.all([toWebp(source, 1920, 82), toWebp(source, 480, 75)]);
    await put(bucket, `${baseKey}.webp`, main, "image/webp");
    await put(bucket, `${baseKey}_thumb.webp`, thumb, "image/webp");
    return `${baseKey}.webp`;
  } catch (error) {
    warn(`không lưu được ảnh ${photoId}: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

export async function putObject(bucket, key, body, contentType) {
  await put(bucket, key, body, contentType);
}

/** Xóa mọi object dưới `prefix` (dọn ảnh của dữ liệu cũ). */
export async function clearPrefix(bucket, prefix) {
  let token;
  let removed = 0;
  do {
    const page = await client.send(
      new s3.ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
    );
    const keys = (page.Contents ?? []).map((item) => ({ Key: item.Key }));
    if (keys.length) {
      await client.send(new s3.DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys } }));
      removed += keys.length;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return removed;
}

/** PDF một trang (chữ ASCII) làm giấy phép kinh doanh mẫu cho hồ sơ organizer. */
export function licensePdf(company, taxCode) {
  const ascii = (s) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .replace(/[()\\]/g, "");
  const lines = [
    "CONG HOA XA HOI CHU NGHIA VIET NAM",
    "Doc lap - Tu do - Hanh phuc",
    "",
    "GIAY CHUNG NHAN DANG KY DOANH NGHIEP",
    "(BAN MAU - DU LIEU DEMO VENTIX)",
    "",
    `Ten doanh nghiep: ${ascii(company)}`,
    `Ma so doanh nghiep: ${taxCode}`,
    "Nganh nghe: To chuc gioi thieu va xuc tien thuong mai; hoat dong bieu dien nghe thuat",
  ];
  const content = lines
    .map((text, i) => `BT /F1 ${i === 3 ? 16 : 11} Tf 60 ${760 - i * 26} Td (${text}) Tj ET`)
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
