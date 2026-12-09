import { maskPii } from "./pii";

describe("maskPii", () => {
  describe("email", () => {
    it.each([
      ["liên hệ tuan.nguyen+vip@example.com nhé", "liên hệ [EMAIL] nhé"],
      ["A@B.CO", "[EMAIL]"],
      ["mail: x_y@sub.domain.vn.", "mail: [EMAIL]."],
    ])("masks %p", (input, expected) => {
      expect(maskPii(input).text).toBe(expected);
    });

    it("leaves a lone @ and handles untouched", () => {
      expect(maskPii("giá @ 500k, theo dõi @ventix").text).toBe("giá @ 500k, theo dõi @ventix");
    });
  });

  describe("Vietnamese phone numbers", () => {
    it.each([
      ["gọi 0912345678 giúp", "gọi [PHONE] giúp"],
      ["sđt: 091 234 5678", "sđt: [PHONE]"],
      ["0912.345.678", "[PHONE]"],
      ["+84 912 345 678", "[PHONE]"],
      ["84912345678", "[PHONE]"],
      ["bàn 024-3825-1234", "bàn [PHONE]"],
    ])("masks %p", (input, expected) => {
      expect(maskPii(input).text).toBe(expected);
    });

    it("does not mask short numbers, years, prices with separators or seat codes", () => {
      const text = "Năm 2026, ghế A12 hàng 3, giá 1.500.000đ, đơn 12345, mã 0123";
      expect(maskPii(text).text).toBe(text);
    });
  });

  describe("CCCD / CMND", () => {
    it("masks a 12-digit CCCD (even one that starts with 0)", () => {
      expect(maskPii("CCCD 001203012345 của tôi").text).toBe("CCCD [ID_NUMBER] của tôi");
    });

    it("masks a 9-digit CMND", () => {
      expect(maskPii("cmnd 123456789").text).toBe("cmnd [ID_NUMBER]");
    });

    it("does not mask 13+ digit runs as CCCD or as phone", () => {
      const result = maskPii("ref 1234567890123");
      expect(result.text).toBe("ref 1234567890123");
      expect(result.counts.id_number + result.counts.phone).toBe(0);
    });
  });

  describe("names (cue phrases only)", () => {
    it.each([
      ["Tên tôi là Nguyễn Văn An, tôi muốn hỏi", "Tên tôi là [NAME], tôi muốn hỏi"],
      ["họ tên: Trần Thị Bích", "họ tên: [NAME]"],
      ["Họ và tên: lê minh tuấn.", "Họ và tên: [NAME]."],
      ["mình tên Hoa", "mình tên [NAME]"],
      ["Tôi là Phạm Quốc Bảo và tôi bị trừ tiền", "Tôi là [NAME] và tôi bị trừ tiền"],
      ["My name is John Smith", "My name is [NAME]"],
    ])("masks %p", (input, expected) => {
      expect(maskPii(input).text).toBe(expected);
    });

    it("does not mask weak cues followed by lowercase words", () => {
      const text = "tôi là sinh viên, mình là fan của sự kiện";
      expect(maskPii(text).text).toBe(text);
    });

    it("does not swallow a lowercase sentence after an explicit cue", () => {
      // Không có dấu câu sau tên viết thường → không đủ chắc để che (tránh nuốt cả câu).
      const text = "tên tôi là gì đó mà bạn không cần biết vé còn không";
      expect(maskPii(text).counts.name).toBe(0);
    });

    it("works on NFD (decomposed) Vietnamese input", () => {
      const nfd = "Tên tôi là Nguyễn Văn An.".normalize("NFD");
      expect(maskPii(nfd).text).toBe("Tên tôi là [NAME].");
    });
  });

  it("masks several kinds at once and counts each kind without keeping values", () => {
    const result = maskPii(
      "Tôi tên là Lê Văn Tám, email tam@example.com, sđt 0987654321, CCCD 079203001234",
    );
    expect(result.text).toBe("Tôi tên là [NAME], email [EMAIL], sđt [PHONE], CCCD [ID_NUMBER]");
    expect(result.counts).toEqual({ email: 1, phone: 1, id_number: 1, name: 1 });
    expect(JSON.stringify(result)).not.toMatch(/Tám|tam@|0987654321|079203001234/);
  });

  it("is idempotent", () => {
    const once = maskPii("Họ tên: Trần An, 0912345678, a@b.vn").text;
    expect(maskPii(once).text).toBe(once);
  });

  it("returns text without PII unchanged", () => {
    const text = "Chính sách hoàn tiền khi sự kiện bị hủy là gì?";
    expect(maskPii(text)).toEqual({
      text,
      counts: { email: 0, phone: 0, id_number: 0, name: 0 },
    });
  });
});
