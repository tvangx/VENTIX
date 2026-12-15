import { totp } from "../lib/check-in";

// Vé mẫu của bản mock. Mã bí mật ở đây là giả, chỉ dùng để thử app khi chưa nối backend.

export const DEMO_EVENT = {
  id: "30000000-0000-4000-8000-000000000001",
  title: "Sóng Âm Live Concert 2026",
};
export const DEMO_GATES = [
  { id: "40000000-0000-4000-8000-00000000000a", event_id: DEMO_EVENT.id, name: "Cổng A" },
  { id: "40000000-0000-4000-8000-00000000000b", event_id: DEMO_EVENT.id, name: "Cổng B" },
];

export interface DemoTicket {
  id: string;
  label: string;
  gate_id: string;
  /** Hoàn tiền sau khi máy đã tải gói vé. */
  revoked?: boolean;
  /** Đã vào bằng máy khác; máy này chỉ biết khi hỏi máy chủ. */
  usedElsewhere?: boolean;
  /** Mã QR chụp lại từ trước nên mã 6 số đã hết hạn. */
  stale?: boolean;
}

const ticket = (n: number, label: string, gate: 0 | 1, extra: Partial<DemoTicket> = {}) => ({
  id: `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  label,
  gate_id: (DEMO_GATES[gate] as (typeof DEMO_GATES)[number]).id,
  ...extra,
});

export const DEMO_TICKETS: readonly DemoTicket[] = [
  ticket(1, "Cổng A · vé 1", 0),
  ticket(2, "Cổng A · vé 2", 0),
  ticket(3, "Cổng A · vé 3", 0),
  ticket(4, "Cổng B · vé 1", 1),
  ticket(5, "Cổng B · vé 2", 1),
  ticket(6, "Cổng A · đã vào ở máy khác", 0, { usedElsewhere: true }),
  ticket(7, "Cổng A · đã hoàn tiền", 0, { revoked: true }),
  ticket(8, "Cổng A · ảnh chụp mã cũ", 0, { stale: true }),
];

export interface DemoPickup {
  code: string;
  label: string;
  status: "PENDING" | "PICKED_UP" | "CANCELLED";
  /** Sự kiện mà nhân viên mẫu không được phân công. */
  otherEvent?: boolean;
  items: { name: string; attributes: Record<string, string>; quantity: number }[];
}

/** Đơn merch mẫu: đơn combo, đơn chỉ có merch và các trường hợp không được phát. */
export const DEMO_PICKUPS: readonly DemoPickup[] = [
  {
    code: "C0MB0AVEX1",
    label: "Đơn combo: áo + lightstick",
    status: "PENDING",
    items: [
      { name: "Áo thun Sóng Âm", attributes: { size: "L", color: "Đen" }, quantity: 1 },
      { name: "Lightstick Sóng Âm", attributes: {}, quantity: 2 },
    ],
  },
  {
    code: "MERCH0NLY2",
    label: "Đơn chỉ mua merch: 3 poster",
    status: "PENDING",
    items: [{ name: "Poster Sóng Âm", attributes: { size: "A2" }, quantity: 3 }],
  },
  {
    code: "DANHAN0003",
    label: "Đã nhận ở quầy khác",
    status: "PICKED_UP",
    items: [{ name: "Áo thun Sóng Âm", attributes: { size: "M", color: "Đen" }, quantity: 1 }],
  },
  {
    code: "H0ANT1EN04",
    label: "Đã hoàn tiền",
    status: "CANCELLED",
    items: [{ name: "Lightstick Sóng Âm", attributes: {}, quantity: 1 }],
  },
  {
    code: "SKKHAC0005",
    label: "Đơn của sự kiện không được phân công",
    status: "PENDING",
    otherEvent: true,
    items: [{ name: "Mũ bucket", attributes: {}, quantity: 1 }],
  },
];

export const demoPickupQr = ({ code }: DemoPickup) => `VENTIX-MERCH:${code}`;

/** Khóa TOTP 20 byte, suy ra từ mã vé để app và trang tạo QR mẫu luôn khớp nhau. */
export const demoSecret = (id: string) => new TextEncoder().encode(`demo-ticket-${id.slice(-8)}`);

/** Nội dung mã QR như trang "Vé của tôi" đang hiện. */
export async function demoQr({ id, stale }: DemoTicket, now = Date.now()): Promise<string> {
  const token = await totp(demoSecret(id), stale ? now - 3_600_000 : now);
  return JSON.stringify({ version: 1, ticket_id: id, secret_version: 1, token });
}
