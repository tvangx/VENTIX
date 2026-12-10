// Lấy nghệ sĩ âm nhạc Việt Nam kèm thể loại (P136) từ Wikidata (CC0) cho catalog AI (AI-02).
// Dùng: node services/ai/scripts/fetch-artists.mjs > services/ai/data/artists.json
// Cần mạng; chỉ chạy tay, không chạy lúc build/test. Cùng cách với services/event/scripts/fetch-venues.mjs.
/* global process, fetch, setTimeout */
const UA = "ventix-data-import/0.1 (https://github.com/tvangx/VENTIX)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_ARTISTS = 300;

async function get(url) {
  for (let i = 0; i < 10; i++) {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/sparql-results+json" },
    });
    if (res.status === 429 || res.status >= 500) {
      await sleep(6000 + Math.random() * 6000);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${url.slice(0, 80)}`);
    return res.json();
  }
  throw new Error(`retry exhausted ${url.slice(0, 80)}`);
}

// Người (Q5) quốc tịch Việt Nam (Q881), nghề là ca sĩ/nhạc sĩ/nhạc công/rapper, có ít nhất một thể loại.
// Nhóm nhạc (Q215380, ban nhạc rock Q5741069, nhóm nhạc nam/nữ Q2088357) gốc Việt Nam cũng được lấy.
// Không dùng P279* vì truy vấn bị timeout phía Wikidata.
const sparql = `
SELECT ?a ?aLabel ?g ?gLabel ?sitelinks WHERE {
  {
    ?a wdt:P31 wd:Q5 ; wdt:P27 wd:Q881 ;
       wdt:P106 ?occ .
    VALUES ?occ { wd:Q177220 wd:Q639669 wd:Q36834 wd:Q2252262 wd:Q488205 }
  } UNION {
    ?a wdt:P31 ?type ; wdt:P495 wd:Q881 .
    VALUES ?type { wd:Q215380 wd:Q5741069 wd:Q2088357 }
  }
  ?a wdt:P136 ?g ; wikibase:sitelinks ?sitelinks .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "vi,en". }
}`;

const rows = (
  await get("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(sparql))
).results.bindings;

const byQid = new Map();
for (const row of rows) {
  const qid = row.a.value.split("/").pop();
  const name = row.aLabel.value;
  // Bỏ nhãn chưa dịch (Wikidata trả lại chính QID khi không có nhãn vi/en).
  if (/^Q\d+$/.test(name)) continue;
  const artist = byQid.get(qid) ?? {
    qid,
    name,
    sitelinks: Number(row.sitelinks.value),
    genres: [],
  };
  const genreQid = row.g.value.split("/").pop();
  const genreLabel = row.gLabel.value;
  if (!artist.genres.some((genre) => genre.qid === genreQid) && !/^Q\d+$/.test(genreLabel)) {
    artist.genres.push({ qid: genreQid, label: genreLabel });
  }
  byQid.set(qid, artist);
}

// Ưu tiên nghệ sĩ nổi tiếng hơn (nhiều sitelink); sắp xếp ổn định để chạy lại cho cùng thứ tự.
const artists = [...byQid.values()]
  .filter((artist) => artist.genres.length > 0)
  .sort((a, b) => b.sitelinks - a.sitelinks || a.qid.localeCompare(b.qid))
  .slice(0, MAX_ARTISTS)
  .map((artist) => ({
    ...artist,
    genres: artist.genres.sort((a, b) => a.qid.localeCompare(b.qid)),
  }));

process.stdout.write(
  JSON.stringify(
    {
      source: "wikidata",
      license: "CC0-1.0",
      fetched_at: new Date().toISOString().slice(0, 10),
      query: "P27=Q881 singers/musicians/composers/rappers + P495=Q881 groups, with P136 genre",
      artists,
    },
    null,
    2,
  ) + "\n",
);
process.stderr.write(`artists: ${artists.length}\n`);
