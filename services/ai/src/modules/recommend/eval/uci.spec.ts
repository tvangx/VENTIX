import { buildUciDataset, parseUciCsv } from "./uci";

const HEADER = "Invoice,StockCode,Description,Quantity,InvoiceDate,Price,Customer ID,Country";

describe("UCI Online Retail II CSV", () => {
  it("rejects a file without the required columns", () => {
    expect(() => parseUciCsv("a,b,c\n1,2,3", "bad.csv")).toThrow(
      /bad\.csv: not a UCI Online Retail II sheet, missing column\(s\): Invoice, StockCode/,
    );
  });

  it("drops cancellations, non-positive quantities, missing customers and non-product codes", () => {
    const csv = [
      `\uFEFF${HEADER}`,
      '489434,85048,"LIGHT, PINK",12,12/1/2009 7:45,6.95,13085.0,United Kingdom',
      "C489449,22087,PAPER BUNTING,-12,12/1/2009 10:33,2.95,16321.0,Australia",
      "489450,22087,PAPER BUNTING,-3,12/1/2009 10:40,2.95,16321.0,Australia",
      "489451,22087,PAPER BUNTING,3,12/1/2009 10:41,2.95,,Australia",
      "489452,POST,POSTAGE,1,12/1/2009 10:42,18,12583.0,France",
    ].join("\r\n");
    expect(parseUciCsv(csv, "ok.csv")).toEqual([
      { userId: "c13085", itemId: "85048", description: "LIGHT, PINK", invoice: 489434 },
    ]);
    const semicolon = `${HEADER.replace(/,/g, ";")}\n489434;85048;X;1;d;1,5;13085;UK`;
    expect(parseUciCsv(semicolon, "vn.csv")).toHaveLength(1);
  });

  it("builds a deterministic, filtered dataset ordered by invoice number", () => {
    const purchases = [
      { userId: "c1", itemId: "10001", description: "A", invoice: 2 },
      { userId: "c1", itemId: "10002", description: "B", invoice: 1 },
      { userId: "c1", itemId: "10002", description: "B", invoice: 3 },
      { userId: "c2", itemId: "10001", description: "A", invoice: 4 },
    ];
    const ds = buildUciDataset(purchases, { minItemBuyers: 1, minUserItems: 2, maxUserItems: 5 });
    expect(ds).toMatchObject({ synthetic: false, seed: null });
    expect(ds.interactions).toEqual([
      { userId: "c1", itemId: "10002", ts: 1 },
      { userId: "c1", itemId: "10001", ts: 2 },
    ]);
  });

  it("keeps the lowest invoice for a (customer, product) repeated across sheets and counts buyers once", () => {
    const purchases = [
      { userId: "c1", itemId: "10001", description: "A", invoice: 5 }, // sheet 2010–2011
      { userId: "c1", itemId: "10002", description: "B", invoice: 4 },
      { userId: "c1", itemId: "10001", description: "A", invoice: 3 }, // lặp ở sheet 2009–2010
      { userId: "c2", itemId: "10002", description: "B", invoice: 6 },
    ];
    const all = buildUciDataset(purchases, { minItemBuyers: 1, minUserItems: 2, maxUserItems: 5 });
    expect(all.interactions).toEqual([
      { userId: "c1", itemId: "10001", ts: 3 },
      { userId: "c1", itemId: "10002", ts: 4 },
    ]);
    // 10001 chỉ có 1 khách khác nhau (c1 mua 2 lần) nên bị lọc khi cần ≥ 2 khách.
    const strict = buildUciDataset(purchases, {
      minItemBuyers: 2,
      minUserItems: 1,
      maxUserItems: 5,
    });
    expect(strict.items.map((x) => x.id)).toEqual(["10002"]);
  });
});
