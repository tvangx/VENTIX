import { deflateRawSync } from "node:zlib";
import { parseUciRows } from "./uci";
import { readXlsxSheets } from "./xlsx";

/** Zip tối thiểu (deflate) để kiểm bộ đọc, không cần file mẫu nhị phân trong repo. */
function makeZip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(content, "utf8"));
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const header = ["Invoice", "StockCode", "Description", "Quantity", "Customer ID"];
const sst = `<sst>${[...header, "C489449", "LIGHT &amp; PINK"]
  .map((s) => `<si><t>${s}</t></si>`)
  .join("")}</sst>`;
const s = (ref: string, i: number) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
const n = (ref: string, v: number) => `<c r="${ref}"><v>${v}</v></c>`;
const sheet = `<worksheet><sheetData>
<row r="1">${s("A1", 0)}${s("B1", 1)}${s("C1", 2)}${s("D1", 3)}${s("E1", 4)}</row>
<row r="2">${n("A2", 489434)}${n("B2", 85048)}${s("C2", 6)}${n("D2", 12)}${n("E2", 13085)}</row>
<row r="3">${s("A3", 5)}${n("B3", 22087)}<c r="C3" t="inlineStr"><is><t>BUNTING</t></is></c>${n("D3", -1)}${n("E3", 16321)}</row>
<row r="4">${n("A4", 489435)}${n("B4", 22087)}<c r="C4" s="1"/>${n("D4", 2)}${n("E4", 16321)}</row>
</sheetData></worksheet>`;

describe("readXlsxSheets", () => {
  it("reads shared strings, numbers, inline and empty cells from every worksheet", () => {
    const zip = makeZip({
      "xl/sharedStrings.xml": sst,
      "xl/worksheets/sheet2.xml": sheet,
      "xl/worksheets/sheet1.xml": sheet,
      "xl/styles.xml": "<styleSheet/>",
    });
    const sheets = [...readXlsxSheets(zip)];
    expect(sheets.map((x) => x.name)).toEqual([
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    const rows = sheets[0]?.rows ?? [];
    expect(rows[1]).toEqual(["489434", "85048", "LIGHT & PINK", "12", "13085"]);
    expect(rows[2]?.[2]).toBe("BUNTING");
    expect(rows[3]?.[2]).toBe("");
    expect(parseUciRows(rows, "t")).toEqual([
      { userId: "c13085", itemId: "85048", description: "LIGHT & PINK", invoice: 489434 },
      { userId: "c16321", itemId: "22087", description: "", invoice: 489435 },
    ]);
  });

  it("rejects a file that is not a zip", () => {
    expect(() => [...readXlsxSheets(Buffer.from("not a zip at all, just text"))]).toThrow(
      /not a zip/,
    );
  });
});
