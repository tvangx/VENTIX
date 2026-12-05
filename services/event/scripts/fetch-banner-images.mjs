// Tải ảnh Commons (license mở) của các địa điểm T-209, resize JPEG và ghi vào apps/web/public/seed/banners.
// Chạy ở máy bạn (không phải CI): pnpm --filter @ticketing/event build && node services/event/scripts/fetch-banner-images.mjs
// Có thể chạy lại: bỏ qua ảnh đã có. Sinh src/tools/venue-banners.data.ts (danh sách QID có ảnh) và CREDITS.md.
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const sharp = require("sharp");
const { realVenues } = require("../dist/tools/real-venues.data.js");

const outDir = join(here, "../../../apps/web/public/seed/banners");
const manifest = join(here, "../src/tools/venue-banners.data.ts");
const UA = "ventix-data-import/0.1 (https://github.com/tvangx/VENTIX)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(outDir, { recursive: true });

async function download(url) {
  const parsed = new URL(url);
  // thumb.wikimedia.org và upload.wikimedia.org phục vụ cùng đường dẫn; dùng một host cho gọn.
  if (parsed.hostname === "thumb.wikimedia.org") parsed.hostname = "upload.wikimedia.org";
  if (parsed.protocol !== "https:" || parsed.hostname !== "upload.wikimedia.org") {
    throw new Error("host ảnh không được phép");
  }
  for (let i = 0; i < 12; i++) {
    const res = await fetch(parsed, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 429 || res.status >= 500) {
      await sleep(5000 * (i + 1));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > 20 * 1024 * 1024) throw new Error("ảnh quá lớn");
    return body;
  }
  throw new Error("bị giới hạn tốc độ, thử lại sau");
}

const done = [];
const credits = [];
for (const venue of realVenues) {
  if (!venue.image) continue;
  const file = `${venue.qid.toLowerCase()}.jpg`;
  const target = join(outDir, file);
  try {
    if (!existsSync(target)) {
      const source = await download(venue.image.url);
      const jpeg = await sharp(source, { limitInputPixels: 40_000_000, failOn: "error" })
        .rotate()
        .resize({ width: 1280, withoutEnlargement: true })
        .jpeg({ quality: 78, mozjpeg: true })
        .toBuffer();
      writeFileSync(target, jpeg);
      process.stdout.write(`ok ${venue.qid} ${jpeg.length} byte\n`);
      await sleep(1500);
    }
    done.push(venue.qid);
    credits.push(
      `- \`${file}\` — ${venue.name}; ${venue.image.author || "Wikimedia Commons"}; ${venue.image.license}; ${venue.image.page}`,
    );
  } catch (error) {
    process.stdout.write(`lỗi ${venue.qid}: ${error.message}\n`);
  }
}

writeFileSync(
  manifest,
  `// Sinh bởi scripts/fetch-banner-images.mjs: các QID đã có ảnh trong apps/web/public/seed/banners.\nexport const venueBannerQids: readonly string[] = ${JSON.stringify(done, null, 2)};\n`,
);
writeFileSync(
  join(outDir, "CREDITS.md"),
  `# Ghi công ảnh banner địa điểm (T-209)\n\nẢnh từ Wikimedia Commons, giữ nguyên license gốc (CC BY, CC BY-SA hoặc Public domain); đã resize và nén JPEG.\n\n${credits.join("\n")}\n`,
);
process.stdout.write(
  `Xong: ${done.length} ảnh. Chạy prettier cho venue-banners.data.ts rồi commit ảnh + file này.\n`,
);
