// Lấy địa điểm Việt Nam từ Wikidata (CC0) + mô tả vi.wikipedia (CC BY-SA) + metadata ảnh Commons.
// Dùng: node scripts/fetch-venues.mjs > /tmp/venues.json   (cần mạng; chỉ chạy tay, không chạy lúc build)
const UA = "ventix-data-import/0.1 (https://github.com/tvangx/VENTIX)";
const OPEN = /^(CC0|Public domain|PD|CC[ -]BY(-SA)?[ -]\d)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, init = {}) {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(url, { ...init, headers: { "User-Agent": UA, ...init.headers } });
    if (res.status === 429 || res.status >= 500) {
      await sleep(6000 + Math.random() * 6000);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${url.slice(0, 80)}`);
    return res.json();
  }
  throw new Error(`retry exhausted ${url.slice(0, 80)}`);
}

async function soft(url) {
  try {
    return await get(url);
  } catch (error) {
    process.stderr.write(`bỏ qua đợt lỗi: ${error.message}\n`);
    return null;
  }
}

const sparql = `
SELECT ?v ?vLabel ?cap ?locLabel ?addr ?img ?article ?desc ?isTheatre WHERE {
  VALUES ?type { wd:Q483110 wd:Q24354 wd:Q1060829 wd:Q641226 wd:Q153562 wd:Q1329623 wd:Q1076486 wd:Q41253 wd:Q8719053 wd:Q57660343 }
  ?v wdt:P31/wdt:P279* ?type ; wdt:P17 wd:Q881 .
  OPTIONAL { ?v wdt:P1083 ?cap } OPTIONAL { ?v wdt:P131 ?loc } OPTIONAL { ?v wdt:P6375 ?addr }
  OPTIONAL { ?v wdt:P18 ?img }
  OPTIONAL { ?article schema:about ?v; schema:isPartOf <https://vi.wikipedia.org/> }
  OPTIONAL { ?v schema:description ?desc FILTER(lang(?desc) = "vi") }
  BIND(EXISTS { ?v wdt:P31/wdt:P279* wd:Q24354 } AS ?isTheatre)
  SERVICE wikibase:label { bd:serviceParam wikibase:language "vi,en". }
}`;
const rows = (
  await get("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(sparql))
).results.bindings;

const by = new Map();
for (const r of rows) {
  const qid = r.v.value.split("/").pop();
  const x = by.get(qid) ?? {
    qid,
    name: r.vLabel.value,
    capacity: null,
    locality: null,
    address: null,
    theatre: false,
    image: null,
    article: null,
    wdDescription: null,
  };
  if (r.cap) x.capacity = Math.round(Number(r.cap.value));
  if (r.locLabel) x.locality = r.locLabel.value;
  if (r.addr) x.address = r.addr.value;
  if (r.img) x.image = decodeURIComponent(r.img.value.split("/").pop());
  if (r.article) x.article = decodeURIComponent(r.article.value.split("/wiki/").pop());
  if (r.desc) x.wdDescription = r.desc.value;
  if (r.isTheatre?.value === "true") x.theatre = true;
  by.set(qid, x);
}
const venues = [...by.values()].filter((v) => !/^Q\d+$/.test(v.name));

// Mô tả vi.wikipedia (tối đa 20 trang/lần)
const withArticle = venues.filter((v) => v.article);
for (let i = 0; i < withArticle.length; i += 20) {
  const chunk = withArticle.slice(i, i + 20);
  const titles = chunk.map((v) => v.article.replaceAll("_", " ")).join("|");
  const q = await get(
    `https://vi.wikipedia.org/w/api.php?action=query&format=json&prop=extracts&exintro=1&explaintext=1&exlimit=20&redirects=1&titles=${encodeURIComponent(titles)}`,
  );
  if (!q) continue;
  const pages = Object.values(q.query?.pages ?? {});
  for (const v of chunk) {
    const title = v.article.replaceAll("_", " ");
    const norm = (q.query.normalized ?? []).find((n) => n.from === title)?.to ?? title;
    const redir = (q.query.redirects ?? []).find((n) => n.from === norm)?.to ?? norm;
    const page = pages.find((p) => p.title === redir);
    if (page?.extract) v.wikipediaExtract = page.extract.trim().split("\n")[0].slice(0, 600);
  }
  await sleep(3000);
}

// Giấy phép ảnh Commons — chỉ giữ ảnh có license mở
const withImage = venues.filter((v) => v.image);
for (let i = 0; i < withImage.length; i += 40) {
  const chunk = withImage.slice(i, i + 40);
  const titles = chunk.map((v) => "File:" + v.image).join("|");
  const q = await get(
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=1280&titles=${encodeURIComponent(titles)}`,
  );
  const pages = Object.values(q.query?.pages ?? {});
  for (const v of chunk) {
    const page = pages.find(
      (p) => p.title.replaceAll(" ", "_") === "File:" + v.image.replaceAll(" ", "_"),
    );
    const info = page?.imageinfo?.[0];
    const meta = info?.extmetadata ?? {};
    const license = meta.LicenseShortName?.value ?? "";
    if (info && OPEN.test(license)) {
      v.imageInfo = {
        file: v.image,
        url: info.thumburl ?? info.url,
        width: info.thumbwidth ?? info.width,
        license,
        author: (meta.Artist?.value ?? "").replace(/<[^>]*>/g, "").slice(0, 200),
        page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(v.image)}`,
      };
    }
  }
  await sleep(3000);
}
process.stdout.write(
  JSON.stringify({ retrievedAt: new Date().toISOString().slice(0, 10), venues }, null, 2),
);
