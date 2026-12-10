// Lấy mẫu persona tổng hợp từ Nemotron-Personas-Vietnam (NVIDIA, CC BY 4.0) cho bộ sinh tương tác AI-04.
// Dùng: node services/ai/scripts/fetch-personas.mjs > services/ai/data/personas.jsonl
// Cần mạng; chỉ chạy tay. Seed cố định: chạy lại cho cùng tập dòng (nếu dataset không đổi).
/* global process, fetch, setTimeout, URLSearchParams */
const DATASET = "nvidia/Nemotron-Personas-Vietnam";
const TOTAL_ROWS = 1_000_000; // theo datasets-server /info (split train)
const SEED = 20261210;
const PAGES = 10;
const PAGE_SIZE = 50; // API rows cho phép tối đa 100 dòng mỗi lượt
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** mulberry32: PRNG nhỏ, có seed, đủ cho việc chọn offset tái lập được. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function rows(offset) {
  const url =
    "https://datasets-server.huggingface.co/rows?" +
    new URLSearchParams({
      dataset: DATASET,
      config: "default",
      split: "train",
      offset: String(offset),
      length: String(PAGE_SIZE),
    });
  for (let i = 0; i < 6; i++) {
    const res = await fetch(url, { headers: { "User-Agent": "ventix-data-import/0.1" } });
    if (res.status === 429 || res.status >= 500) {
      await sleep(5000 * (i + 1));
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} rows offset=${offset}`);
    return (await res.json()).rows.map((entry) => entry.row);
  }
  throw new Error(`retry exhausted offset=${offset}`);
}

const random = mulberry32(SEED);
const offsets = Array.from({ length: PAGES }, () =>
  Math.floor(random() * (TOTAL_ROWS - PAGE_SIZE)),
).sort((a, b) => a - b);

let kept = 0;
for (const offset of offsets) {
  for (const row of await rows(offset)) {
    // Nền tảng chỉ cho người từ 18 tuổi dùng AI (AI_PLAN §1).
    if (!(row.age >= 18)) continue;
    const persona = {
      persona_id: row.uuid,
      synthetic: true,
      seed: SEED,
      source: DATASET,
      age: row.age,
      sex: row.sex,
      region: row.region,
      zone: row.zone,
      occupation: row.occupation,
      arts_persona: row.arts_persona,
      hobbies_and_interests_list: row.hobbies_and_interests_list,
    };
    process.stdout.write(JSON.stringify(persona) + "\n");
    kept++;
  }
  await sleep(500);
}
process.stderr.write(`personas: ${kept} (offsets ${offsets.join(",")})\n`);
