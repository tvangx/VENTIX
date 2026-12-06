// 34 tỉnh, thành phố sau sắp xếp đơn vị hành chính (Nghị quyết 202/2025/QH15, hiệu lực 01.07.2025).
//
// Địa chỉ địa điểm trong dữ liệu (Wikidata, nhập tay) vẫn hay dùng tên tỉnh cũ ("Bình Dương",
// "Bà Rịa – Vũng Tàu"), chỉ ghi tên thành phố ("Quy Nhơn", "Biên Hòa") hoặc tên quận. Mỗi tỉnh mới vì
// vậy có danh sách tên gọi khác: tỉnh cũ đã nhập vào, thành phố và quận tiêu biểu.
//
// Event-service chưa có trường tỉnh/thành, nên việc quy địa chỉ về tỉnh làm ở trình duyệt.

export type Region = "Bắc" | "Trung" | "Nam";

export interface Province {
  slug: string;
  name: string;
  region: Region;
  /**
   * Viết không dấu, chữ thường; so khớp theo nguyên từ. Tên bắt đầu bằng "=" chỉ khớp khi cả chuỗi
   * đúng bằng tên đó (tên quá ngắn, dễ trùng: "Vinh" nằm trong "Vĩnh Ninh", "Vĩnh Long").
   */
  aliases: readonly string[];
}

const p = (slug: string, name: string, region: Region, aliases: string[]): Province => ({
  slug,
  name,
  region,
  aliases: [normalize(name), ...aliases],
});

export const PROVINCES: readonly Province[] = [
  // Miền Bắc
  p("ha-noi", "Hà Nội", "Bắc", [
    ...["hanoi", "ba dinh", "hoan kiem", "dong da", "hai ba trung", "cau giay", "thanh xuan"],
    ...["tu liem", "xuan dinh", "my dinh", "trang tien", "thuong dinh", "long bien", "ha dong"],
    ...["tay ho", "hoang mai", "son tay", "hoai duc"],
  ]),
  p("hai-phong", "Hải Phòng", "Bắc", ["hai duong", "do son", "cat ba"]),
  p("quang-ninh", "Quảng Ninh", "Bắc", ["ha long", "mong cai", "uong bi", "cam pha"]),
  p("bac-ninh", "Bắc Ninh", "Bắc", ["bac giang", "tu son"]),
  p("hung-yen", "Hưng Yên", "Bắc", ["thai binh"]),
  p("ninh-binh", "Ninh Bình", "Bắc", ["hoa lu", "tam coc", "ha nam", "phu ly", "nam dinh"]),
  p("phu-tho", "Phú Thọ", "Bắc", ["viet tri", "vinh phuc", "vinh yen", "hoa binh"]),
  p("thai-nguyen", "Thái Nguyên", "Bắc", ["bac kan"]),
  p("tuyen-quang", "Tuyên Quang", "Bắc", ["ha giang"]),
  p("lao-cai", "Lào Cai", "Bắc", ["sa pa", "sapa", "yen bai"]),
  p("cao-bang", "Cao Bằng", "Bắc", []),
  p("lang-son", "Lạng Sơn", "Bắc", []),
  p("dien-bien", "Điện Biên", "Bắc", ["dien bien phu"]),
  p("lai-chau", "Lai Châu", "Bắc", []),
  p("son-la", "Sơn La", "Bắc", ["moc chau"]),
  // Miền Trung và Tây Nguyên
  p("thanh-hoa", "Thanh Hóa", "Trung", ["thanh hoa", "sam son"]),
  p("nghe-an", "Nghệ An", "Trung", ["=vinh", "tp vinh", "thanh pho vinh", "san van dong vinh"]),
  p("ha-tinh", "Hà Tĩnh", "Trung", []),
  p("quang-tri", "Quảng Trị", "Trung", ["quang binh", "dong hoi"]),
  p("hue", "Huế", "Trung", ["thua thien", "thua thien hue"]),
  p("da-nang", "Đà Nẵng", "Trung", [
    ...["quang nam", "hoi an", "tam ky", "hai chau", "son tra", "thanh khe", "ngu hanh son"],
    "hoa xuan",
  ]),
  p("quang-ngai", "Quảng Ngãi", "Trung", ["kon tum"]),
  p("gia-lai", "Gia Lai", "Trung", ["pleiku", "binh dinh", "quy nhon", "an khe"]),
  p("dak-lak", "Đắk Lắk", "Trung", ["daklak", "dac lac", "buon ma thuot", "phu yen", "tuy hoa"]),
  p("khanh-hoa", "Khánh Hòa", "Trung", [
    ...["nha trang", "cam ranh", "ninh thuan", "phan rang", "san van dong 19 thang 8"],
  ]),
  p("lam-dong", "Lâm Đồng", "Trung", [
    ...["da lat", "dalat", "bao loc", "dak nong", "gia nghia", "binh thuan", "phan thiet"],
    "mui ne",
  ]),
  // Miền Nam
  p("ho-chi-minh", "TP. Hồ Chí Minh", "Nam", [
    ...["ho chi minh", "tp hcm", "tphcm", "hcm", "sai gon", "saigon", "thu duc", "binh thanh"],
    ...["phu nhuan", "go vap", "tan binh", "tan phu", "binh tan", "cu chi", "hoc mon"],
    ...["binh chanh", "nha be", "can gio", "binh duong", "thu dau mot", "di an", "thuan an"],
    ...["ba ria", "vung tau", "cho lon", "cholon"],
    // Địa điểm mang tên tỉnh cũ nhưng nằm ở TP.HCM.
    ...["nha hat hoa binh", "nha thi dau phu tho", "tran huu trang"],
    ...Array.from({ length: 12 }, (_, i) => `quan ${i + 1}`),
  ]),
  p("dong-nai", "Đồng Nai", "Nam", ["bien hoa", "long khanh", "binh phuoc", "dong xoai"]),
  p("tay-ninh", "Tây Ninh", "Nam", ["long an", "tan an"]),
  p("dong-thap", "Đồng Tháp", "Nam", ["cao lanh", "sa dec", "tien giang", "my tho"]),
  p("vinh-long", "Vĩnh Long", "Nam", ["ben tre", "tra vinh"]),
  p("an-giang", "An Giang", "Nam", [
    ...["long xuyen", "chau doc", "kien giang", "rach gia", "phu quoc", "ha tien"],
  ]),
  p("can-tho", "Cần Thơ", "Nam", ["ninh kieu", "soc trang", "hau giang", "vi thanh"]),
  p("ca-mau", "Cà Mau", "Nam", ["bac lieu"]),
];

export const PROVINCE_BY_SLUG: ReadonlyMap<string, Province> = new Map(
  PROVINCES.map((province) => [province.slug, province]),
);

/** Bỏ dấu, chữ thường, ký tự khác chữ/số thành khoảng trắng; có khoảng trắng ở hai đầu. */
export function normalize(text: string): string {
  const plain = text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return ` ${plain} `;
}

const ALIASES = PROVINCES.flatMap((province) =>
  province.aliases.map((alias) => ({
    province,
    exact: alias.startsWith("="),
    needle: ` ${alias.replace(/^=/, "").trim()} `,
  })),
);

/**
 * Tỉnh của một chuỗi địa chỉ. Địa chỉ Việt Nam viết từ nhỏ tới lớn nên lấy tên khớp nằm cuối cùng
 * ("Nhà hát Hòa Bình, Quận 10, TP.HCM" là TP.HCM chứ không phải Hòa Bình cũ); trùng điểm cuối thì
 * lấy tên dài hơn ("Vĩnh Long" thay vì "Vinh").
 */
function matchText(text: string): Province | null {
  const hay = normalize(text);
  let best: { province: Province; end: number; length: number } | null = null;
  for (const { province, exact, needle } of ALIASES) {
    const at = exact ? (hay === needle ? 0 : -1) : hay.lastIndexOf(needle);
    if (at < 0) continue;
    const end = at + needle.length;
    if (!best || end > best.end || (end === best.end && needle.length > best.length)) {
      best = { province, end, length: needle.length };
    }
  }
  return best?.province ?? null;
}

/** Tỉnh của sự kiện: đọc địa chỉ trước, không ra thì đọc tên địa điểm. */
export function provinceOf(event: {
  venue_address?: string | null;
  venue_name?: string | null;
}): Province | null {
  return matchText(event.venue_address ?? "") ?? matchText(event.venue_name ?? "");
}
