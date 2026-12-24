// Dựng toàn bộ kế hoạch dữ liệu trong bộ nhớ (xác định theo seed + ngày chạy). Các phase chỉ ghi kế hoạch này.
import { DAY, HOUR, MINUTE, createRandom, detId, vnAt, vnMidnight } from "./lib/core.mjs";
import { EVENTS, MERCH_TEMPLATES, ORGANIZERS, VENUES } from "./data/catalog.mjs";
import { IMG } from "./data/images.mjs";
import { FAMILY, GIVEN, PHONE_PREFIXES } from "./data/people.mjs";
import { stadiumTiers } from "./data/stadium.mjs";

const BUYER_COUNT = 900;
const STAFF_PER_ORG = 2;
const VNPAY_BANKS = [
  ["NCB", 6],
  ["VCB", 18],
  ["TCB", 14],
  ["MB", 14],
  ["BIDV", 10],
  ["ACB", 8],
  ["VPB", 8],
  ["VIETINBANK", 8],
  ["VNPAYQR", 14],
];

// "saigon-indie-fest-vol6" → "SIFVOL6": tiền tố mã SKU ngắn, không trùng giữa các sự kiện.
const skuPrefix = (key) =>
  key
    .split("-")
    .map((part) => (/\d/.test(part) ? part : part[0]))
    .join("")
    .toUpperCase();

export function buildPlan({ now, domain, adminEmail }) {
  const rnd = createRandom(20261215);
  const plan = {
    now,
    domain,
    users: [],
    organizers: [],
    venues: [],
    events: [],
    products: [],
    orders: [],
  };
  const byEmail = new Map();
  const at = (days, jitterHours = 0) =>
    new Date(now + days * DAY + Math.round((rnd.next() - 0.5) * jitterHours * HOUR));

  // ---------------- Người dùng ----------------
  const addUser = (user) => {
    const full = {
      id: detId(`user:${user.email}`),
      phone: null,
      status: "ACTIVE",
      roles: [],
      ...user,
    };
    plan.users.push(full);
    byEmail.set(full.email, full);
    return full;
  };
  const phone = () => `${rnd.pick(PHONE_PREFIXES)}${rnd.digits(7)}`;

  plan.admin = addUser({
    email: adminEmail,
    kind: "admin",
    createdAt: at(-240),
    phone: "0901234567",
    roles: [{ role: 4 }],
  });
  plan.demo = {
    buyer: addUser({
      email: `buyer@${domain}`,
      kind: "buyer",
      displayName: "Nguyễn Minh Anh",
      createdAt: at(-200),
      phone: phone(),
    }),
  };

  for (const org of ORGANIZERS) {
    const email = `${org.owner}@${domain}`;
    const owner = addUser({
      email,
      kind: "owner",
      createdAt: at(org.createdDay - 2, 6),
      phone: phone(),
    });
    const id = detId(`organizer:${org.key}`);
    const status = org.status ?? "APPROVED";
    const createdAt = at(org.createdDay, 4);
    plan.organizers.push({
      ...org,
      id,
      status,
      ownerId: owner.id,
      createdAt,
      approvedAt:
        status === "APPROVED" ? new Date(createdAt.getTime() + rnd.int(20, 60) * HOUR) : null,
      decidedAt: status === "REJECTED" ? new Date(createdAt.getTime() + 30 * HOUR) : null,
    });
    if (status === "APPROVED") owner.roles.push({ role: 2, organizerId: id });
    owner.organizerKey = org.key;
  }
  const orgByKey = new Map(plan.organizers.map((o) => [o.key, o]));
  plan.demo.organizer = byEmail.get(`organizer@${domain}`);
  plan.demo.pending = byEmail.get(`organizer-pending@${domain}`);

  // Nhân viên soát vé: 2 người/organizer đã duyệt + staff@ demo thuộc Sóng Âm.
  plan.staff = new Map();
  const approved = plan.organizers.filter((o) => o.status === "APPROVED");
  for (const org of approved) {
    const list = [];
    if (org.key === "songam") {
      const demoStaff = addUser({
        email: `staff@${domain}`,
        kind: "staff",
        createdAt: at(-150),
        phone: phone(),
      });
      demoStaff.roles.push({ role: 3, organizerId: org.id });
      list.push(demoStaff);
      plan.demo.staff = demoStaff;
    }
    for (let i = 1; i <= STAFF_PER_ORG; i++) {
      const [fam, famSlug] = rnd.weighted(FAMILY.map((f) => [[f[0], f[1]], f[2]]));
      const [given, givenSlug] = rnd.pick(GIVEN);
      const user = addUser({
        email: `${givenSlug}.${famSlug}.${org.key}@${domain}`,
        kind: "staff",
        displayName: `${fam} ${given}`,
        createdAt: new Date(org.approvedAt.getTime() + rnd.int(2, 20) * DAY),
        phone: phone(),
      });
      user.roles.push({ role: 3, organizerId: org.id });
      list.push(user);
    }
    plan.staff.set(org.key, list);
  }

  // Khách hàng.
  const used = new Set(byEmail.keys());
  plan.buyers = [plan.demo.buyer];
  for (let i = 0; plan.buyers.length < BUYER_COUNT; i++) {
    const [fam, famSlug] = rnd.weighted(FAMILY.map((f) => [[f[0], f[1]], f[2]]));
    const [given, givenSlug] = rnd.pick(GIVEN);
    const style = rnd.int(0, 3);
    const year = rnd.int(85, 106) % 100;
    const local = [
      `${givenSlug}.${famSlug}`,
      `${famSlug}${givenSlug}${String(year).padStart(2, "0")}`,
      `${givenSlug}${rnd.int(1, 999)}`,
      `${famSlug}.${givenSlug}.${rnd.int(10, 99)}`,
    ][style];
    const email = `${local}@${domain}`;
    if (used.has(email)) continue;
    used.add(email);
    plan.buyers.push(
      addUser({
        email,
        kind: "buyer",
        displayName: `${fam} ${given}`,
        createdAt: at(-rnd.int(1, 210), 20),
        phone: rnd.chance(0.8) ? phone() : null,
      }),
    );
  }
  // 3 tài khoản bị khóa vì nghi đầu cơ vé (thấy ở màn quản trị người dùng).
  for (const user of plan.buyers.slice(-3)) {
    user.status = "LOCKED";
    user.lockedAt = at(-rnd.int(3, 20), 10);
    user.lockReason =
      "Tạo nhiều đơn giữ ghế liên tiếp rồi bỏ thanh toán; nghi vấn đầu cơ vé. Khóa chờ xác minh.";
  }
  for (const user of plan.users) {
    if (!user.roles.some((r) => r.role === 1 || r.role === 4)) user.roles.unshift({ role: 1 });
    user.lastLoginAt =
      user.status === "LOCKED"
        ? user.lockedAt
        : new Date(Math.max(user.createdAt.getTime(), now - rnd.int(1, 30 * 24) * HOUR));
  }

  // ---------------- Địa điểm, sự kiện ----------------
  const venueIds = new Map();
  const venueOf = (orgKey, venueKey) => {
    const id = `${orgKey}:${venueKey}`;
    if (!venueIds.has(id)) {
      const org = orgByKey.get(orgKey);
      const venue = VENUES[venueKey];
      const row = {
        id: detId(`venue:${id}`),
        organizerId: org.id,
        ...venue,
        createdAt: new Date(org.approvedAt.getTime() + rnd.int(1, 5) * DAY),
      };
      plan.venues.push(row);
      venueIds.set(id, row);
    }
    return venueIds.get(id);
  };

  for (const spec of EVENTS) {
    const org = orgByKey.get(spec.org);
    const id = detId(`event:${spec.key}`);
    const day = eventDay(spec, now);
    const startAt = vnAt(day, spec.hour, spec.minute ?? 0, now);
    const endAt = spec.days
      ? vnAt(day + spec.days - 1, spec.endHour ?? 22, 0, now)
      : new Date(startAt.getTime() + spec.hours * HOUR);
    const startDay = (startAt.getTime() - now) / DAY;
    let saleOpen = vnAt(Math.round(startDay + spec.sale[0]), 10, 0, now);
    if (saleOpen >= startAt) saleOpen = new Date(startAt.getTime() - DAY);
    const saleClose = new Date(
      Math.max(saleOpen.getTime() + HOUR, startAt.getTime() + spec.sale[1] * DAY),
    );
    const status = spec.status ?? (spec.cancelledDay !== undefined ? "CANCELLED" : "PUBLISHED");
    const createdAt = new Date(Math.min(saleOpen.getTime() - rnd.int(8, 20) * DAY, now - 3 * DAY));
    const venue = venueOf(spec.org, spec.venue);

    // Hạng vé (+ sơ đồ ghế cho sự kiện có ghế).
    const classes = [];
    let seatMap = null;
    if (spec.stadium) {
      // Sân bóng có mô hình 3D: mỗi tầng là một hạng vé, gồm nhiều Khu quanh sân.
      seatMap = { id: detId(`seatmap:${spec.key}`), stadium: true, zones: [] };
      stadiumTiers().forEach((tier, t) => {
        const [name, price] = spec.stadium[t];
        const classId = detId(`class:${spec.key}:${name}`);
        const blocks = tier.blocks.map((block) => ({
          id: detId(`block:${spec.key}:${block.name}`),
          name: block.name,
          position: block.position,
          rows: block.rows.map((row) => ({
            label: row.label,
            seats: Array.from({ length: row.seats }, (_, i) => ({
              id: detId(`seat:${spec.key}:${block.name}:${row.label}:${i + 1}`),
              no: i + 1,
            })),
          })),
        }));
        const capacity = blocks.reduce(
          (sum, b) => sum + b.rows.reduce((n, r) => n + r.seats.length, 0),
          0,
        );
        classes.push({ id: classId, name, priceVnd: price, capacity, kind: "SEATED" });
        seatMap.zones.push({
          id: detId(`zone:${spec.key}:${tier.name}`),
          name: tier.name,
          classId,
          blocks,
        });
      });
    } else if (spec.seated) {
      seatMap = { id: detId(`seatmap:${spec.key}`), zones: [] };
      let rowCode = 0;
      for (const cls of spec.seated) {
        const classId = detId(`class:${spec.key}:${cls.name}`);
        classes.push({
          id: classId,
          name: cls.name,
          priceVnd: cls.price,
          capacity: cls.rows * cls.perRow,
          kind: "SEATED",
        });
        const rows = [];
        for (let r = 0; r < cls.rows; r++) {
          const label = String.fromCharCode(65 + rowCode++);
          rows.push({
            label,
            seats: Array.from({ length: cls.perRow }, (_, i) => ({
              id: detId(`seat:${spec.key}:${label}:${i + 1}`),
              no: i + 1,
            })),
          });
        }
        seatMap.zones.push({
          id: detId(`zone:${spec.key}:${cls.name}`),
          name: cls.name,
          classId,
          blocks: [{ id: detId(`block:${spec.key}:${cls.name}`), name: "Khán phòng", rows }],
        });
      }
    } else {
      for (const cls of spec.classes) {
        classes.push({
          id: detId(`class:${spec.key}:${cls.name}`),
          name: cls.name,
          priceVnd: cls.price,
          capacity: cls.cap,
          kind: "GA",
        });
      }
    }

    const event = {
      spec,
      id,
      key: spec.key,
      org,
      organizerId: org.id,
      venue,
      title: spec.title,
      description: spec.description,
      status,
      startAt,
      endAt,
      saleOpen,
      saleClose,
      createdAt,
      submittedAt:
        spec.submittedDay !== undefined
          ? at(spec.submittedDay, 6)
          : new Date(createdAt.getTime() + rnd.int(1, 4) * DAY),
      classes,
      seatMap,
      phase: {
        id: detId(`phase:${spec.key}`),
        startsAt: saleOpen,
        endsAt: saleClose,
        queueEnabled: Boolean(spec.queue),
        admitRate: spec.queue ? 50 : 200,
        perUserLimit: spec.limit,
      },
      cancelledAt: spec.cancelledDay !== undefined ? vnAt(spec.cancelledDay, 15, 0, now) : null,
      cancelReason: spec.cancelReason ?? null,
      rejectReason: spec.rejectReason ?? null,
      products: [],
      gates: [],
    };
    // Duyệt và công bố trước ngày mở bán vài ngày.
    event.approvedAt = new Date(event.submittedAt.getTime() + rnd.int(4, 30) * HOUR);
    event.publishedAt = new Date(event.approvedAt.getTime() + rnd.int(1, 6) * HOUR);
    event.version = { DRAFT: 0, PENDING: 1, REJECTED: 2, PUBLISHED: 3, CANCELLED: 4 }[status];
    event.lifecycle =
      event.endAt.getTime() < now ? "ENDED" : event.startAt.getTime() <= now ? "LIVE" : "UPCOMING";
    plan.events.push(event);

    // Merch của sự kiện.
    for (const entry of spec.merch ?? []) {
      const [type, imageKey] = entry.split(":");
      const tpl = MERCH_TEMPLATES[type];
      const productId = detId(`product:${spec.key}:${type}`);
      const product = {
        id: productId,
        type,
        event,
        organizerId: org.id,
        name: `${tpl.name} — ${spec.title}`,
        description: tpl.description,
        category: tpl.category,
        image: imageKey ? IMG[imageKey] : tpl.image,
        createdAt: new Date(event.publishedAt.getTime() + rnd.int(1, 48) * HOUR),
        skus: tpl.variants.map((attrs, index) => {
          const suffix = Object.values(attrs).join("-") || "STD";
          return {
            id: detId(`sku:${spec.key}:${type}:${index}`),
            code: `${skuPrefix(spec.key)}-${type.toUpperCase()}-${slug(suffix)}`.slice(0, 64),
            attributes: attrs,
            priceVnd: tpl.price,
            stock: rnd.int(tpl.stock[0], tpl.stock[1]),
            sold: 0,
          };
        }),
      };
      event.products.push(product);
      plan.products.push(product);
    }
    if (spec.combo) event.combo = spec.combo;
  }

  buildOrders(plan, rnd);
  // Người mua thứ hai, chưa có đơn nào: tranh ghế, mua lại vé của buyer@, bị khóa tài khoản... Thêm sau
  // cùng và không dùng `rnd` để số liệu của những người khác giữ nguyên.
  plan.demo.buyer2 = addUser({
    email: `buyer2@${domain}`,
    kind: "buyer",
    createdAt: new Date(now - 30 * DAY),
    phone: "0912345678",
    roles: [{ role: 1 }],
    lastLoginAt: new Date(now - DAY),
  });
  return plan;
}

/**
 * Ngày diễn, tính bằng số ngày so với hôm nay (giờ VN):
 * - `nextEvening`: tối nay, hoặc tối mai nếu còn dưới 3 giờ là tới giờ diễn.
 * - `date` ("MM-DD"): sự kiện theo dịp cố định (giao thừa, Valentine). Nếu ngày gần nhất còn dưới 3 ngày
 *   hoặc xa hơn 90 ngày thì dùng `day` để dữ liệu vẫn đủ sự kiện sắp diễn ra.
 */
function eventDay(spec, now) {
  if (spec.nextEvening)
    return vnAt(0, spec.hour, spec.minute ?? 0, now).getTime() - now >= 3 * HOUR ? 0 : 1;
  if (!spec.date) return spec.day;
  const today = vnMidnight(now);
  const [month, date] = spec.date.split("-").map(Number);
  const year = new Date(today + 7 * HOUR).getUTCFullYear();
  for (const y of [year, year + 1]) {
    const offset = Math.round((Date.UTC(y, month - 1, date) - 7 * HOUR - today) / DAY);
    if (offset >= 3 && offset <= 90) return offset;
  }
  return spec.day;
}

function slug(text) {
  return (
    String(text)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/gi, "D")
      .replace(/[^A-Za-z0-9]+/g, "")
      .toUpperCase()
      .slice(0, 12) || "STD"
  );
}

// ---------------- Đơn hàng ----------------

function orderTime(rnd, from, to) {
  const span = Math.max(to - from, HOUR);
  const u = rnd.next();
  let f;
  if (u < 0.38)
    f = Math.pow(rnd.next(), 2.2) * 0.12; // cơn sốt mở bán
  else if (u < 0.78)
    f = rnd.next(); // rải đều
  else f = 1 - Math.pow(rnd.next(), 2) * 0.18; // sát ngày diễn
  // Giờ trong ngày: dồn về 9h–23h giờ VN.
  let t = from + f * span;
  const vnHour = ((((t + 7 * HOUR) % DAY) + DAY) % DAY) / HOUR;
  if (vnHour < 7) t += (9 - vnHour + rnd.next() * 3) * HOUR;
  return Math.min(Math.max(t, from), to);
}

function buildOrders(plan, rnd) {
  const now = plan.now;
  // Người mua "ruột" mua nhiều hơn: trọng số giảm dần.
  const buyerWeights = plan.buyers
    .filter((b) => b.status === "ACTIVE" && b !== plan.demo.buyer)
    .map((b, i) => [b, 1 / Math.pow(i + 10, 0.25)]);
  const demoBuyer = plan.demo.buyer;
  const demoEvents = new Set([
    "dem-trinh-mot-coi-di-ve",
    "saigon-indie-fest-vol5",
    "standup-chuyen-nguoi-sai-gon",
    "sunset-acoustic-phan-thiet",
    "luminous-ha-noi",
    "le-hoi-am-thuc-am-nhac-pho-bien",
    "acoustic-night-nhung-ban-tinh-ca",
    "christmas-symphony-gala-2026",
    "countdown-party-2027-song-am",
    "vietrun-ha-noi-marathon-2027",
    "monsoon-beats-2026",
  ]);
  let seq = 0;

  for (const event of plan.events) {
    if (event.status !== "PUBLISHED" && event.status !== "CANCELLED") continue;
    const sold = event.spec.sold ?? 0;
    const windowStart = event.saleOpen.getTime();
    const windowEnd =
      Math.min(
        event.saleClose.getTime(),
        event.status === "CANCELLED" ? event.cancelledAt.getTime() : now,
      ) -
      20 * MINUTE;
    if (sold <= 0 || windowEnd <= windowStart) continue;
    const merchSkus = event.products.flatMap((p) => p.skus.map((s) => ({ product: p, sku: s })));

    // Vé cần bán theo từng hạng.
    const pools = event.classes.map((cls) => {
      // `exactSold`: bán đúng tỉ lệ `sold` ở mọi hạng (sân 3D cần đúng khoảng 1/3 ghế trống).
      const ratio = event.spec.exactSold
        ? sold
        : Math.min(1, Math.max(0, sold * (0.85 + rnd.next() * 0.28)));
      const target = Math.round(cls.capacity * ratio);
      let seats = null;
      if (cls.kind === "SEATED") {
        const zone = event.seatMap.zones.find((z) => z.classId === cls.id);
        // `row` gồm cả Khu: hai Khu có thể cùng nhãn hàng.
        const rows = zone.blocks.flatMap((block) =>
          block.rows.map((row) => ({ ...row, key: `${block.name}:${row.label}` })),
        );
        if (event.spec.randomSeats) {
          // Ghế trống rải khắp sân: chia hàng thành nhóm 2–4 ghế liền nhau (mỗi nhóm là một đơn)
          // rồi xáo cả sân.
          const groups = [];
          for (const row of rows) {
            for (let i = 0; i < row.seats.length;) {
              const size = rnd.weighted([
                [2, 40],
                [3, 25],
                [4, 35],
              ]);
              const group = `${row.key}:${i}`;
              groups.push(row.seats.slice(i, i + size).map((s) => ({ ...s, row: row.key, group })));
              i += size;
            }
          }
          seats = groups
            .map((group) => ({ group, w: rnd.next() }))
            .sort((a, b) => a.w - b.w)
            .flatMap((x) => x.group)
            .slice(0, target);
        } else {
          // Hàng trên được chọn trước (có xáo nhẹ); ghế liền nhau theo từng hàng.
          seats = rows
            .map((row, i) => ({ row, w: i + rnd.next() * 2.5 }))
            .sort((a, b) => a.w - b.w)
            .flatMap(({ row }) => row.seats.map((s) => ({ ...s, row: row.key })))
            .slice(0, target);
        }
      }
      return { cls, remaining: target, seats, cursor: 0 };
    });

    const totalTarget = pools.reduce((a, p) => a + p.remaining, 0);
    let demoDone = !demoEvents.has(event.key);
    let guard = 0;
    while (pools.some((p) => p.remaining > 0) && guard++ < 10000) {
      const pool = rnd.weighted(pools.filter((p) => p.remaining > 0).map((p) => [p, p.remaining]));
      const maxQty = Math.min(event.phase.perUserLimit, pool.remaining, 4);
      let qty = rnd.weighted([
        [1, 30],
        [2, 46],
        [3, 11],
        [4, 13],
      ]);
      // buyer@ luôn có 2 vé mỗi sự kiện: soát hoặc rao bán một vé thì vẫn còn vé để thử tiếp.
      if (!demoDone) qty = 2;
      qty = Math.max(1, Math.min(qty, maxQty));
      // Ghế liền nhau: không cắt ngang hàng.
      let seats = null;
      if (pool.seats) {
        const first = pool.seats[pool.cursor];
        // Ghế xáo theo nhóm: cả nhóm là một đơn. Còn lại: tối đa `qty` ghế liền nhau đầu danh sách,
        // dừng ở ghế đầu tiên khác hàng (lấy ghế ở xa hơn sẽ bị bán lại ở đơn sau).
        const size = first?.group
          ? pool.seats.slice(pool.cursor).findIndex((s) => s.group !== first.group)
          : qty;
        seats = pool.seats.slice(pool.cursor, pool.cursor + (size < 0 ? pool.seats.length : size));
        const end = seats.findIndex((s) => s.row !== seats[0].row);
        if (end > 0) seats = seats.slice(0, end);
        qty = seats.length;
        pool.cursor += qty;
      }
      pool.remaining -= qty;
      const buyer = !demoDone ? demoBuyer : rnd.weighted(buyerWeights);
      demoDone = true;
      const createdAt = new Date(orderTime(rnd, windowStart, windowEnd));
      const items = [];
      const orderId = detId(`order:${event.key}:${seq}`);
      if (seats) {
        for (const seat of seats) {
          items.push({
            id: detId(`item:${orderId}:${seat.id}`),
            type: "TICKET_SEAT",
            refId: seat.id,
            quantity: 1,
            unitPrice: pool.cls.priceVnd,
            classId: pool.cls.id,
            seat,
          });
        }
      } else {
        items.push({
          id: detId(`item:${orderId}:${pool.cls.id}`),
          type: "TICKET_GA",
          refId: pool.cls.id,
          quantity: qty,
          unitPrice: pool.cls.priceVnd,
          classId: pool.cls.id,
        });
      }
      // Kèm merch (~24% đơn).
      if (merchSkus.length && rnd.chance(0.24)) {
        const picks = rnd.shuffle(merchSkus).slice(
          0,
          rnd.weighted([
            [1, 75],
            [2, 25],
          ]),
        );
        for (const { sku } of picks) {
          const quantity = Math.min(
            rnd.weighted([
              [1, 80],
              [2, 20],
            ]),
            sku.stock - sku.sold,
          );
          if (quantity <= 0) continue;
          sku.sold += quantity;
          items.push({
            id: detId(`item:${orderId}:${sku.id}`),
            type: "MERCH",
            refId: sku.id,
            quantity,
            unitPrice: sku.priceVnd,
            sku,
          });
        }
      }
      // buyer@ luôn có một món chưa nhận ở Sóng Âm để staff@ demo phát merch.
      if (
        buyer === demoBuyer &&
        event.key === "acoustic-night-nhung-ban-tinh-ca" &&
        !items.some((i) => i.type === "MERCH")
      ) {
        const { sku } = merchSkus[0];
        sku.sold += 1;
        items.push({
          id: detId(`item:${orderId}:${sku.id}`),
          type: "MERCH",
          refId: sku.id,
          quantity: 1,
          unitPrice: sku.priceVnd,
          sku,
        });
      }
      const ticketAmount = items
        .filter((i) => i.type !== "MERCH")
        .reduce((a, i) => a + i.quantity * i.unitPrice, 0);
      const merchAmount = items
        .filter((i) => i.type === "MERCH")
        .reduce((a, i) => a + i.quantity * i.unitPrice, 0);
      const paidAt = new Date(createdAt.getTime() + rnd.int(50, 420) * 1000);
      plan.orders.push({
        id: orderId,
        seq: seq++,
        event,
        buyer,
        status: "CONFIRMED",
        items,
        ticketAmount,
        merchAmount,
        total: ticketAmount + merchAmount,
        createdAt,
        paidAt,
        paymentId: detId(`payment:${orderId}`),
        bank: rnd.weighted(VNPAY_BANKS),
      });
    }

    // Đơn bỏ dở (hết hạn / hủy / thanh toán lỗi) ~ 12% số đơn thành công.
    const abandoned = Math.round((totalTarget / 2.1) * 0.12);
    for (let i = 0; i < abandoned; i++) {
      const cls = rnd.pick(event.classes);
      const createdAt = new Date(orderTime(rnd, windowStart, windowEnd));
      const outcome = rnd.weighted([
        ["EXPIRED", 70],
        ["CANCELLED", 15],
        ["FAILED_PAYMENT", 15],
      ]);
      const qty = rnd.int(1, 2);
      const orderId = detId(`order:${event.key}:${seq}`);
      let items;
      if (cls.kind === "SEATED") {
        const zone = event.seatMap.zones.find((z) => z.classId === cls.id);
        const row = rnd.pick(zone.blocks.flatMap((block) => block.rows));
        items = row.seats.slice(0, qty).map((seat) => ({
          id: detId(`item:${orderId}:${seat.id}`),
          type: "TICKET_SEAT",
          refId: seat.id,
          quantity: 1,
          unitPrice: cls.priceVnd,
          classId: cls.id,
          seat: { ...seat, row: row.label },
        }));
      } else {
        items = [
          {
            id: detId(`item:${orderId}:${cls.id}`),
            type: "TICKET_GA",
            refId: cls.id,
            quantity: qty,
            unitPrice: cls.priceVnd,
            classId: cls.id,
          },
        ];
      }
      const total = items.reduce((a, x) => a + x.quantity * x.unitPrice, 0);
      plan.orders.push({
        id: orderId,
        seq: seq++,
        event,
        buyer: rnd.weighted(buyerWeights),
        status: outcome === "CANCELLED" ? "CANCELLED" : "EXPIRED",
        failedPayment: outcome === "FAILED_PAYMENT",
        items,
        ticketAmount: total,
        merchAmount: 0,
        total,
        createdAt,
        paymentId: detId(`payment:${orderId}`),
        bank: rnd.weighted(VNPAY_BANKS),
      });
    }
  }
  plan.orders.sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq);
  // Mã giao dịch VNPay tăng dần theo thời gian, cách nhau một khoảng ngẫu nhiên (giao dịch của merchant khác).
  let txn = 14_000_000;
  for (const order of plan.orders) {
    txn += rnd.int(3, 400);
    order.txnNo = String(txn);
  }
  plan.resaleTxnStart = txn + 50_000;
}
