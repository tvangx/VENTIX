import { maskPii, PiiKind } from "./pii";

type Row = [input: string, expected: string];

/** Không được còn sót chữ số của giá trị PII sau khi che. */
const DIGIT_RUN = /\d{3,}/;

describe("maskPii", () => {
  describe("email (dương tính)", () => {
    it.each<Row>([
      ["liên hệ tuan.nguyen+vip@example.com nhé", "liên hệ [EMAIL] nhé"],
      ["A@B.CO", "[EMAIL]"],
      ["mail: x_y@sub.domain.vn.", "mail: [EMAIL]."],
      ["full-width ａｌｉｃｅ＠ｅｘａｍｐｌｅ．ｃｏｍ", "full-width [EMAIL]"],
    ])("%p → %p", (input, expected) => {
      expect(maskPii(input).text).toBe(expected);
    });
  });

  describe("số điện thoại (dương tính)", () => {
    it.each<Row>([
      ["gọi 0912345678 giúp", "gọi [PHONE] giúp"],
      ["sđt: 091 234 5678", "sđt: [PHONE]"],
      ["0912 345 678", "[PHONE]"],
      ["0912.345.678", "[PHONE]"],
      ["0912-345-678", "[PHONE]"],
      ["+84 912 345 678", "[PHONE]"],
      ["+84912345678", "[PHONE]"],
      ["84912345678", "[PHONE]"],
      ["sdt (+84) 912 345 678", "sdt [PHONE]"],
      ["(+84)912345678", "[PHONE]"],
      ["(84) 912-345-678", "[PHONE]"],
      ["+84 (0) 912345678", "[PHONE]"],
      ["+84 (0) 912 345 678", "[PHONE]"],
      ["bàn 024-3825-1234", "bàn [PHONE]"],
      ["(+84) 24 3825 1234", "[PHONE]"],
      ["full-width ０９１２３４５６７８", "full-width [PHONE]"],
    ])("%p → %p", (input, expected) => {
      const result = maskPii(input);
      expect(result.text).toBe(expected);
      expect(result.counts.phone).toBe(1);
      expect(result.text).not.toMatch(DIGIT_RUN);
    });
  });

  describe("CCCD 12 số / CMND 9 số (dương tính)", () => {
    it.each<Row>([
      ["CCCD 001203012345 của tôi", "CCCD [ID_NUMBER] của tôi"],
      ["CCCD 001 234 567 890", "CCCD [ID_NUMBER]"],
      ["001.234.567.890", "[ID_NUMBER]"],
      ["001-234-567-890", "[ID_NUMBER]"],
      ["0012 3456 7890", "[ID_NUMBER]"],
      [
        "CCCD của tôi 001 234 567 890, sao chưa nhận vé?",
        "CCCD của tôi [ID_NUMBER], sao chưa nhận vé?",
      ],
      ["cmnd 123456789", "cmnd [ID_NUMBER]"],
      ["CMND 123 456 789", "CMND [ID_NUMBER]"],
      ["cmt: 123.456.789", "cmt: [ID_NUMBER]"],
      ["full-width ００１２０３０１２３４５", "full-width [ID_NUMBER]"],
    ])("%p → %p", (input, expected) => {
      const result = maskPii(input);
      expect(result.text).toBe(expected);
      expect(result.counts.id_number).toBe(1);
      expect(result.text).not.toMatch(DIGIT_RUN);
    });
  });

  describe('số đứng cạnh số khác / từ bắt đầu bằng "đ" (dương tính, review lần chạy 2)', () => {
    it.each<Row>([
      ["sđt 0912345678 0987654321", "sđt [PHONE] [PHONE]"],
      ["0912345678-0987654321", "[PHONE]-[PHONE]"],
      ["0912 345 678 0987 654 321", "[PHONE] [PHONE]"],
      ["CCCD 001203012345 1 vé", "CCCD [ID_NUMBER] 1 vé"],
      ["CCCD 001203012345 0912345678", "CCCD [ID_NUMBER] [PHONE]"],
      ["CCCD 001 234 567 890 1 vé", "CCCD [ID_NUMBER] 1 vé"],
      ["CMND 123456789 987654321", "CMND [ID_NUMBER] [ID_NUMBER]"],
      ["CMND của tôi 123456789 đã xác minh", "CMND của tôi [ID_NUMBER] đã xác minh"],
      ["CMND 123456789 đổi vé", "CMND [ID_NUMBER] đổi vé"],
      ["CMND 123456789 được cấp 2015", "CMND [ID_NUMBER] được cấp 2015"],
      ["cmnd 123 456 789 đi kèm", "cmnd [ID_NUMBER] đi kèm"],
      ["cmnd 123456789 kèm vé", "cmnd [ID_NUMBER] kèm vé"],
    ])("%p → %p", (input, expected) => {
      const result = maskPii(input);
      expect(result.text).toBe(expected);
      expect(result.text).not.toMatch(/\d{9,}/);
    });
  });

  describe("bảng đối kháng (review lần chạy 3: C1, N-A, N-B; lần chạy 4)", () => {
    // Mọi ca: không còn dãy ≥ 9 chữ số liền sau khi bỏ dấu phân cách.
    const LEAK = /\d(?:[ \t._,/\-()+]{0,6}\d){8,}/;
    it.each<Row>([
      // C1: hai số nối bằng dấu phẩy / chấm, không có dấu cách
      ["sđt 0912345678,0987654321", "sđt [PHONE],[PHONE]"],
      ["sđt 0912345678.0987654321", "sđt [PHONE].[PHONE]"],
      ["CMND 123456789,987654321", "CMND [ID_NUMBER],[ID_NUMBER]"],
      ["123,456,789,987,654,321", "[ID_NUMBER],[ID_NUMBER]"],
      ["CCCD 001203012345,0912345678", "CCCD [ID_NUMBER],[PHONE]"],
      // N-A: "k" = "không", "K.", "đ/c" không phải đơn vị tiền
      ["CMND 123456789 k có", "CMND [ID_NUMBER] k có"],
      ["CMND 123456789 K. có", "CMND [ID_NUMBER] K. có"],
      ["cmnd 123456789 đ/c Hà Nội", "cmnd [ID_NUMBER] đ/c Hà Nội"],
      ["123456789 đ/c 12 Lê Lợi", "[ID_NUMBER] đ/c 12 Lê Lợi"],
      // Từ chỉ giấy tờ đứng trước thắng đơn vị tiền phía sau
      ["CMND 123456789 đồng ý chưa", "CMND [ID_NUMBER] đồng ý chưa"],
      ["CMND: 123.456.789 đ", "CMND: [ID_NUMBER] đ"],
      // N-B: phân cách nhiều ký tự / lạ
      ["0912  345  678", "[PHONE]"],
      ["0912\t345\t678", "[PHONE]"],
      ["0912_345_678", "[PHONE]"],
      ["0912/345/678", "[PHONE]"],
      ["0912 - 345 - 678", "[PHONE]"],
      ["0912–345–678", "[PHONE]"],
      ["0912—345—678", "[PHONE]"],
      ["0912\u200B345\u200B678", "[PHONE]"],
      ["09\u200C12\u00AD345678", "[PHONE]"],
      ["0912\u00A0345\u00A0678", "[PHONE]"],
      ["0084 912 345 678", "[PHONE]"],
      ["0084912345678", "[PHONE]"],
      ["+84.912.345.678", "[PHONE]"],
      ["CCCD 001203 012345", "CCCD [ID_NUMBER]"],
      ["CCCD 001-203-012-345", "CCCD [ID_NUMBER]"],
      ["CCCD 00 12 03 01 23 45", "CCCD [ID_NUMBER]"],
      ["CMND 1234 5678 9", "CMND [ID_NUMBER]"],
      ["CMND 12 34 56 78 9", "CMND [ID_NUMBER]"],
      ["số 0 9 1 2 3 4 5 6 7 8", "số [PHONE]"],
      ["091 2345678", "[PHONE]"],
      ["0912.345678", "[PHONE]"],
      // Dính chữ, dính số khác
      ["sđt0912345678", "sđt[PHONE]"],
      ["SĐT:0912345678.", "SĐT:[PHONE]."],
      ["09123456780987654321", "[ID_NUMBER]"],
      ["ref 1234567890123", "ref [ID_NUMBER]"],
      // Số bắt đầu bằng 0 không bao giờ là số tiền
      ["giá 0912345678 đồng", "giá [PHONE] đồng"],
      ["phí 001203012345 đ", "phí [ID_NUMBER] đ"],
      ["giá 150 000 000 091 234 5678", "giá [ID_NUMBER] [PHONE]"],
    ])("%p → %p", (input, expected) => {
      const result = maskPii(input);
      expect(result.text).toBe(expected);
      expect(result.text).not.toMatch(LEAK);
      expect(maskPii(result.text).text).toBe(result.text);
    });

    it.each<Row>([
      ["giá 150.000.000 0912345678", "giá 150.000.000 [PHONE]"],
      ["giá 150.000.000, sđt 0912345678", "giá 150.000.000, sđt [PHONE]"],
      ["tổng 120 000 000 0987 654 321", "tổng 120 000 000 [PHONE]"],
    ])("số tiền giữ nguyên nhưng không che hộ PII đứng cạnh: %p → %p", (input, expected) => {
      expect(maskPii(input).text).toBe(expected);
    });
  });

  describe("che thừa đã biết (ghi trong giới hạn)", () => {
    it.each<Row>([
      ["999999999k", "[ID_NUMBER]k"],
      ["1 500 000 000", "1 [ID_NUMBER]"],
      ["ngày 2/3 0912345678", "ngày [ID_NUMBER]"],
      // số thẻ không thuộc phạm vi: 12/16 số bị che, 4 số còn lại giữ
      ["thẻ 4111 1111 1111 1111", "thẻ 4111 [ID_NUMBER]"],
    ])("%p → %p", (input, expected) => {
      expect(maskPii(input).text).toBe(expected);
    });
  });

  describe("hộ chiếu (dương tính)", () => {
    it.each<Row>([
      ["hộ chiếu C1234567", "hộ chiếu [ID_NUMBER]"],
      ["passport: B7654321.", "passport: [ID_NUMBER]."],
      ["số hc n2345678 nhé", "số hc [ID_NUMBER] nhé"],
    ])("%p → %p", (input, expected) => {
      expect(maskPii(input).text).toBe(expected);
    });
  });

  describe("họ tên sau cụm dẫn (dương tính)", () => {
    it.each<Row>([
      ["Tên tôi là Nguyễn Văn An, tôi muốn hỏi", "Tên tôi là [NAME], tôi muốn hỏi"],
      ["họ tên: Trần Thị Bích", "họ tên: [NAME]"],
      ["Họ và tên: lê minh tuấn.", "Họ và tên: [NAME]."],
      ["mình tên Hoa", "mình tên [NAME]"],
      ["Tôi là Phạm Quốc Bảo và tôi bị trừ tiền", "Tôi là [NAME] và tôi bị trừ tiền"],
      ["My name is John Smith", "My name is [NAME]"],
      ["Tên tôi là Nguyễn Văn An.".normalize("NFD"), "Tên tôi là [NAME]."],
    ])("%p → %p", (input, expected) => {
      expect(maskPii(input).text).toBe(expected);
    });
  });

  describe("không được che (âm tính)", () => {
    it.each<[string]>([
      ["Năm 2026, ghế A12 hàng 3, đơn 12345, mã 0123"],
      ["giá 150000000 đồng"],
      ["giá vé là 150.000.000"],
      ["tổng: 120 000 000"],
      ["phí 150.000.000đ"],
      ["150000000 VND"],
      ["150.000.000 ₫"],
      ["doanh thu 300.000.000 nghìn"],
      ["1.500.000.000 đồng"],
      ["vốn 1.500.000.000"],
      ["giá 150000000đ, đã gồm phí"],
      ["150.000.000 VND đã thanh toán"],
      ["giá @ 500k, theo dõi @ventix"],
      ["giá 1 500 000 000"],
      ["tổng 1,500,000,000 đồng"],
      ["giá 100.000, 200.000, 300.000"],
      ["thanh toán 2.500.000đ cho 2 vé"],
      ["hoàn 1.200.000 vnđ"],
      ["giá 2 tỷ"],
      ["giá 150.000.000 đ/vé"],
      ["ngày 12/12/2026 lúc 19:30"],
      ["mã đơn 3f2b9c1e-8a7d-4e6f-9b0a-1c2d3e4f5a6b"],
      ["ghế B12, khu C3"],
      ["tôi là sinh viên, mình là fan của sự kiện"],
      ["Chính sách hoàn tiền khi sự kiện bị hủy là gì?"],
    ])("%p giữ nguyên", (input) => {
      const result = maskPii(input);
      expect(result.text).toBe(input.normalize("NFKC"));
      expect(result.counts).toEqual({ email: 0, phone: 0, id_number: 0, name: 0 });
    });

    it("does not swallow a lowercase sentence after an explicit cue", () => {
      const text = "tên tôi là gì đó mà bạn không cần biết vé còn không";
      expect(maskPii(text).counts.name).toBe(0);
    });
  });

  it("masks several kinds at once and counts each kind without keeping values", () => {
    const result = maskPii(
      "Tôi tên là Lê Văn Tám, email tam@example.com, sđt (+84) 987 654 321, CCCD 079.203.001.234, hộ chiếu C1234567",
    );
    expect(result.text).toBe(
      "Tôi tên là [NAME], email [EMAIL], sđt [PHONE], CCCD [ID_NUMBER], hộ chiếu [ID_NUMBER]",
    );
    const expected: Record<PiiKind, number> = { email: 1, phone: 1, id_number: 2, name: 1 };
    expect(result.counts).toEqual(expected);
    expect(JSON.stringify(result)).not.toMatch(/Tám|tam@|987|079|C1234567/);
  });

  it("is idempotent", () => {
    const once = maskPii("Họ tên: Trần An, (+84) 912 345 678, a@b.vn, 001 234 567 890").text;
    expect(maskPii(once).text).toBe(once);
  });
});

/**
 * Fuzz tổng hợp, xác định (xorshift32, seed cố định): PII ngẫu nhiên, chia nhóm bằng phân cách ngẫu
 * nhiên, đặt trong ngữ cảnh ngẫu nhiên (kể cả ngữ cảnh tiền tệ và số khác đứng cạnh).
 * Đây là dữ liệu tổng hợp, không phải dữ liệu thật.
 */
function xorshift(seed: number): () => number {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0xffffffff;
  };
}

describe("fuzz tổng hợp (seed cố định)", () => {
  it("không lọt ≥ 7 chữ số cuối của SĐT/CCCD (seed 42, 20.000 ca)", () => {
    const rnd = xorshift(42);
    const pick = <T>(items: T[]): T => items[Math.floor(rnd() * items.length)];
    const digits = (n: number): string =>
      Array.from({ length: n }, () => String(Math.floor(rnd() * 10))).join("");
    const pii = (): string =>
      pick([
        () => "09" + digits(8),
        () => "02" + digits(9),
        () => "0" + String(1 + Math.floor(rnd() * 95)).padStart(2, "0") + digits(9),
        () => pick(["84", "+84", "0084", "(+84)"]) + "9" + digits(8),
      ])();
    const split = (value: string): string => {
      const sep = pick([" ", "  ", ".", "-", " - ", "_", "/", "\t", "​", "–", ",", " . "]);
      const prefix = /^\D*/.exec(value)?.[0] ?? "";
      let rest = value.slice(prefix.length);
      let out = prefix;
      while (rest.length > 0) {
        const n = 1 + Math.floor(rnd() * 5);
        out += rest.slice(0, n);
        rest = rest.slice(n);
        if (rest.length > 0 && rnd() < 0.6) out += sep;
      }
      return out;
    };
    const before = ["", "sđt ", "CMND ", "CCCD: ", "gọi ", "giá ", "tổng ", "số ", "x", "ghế 3 "];
    const after = [
      "",
      " nhé",
      " k có",
      " đ/c HN",
      ".",
      ",",
      " đã nhận",
      " 1 vé",
      " đồng ý",
      " vnd",
      " đ",
    ];
    const leaks: string[] = [];
    for (let i = 0; i < 20_000; i += 1) {
      const a = pii();
      const b = rnd() < 0.3 ? pii() : "";
      const join = pick([" ", ",", ", ", "-", "/", " và ", "."]);
      const input = pick(before) + split(a) + (b ? join + split(b) : "") + pick(after);
      const remaining = maskPii(input).text.replace(/\D/g, "");
      for (const value of [a, b].filter(Boolean)) {
        if (remaining.includes(value.replace(/\D/g, "").slice(-7))) leaks.push(input);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("không che giá tiền có ngữ cảnh, ngày giờ, số ghế (seed 7, 5.000 ca)", () => {
    const rnd = xorshift(7);
    const pick = <T>(items: T[]): T => items[Math.floor(rnd() * items.length)];
    const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
    const amount = (): string => {
      const value = String(int(1, 99) * 10 ** int(3, 9));
      const sep = pick([".", ",", " ", ""]);
      return sep ? value.replace(/\B(?=(\d{3})+(?!\d))/g, sep) : value;
    };
    const samples = [
      () =>
        `${pick(["giá", "phí", "tổng", "Giá vé là", "thanh toán", "hoàn"])} ${amount()}${pick(["", " đồng", "đ", " VND", " ₫", ", đã gồm phí"])}`,
      () => `${amount()} ${pick(["đồng", "đ", "VND", "vnđ", "triệu"])}`,
      () => `ngày ${int(1, 28)}/${int(1, 12)}/20${int(20, 30)} lúc ${int(0, 23)}:${int(10, 59)}`,
      () => `ghế ${pick(["A", "B", "C"])}${int(1, 30)} hàng ${int(1, 20)}, ${int(1, 10)} vé`,
      () => `Vé VIP ${amount()}đ, vé thường ${amount()}đ, phụ thu ${amount()}đ`,
    ];
    const changed: string[] = [];
    for (let i = 0; i < 5_000; i += 1) {
      const input = pick(samples)();
      if (maskPii(input).text !== input) changed.push(input);
    }
    expect(changed).toEqual([]);
  });

  it.each<[string, string]>([
    ["cụm số dài", Array.from({ length: 6000 }, (_, i) => (i % 7 === 0 ? "1" : "000")).join(" ")],
    ["chữ số rời", "9 ".repeat(12_000)],
    ["chuỗi chấm không có @", "1.".repeat(12_000)],
    ["chuỗi ký tự email không có @", "a.b_c-".repeat(4_000)],
  ])("đầu vào đối kháng 24k ký tự xử lý nhanh: %s", (_label, input) => {
    const started = Date.now();
    maskPii(input.slice(0, 24_000));
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
