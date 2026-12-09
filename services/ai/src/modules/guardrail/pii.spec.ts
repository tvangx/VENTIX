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
      ["999999999k"],
      ["doanh thu 300.000.000 nghìn"],
      ["ref 1234567890123"],
      ["1.500.000.000 đồng"],
      ["vốn 1.500.000.000"],
      ["giá 150000000đ, đã gồm phí"],
      ["150.000.000 VND đã thanh toán"],
      ["giá @ 500k, theo dõi @ventix"],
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
