import type {
  BookingSchemas,
  FinanceSchemas,
  IdentitySchemas,
  MerchSchemas,
  ResaleSchemas,
  TicketSchemas,
} from "@/lib/api";
import type { components as AiSchemas } from "@/lib/api/generated/ai";
import { initialOrganizerState, type OrganizerMockState } from "./organizer-store";
import { seedEvents, seedMerch, type SeedEvent, type SeedSalePhase } from "./seed";
import { FOOTBALL_EVENT_ID, isStadiumSeatSold } from "./stadium-layout";

// Trạng thái giả lập của backend cho MSW: chỉ nằm trong bộ nhớ trình duyệt/tiến trình test.
// Không phải nguồn sự thật nào; tải lại trang thì mất (trừ phiên đăng nhập và tài khoản, xem persist).

/** Mã OTP KYC trong mock (thật: gửi qua email, xem ở Mailpit). */
export const MOCK_OTP = "123456";
export const DEMO_PASSWORD = "ventix-demo-2026";
export const DEMO_ORGANIZER_ID = "10000000-0000-4000-8000-000000000001";
export const DEMO_USERS = {
  user: { id: "00000000-0000-4000-8000-0000000000a1", email: "user@ventix.test" },
  organizer: { id: "00000000-0000-4000-8000-0000000000a2", email: "organizer@ventix.test" },
  staff: { id: "00000000-0000-4000-8000-0000000000a3", email: "staff@ventix.test" },
  admin: { id: "00000000-0000-4000-8000-0000000000a4", email: "admin@ventix.test" },
  google: { id: "00000000-0000-4000-8000-0000000000a5", email: "google.user@ventix.test" },
} as const;

/** Thời gian sống của access token mock, khớp identity (900 giây). */
export const ACCESS_TOKEN_TTL_SEC = 900;
/** TTL giữ ghế 10 phút (plan T-202). */
export const HOLD_TTL_MS = 10 * 60 * 1000;
/** Đơn chờ thanh toán; con số chỉ dùng cho mock. */
export const ORDER_TTL_MS = 15 * 60 * 1000;
/** VAT 10%: giả định phát triển của ADR-0012, giá đã gồm VAT. */
const VAT_RATE_BPS = 1000n;

type Membership = IdentitySchemas["schemas"]["MembershipDto"];
type Application = IdentitySchemas["schemas"]["ApplicationResponseDto"];
type DocumentMeta = IdentitySchemas["schemas"]["DocumentResponseDto"];
type DeadLetterRow = FinanceSchemas["schemas"]["DeadLetterRow"];
type AuditRow = FinanceSchemas["schemas"]["AuditRow"];

export interface MockUser {
  id: string;
  email: string;
  password: string | null;
  roles: string[];
  memberships: Membership[];
  /** Quản lý người dùng (đề xuất #192); thiếu thì coi như ACTIVE, version 0. */
  status?: "ACTIVE" | "LOCKED";
  version?: number;
  created_at?: string;
  last_login_at?: string | null;
  locked_at?: string | null;
  lock_reason?: string | null;
  /** false = chờ xác minh email (mock: mã luôn là MOCK_OTP); thiếu là đã xác minh. */
  email_verified?: boolean;
  /** Số điện thoại đã xác thực; thiếu là chưa xác thực. */
  phone?: string;
}

export interface AccessGrant {
  userId: string;
  organizerId: string | null;
  expiresAt: number;
}

export interface MockSeat {
  id: string;
  ticket_class_id: string;
}

export interface MockOrder {
  id: string;
  user_id: string;
  event_id: string;
  seat_ids: string[];
  ga_items: BookingSchemas["schemas"]["GaItemDto"][];
  merch_items: BookingSchemas["schemas"]["MerchItemDto"][];
  status: "AWAITING_PAYMENT" | "CONFIRMED";
  ticket_amount_vnd: number;
  merch_amount_vnd: number;
  total_amount_vnd: number;
  expires_at: string;
}

export type MockResaleOrder = ResaleSchemas["schemas"]["ResaleOrderView"] & {
  buyer_id: string;
  seller_id: string;
};

export interface MockRefund {
  id: string;
  payment_id: string;
  purpose: "ORDER" | "RESALE";
  order_id: string | null;
  resale_order_id: string | null;
  batch_id: string | null;
  amount_vnd: string;
  reason: string;
  status: "PENDING" | "PROCESSING" | "SUCCEEDED" | "NEEDS_MANUAL";
  attempts: number;
  next_attempt_at: string | null;
  last_error: string | null;
  provider_refund_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface MockReconciliationRun {
  id: string;
  trigger: "SCHEDULED" | "MANUAL";
  status: "RUNNING" | "COMPLETED" | "ABORTED";
  run_at: string;
  finished_at: string | null;
  scanned: number;
  matched: number;
  mismatched: number;
  applied: number;
  errored: number;
  requested_by: string | null;
}

export interface MockReconciliationDiscrepancy {
  id: string;
  run_id: string;
  payment_id: string;
  purpose: "ORDER" | "RESALE";
  order_id: string | null;
  resale_order_id: string | null;
  provider: "VNPAY" | "MOCK";
  kind: "STATUS_MISMATCH" | "AMOUNT_MISMATCH" | "NOT_FOUND_AT_GATEWAY" | "GATEWAY_ATTENTION";
  resolution: "APPLIED" | "OPEN";
  local_status: string;
  gateway_status: string;
  local_amount_vnd: string;
  gateway_amount_vnd: string | null;
  seen_count: number;
  last_seen_at: string;
  created_at: string;
}

export type MockCombo = (typeof seedMerch)["combos"][number];

export type MockTicket = TicketSchemas["schemas"]["TicketView"] & { user_id: string };

export interface IdempotentEntry {
  fingerprint: string;
  body: unknown;
}

export type SeatDelta = `${"H" | "A" | "S"}:${string}`;
type SeatListener = (deltas: SeatDelta[]) => void;

export type MockProduct = MerchSchemas["schemas"]["ProductResponse"];
export type MockSku = MerchSchemas["schemas"]["SkuResponse"];
export type MockPickup = MerchSchemas["schemas"]["MyPickupResponse"] & {
  user_id: string;
  organizer_id: string;
  handover_key?: string;
};

export type MockKbDocument = AiSchemas["schemas"]["KbDocumentDetail"];

/** Cổng soát vé của ticket-service; vé đã gán giữ ở đây để không lọt vào ví của người mua. */
export interface MockGate {
  id: string;
  event_id: string;
  name: string;
  staff_user_ids: string[];
  ticket_ids: string[];
}

interface MockState {
  users: Map<string, MockUser>;
  tokens: Map<string, AccessGrant>;
  /** Thay cho cookie HttpOnly ventix_refresh: mock chỉ có một trình duyệt. */
  refreshUserId: string | null;
  idempotency: Map<string, IdempotentEntry>;
  applications: Map<string, Application>;
  documents: Map<string, DocumentMeta[]>;
  holds: Map<string, Map<string, { userId: string; expiresAt: number }>>;
  sold: Map<string, Set<string>>;
  orders: Map<string, MockOrder>;
  /** ID đơn có thông báo đã đọc. */
  readNotifications: Set<string>;
  payments: Map<string, { orderId: string; amount: number }>;
  /** KYC theo user id: đã xác thực chưa và lượt gửi mã đang chờ (mock: mã luôn là MOCK_OTP). */
  kyc: Map<string, { verified: boolean; challenge: { id: string; expiresAt: number } | null }>;
  /** Lượt gửi mã xác thực số điện thoại đang chờ, theo user id. */
  phoneChallenges: Map<string, { id: string; phone: string; expiresAt: number }>;
  /** Khoản hoàn tiền của payment-service (Admin xem, lọc theo trạng thái). */
  refunds: MockRefund[];
  /** Đối soát payment với cổng thanh toán (ADR-0031): các đợt và chênh lệch của từng đợt. */
  reconciliation: {
    runs: MockReconciliationRun[];
    discrepancies: MockReconciliationDiscrepancy[];
  };
  tickets: MockTicket[];
  gates: MockGate[];
  listings: ResaleSchemas["schemas"]["ListingView"][];
  /** Đơn mua lại vé (S-405): người mua, người bán và trạng thái escrow. */
  resaleOrders: Map<string, MockResaleOrder>;
  queues: Map<string, string[]>;
  admissions: Map<string, { userId: string; eventId: string; expiresAt: number }>;
  dlq: DeadLetterRow[];
  audit: AuditRow[];
  /** Sản phẩm và kho của merch-service. */
  merch: { products: MockProduct[]; skus: MockSku[]; combos: MockCombo[] };
  /** Mã nhận merch tại quầy của các đơn đã thanh toán. */
  pickups: MockPickup[];
  /** API organizer của event-service (V-203). */
  organizer: OrganizerMockState;
  /** Quyết toán (T-406): tài khoản ngân hàng, đợt payout, đối soát, công nợ. */
  finance: MockFinanceState;
  /** Kho tri thức AI (AI-05): tài liệu chính sách/FAQ cho quản trị viên. */
  kbDocuments: Map<string, MockKbDocument>;
}

type FinanceSchemasT = FinanceSchemas["schemas"];
export interface MockFinanceState {
  /** Tài khoản mặc định theo organizer_id; số đầy đủ giữ riêng để Admin xem khi chuyển khoản. */
  defaultAccounts: Map<string, FinanceSchemasT["OrganizerBankAccountResponse"] & { full: string }>;
  /** Tài khoản riêng theo event_id. */
  eventAccounts: Map<string, FinanceSchemasT["OrganizerBankAccountResponse"] & { full: string }>;
  payouts: Map<string, FinanceSchemasT["PayoutDetailResponse"] & { full: string }>;
  /** Đơn đã nằm trong một đợt quyết toán còn hiệu lực. */
  settledOrders: Set<string>;
  platformAccount: FinanceSchemasT["PlatformBankAccountResponse"] | null;
  settlements: FinanceSchemasT["ProviderSettlementResponse"][];
  /** Công nợ phải thu từ cổng thanh toán; null = mock không giới hạn (số liệu cũ của test). */
  providerReceivable: number | null;
  clawbacks: FinanceSchemasT["ClawbackResponse"][];
  /** Chênh lệch sổ cái cần xử lý (GET /v1/admin/finance/discrepancies). */
  discrepancies: FinanceSchemasT["FinanceDiscrepancyResponse"][];
  /** Tài khoản nhận tiền của người bán resale theo user_id (số đầy đủ giữ riêng cho Admin xem). */
  sellerAccounts: Map<string, FinanceSchemasT["SellerAccountResponse"] & { full: string }>;
  /** Payout resale (ADR-0025) theo id; `account_full` là số tài khoản đã chụp khi duyệt/trả lại. */
  resalePayouts: Map<string, FinanceSchemasT["ResalePayoutResponse"] & { account_full?: string }>;
}

export const mockConfig = {
  /** Nhịp đẩy vị trí hàng chờ (thật: 1 giây). Test đặt nhỏ để chạy nhanh. */
  queueTickMs: 1000,
  /** Số lượt "waiting" trước khi được vào (mock). */
  queueSteps: 3,
  /** Nơi lưu phiên + tài khoản qua lần tải lại trang; null trong test. */
  storage: null as Storage | null,
  /** Đồng hồ của mock (tình trạng mở bán phụ thuộc thời điểm). Test thay bằng mốc cố định. */
  now: (): number => Date.now(),
};

const STORAGE_KEY = "ventix.mock.v1";
let counter = 0;

/** UUID dạng v4 hợp lệ, tất định theo bộ đếm để dễ đọc khi debug. */
export function mockId(prefix = "90000000"): string {
  counter += 1;
  return `${prefix}-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
}

export function randomToken(): string {
  return `mock.${crypto.randomUUID()}`;
}

function hex(value: number, width: number): string {
  return value.toString(16).padStart(width, "0");
}

// ---------- Sự kiện, ghế ----------

export function findEvent(eventId: string): SeedEvent | undefined {
  return seedEvents.find((event) => event.id === eventId);
}

/** Đợt bán đang mở tại `now`, nếu không có thì đợt gần nhất sắp mở (mock luôn cho bán để làm UI). */
export function currentPhase(event: SeedEvent, now = Date.now()): SeedSalePhase {
  const phases = [...event.sale_phases].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const active = phases.find(
    (phase) => Date.parse(phase.starts_at) <= now && now < Date.parse(phase.ends_at),
  );
  const upcoming = phases.find((phase) => Date.parse(phase.starts_at) > now);
  return active ?? upcoming ?? (phases[phases.length - 1] as SeedSalePhase);
}

const seatCache = new Map<string, MockSeat[]>();

/**
 * Ghế giả cho hạng SEATED: event-service chưa có seat map (S-202), nên sinh ID tất định
 * `34000000-0000-4000-8<số sự kiện>-<số ghế>` theo thứ tự hạng vé và `capacity`.
 */
export function seatsOf(eventId: string): MockSeat[] {
  const cached = seatCache.get(eventId);
  if (cached) return cached;
  const index = seedEvents.findIndex((event) => event.id === eventId);
  const event = seedEvents[index];
  if (!event) return [];
  const seats: MockSeat[] = [];
  for (const ticketClass of event.ticket_classes) {
    if (ticketClass.kind !== "SEATED") continue;
    for (let i = 0; i < ticketClass.capacity; i += 1) {
      seats.push({
        id: `34000000-0000-4000-8${hex(index + 1, 3)}-${hex(seats.length + 1, 12)}`,
        ticket_class_id: ticketClass.id,
      });
    }
  }
  seatCache.set(eventId, seats);
  return seats;
}

export function seatById(eventId: string, seatId: string): MockSeat | undefined {
  const seats = seatsOf(eventId);
  const match = /-([0-9a-f]{12})$/.exec(seatId);
  const seat = match ? seats[parseInt(match[1] as string, 16) - 1] : undefined;
  return seat?.id === seatId ? seat : undefined;
}

export function priceOf(eventId: string, ticketClassId: string): number {
  return findEvent(eventId)?.ticket_classes.find((tc) => tc.id === ticketClassId)?.price_vnd ?? 0;
}

export function skuById(skuId: string) {
  return state.merch.skus.find((sku) => sku.id === skuId);
}

export function skuBelongsToEvent(skuId: string, eventId: string): boolean {
  const sku = skuById(skuId);
  const product = sku && state.merch.products.find((p) => p.id === sku.product_id);
  return product?.event_id === eventId;
}

/** Ghế đang giữ còn hiệu lực của một sự kiện (dọn ghế hết hạn khi đọc). */
export function activeHolds(eventId: string, now = Date.now()) {
  let holds = state.holds.get(eventId);
  if (!holds) {
    holds = new Map();
    state.holds.set(eventId, holds);
  }
  for (const [seatId, hold] of holds) {
    if (hold.expiresAt <= now) holds.delete(seatId);
  }
  return holds;
}

export function soldSeats(eventId: string): Set<string> {
  let sold = state.sold.get(eventId);
  if (!sold) {
    // Một phần ghế đã bán sẵn để seat map có màu "đã bán" khi demo.
    const isSold =
      eventId === FOOTBALL_EVENT_ID ? isStadiumSeatSold : (index: number) => index % 9 === 4;
    sold = new Set(
      seatsOf(eventId)
        .filter((_seat, i) => isSold(i))
        .map((seat) => seat.id),
    );
    state.sold.set(eventId, sold);
  }
  return sold;
}

const seatListeners = new Map<string, Set<SeatListener>>();

export function onSeatChange(eventId: string, listener: SeatListener): () => void {
  const listeners = seatListeners.get(eventId) ?? new Set();
  listeners.add(listener);
  seatListeners.set(eventId, listeners);
  return () => listeners.delete(listener);
}

export function emitSeatChange(eventId: string, deltas: SeatDelta[]): void {
  if (deltas.length === 0) return;
  for (const listener of seatListeners.get(eventId) ?? []) listener(deltas);
}

// ---------- Tài khoản, token ----------

export function issueAccessToken(userId: string, organizerId: string | null = null): string {
  const token = randomToken();
  state.tokens.set(token, {
    userId,
    organizerId,
    expiresAt: Date.now() + ACCESS_TOKEN_TTL_SEC * 1000,
  });
  return token;
}

export function userById(userId: string): MockUser | undefined {
  for (const user of state.users.values()) if (user.id === userId) return user;
  return undefined;
}

/** Role hiệu lực của token: role toàn cục + role trong tenant khi token đã chọn organizer. */
export function rolesOf(grant: AccessGrant): string[] {
  const user = userById(grant.userId);
  if (!user) return [];
  const tenantRoles = user.memberships
    .filter((m) => m.organizer_id === grant.organizerId)
    .map((m) => m.role);
  return [...new Set([...user.roles, ...tenantRoles])];
}

export function setRefreshSession(userId: string | null): void {
  state.refreshUserId = userId;
  persist();
}

// ---------- Finance ----------

/** Chia gross gồm VAT thành net + vat theo công thức half-up của ADR-0012. */
export function splitVat(gross: number): { net: string; vat: string } {
  const g = BigInt(gross);
  const net = (g * 10000n + (10000n + VAT_RATE_BPS) / 2n) / (10000n + VAT_RATE_BPS);
  return { net: net.toString(), vat: (g - net).toString() };
}

// ---------- Khởi tạo, lưu tạm ----------

function demoUser(
  key: keyof typeof DEMO_USERS,
  roles: string[],
  memberships: Membership[] = [],
): MockUser {
  const { id, email } = DEMO_USERS[key];
  return { id, email, password: key === "google" ? null : DEMO_PASSWORD, roles, memberships };
}

/** Người dùng mua vé giả lập để thử tìm kiếm, lọc và phân trang ở trang quản lý người dùng. */
function sampleBuyers(): MockUser[] {
  const names = ["an", "binh", "chi", "dung", "giang", "ha", "hieu", "hoa", "khanh", "lan"];
  return Array.from({ length: 30 }, (_, i) => {
    const name = names[i % names.length] ?? "khach";
    return {
      id: `00000000-0000-4000-8000-00000000b${String(i).padStart(3, "0")}`,
      email: `${name}.${i + 1}@khach.test`,
      password: DEMO_PASSWORD,
      roles: ["USER"],
      memberships: [],
      status: i % 11 === 10 ? ("LOCKED" as const) : ("ACTIVE" as const),
      version: 0,
      created_at: new Date(Date.UTC(2026, 9, 1 + i, 3)).toISOString(),
      last_login_at: i % 4 === 0 ? null : new Date(Date.UTC(2026, 10, 1 + i, 9)).toISOString(),
    };
  });
}

function initialState(): MockState {
  const users = [
    demoUser("user", ["USER"]),
    demoUser(
      "organizer",
      ["USER"],
      [{ organizer_id: DEMO_ORGANIZER_ID, role: "ORGANIZER" as const }],
    ),
    demoUser("staff", ["USER"], [{ organizer_id: DEMO_ORGANIZER_ID, role: "STAFF" as const }]),
    demoUser("admin", ["USER", "ADMIN"]),
    demoUser("google", ["USER"]),
    ...sampleBuyers(),
  ];
  const pendingId = "10000000-0000-4000-8000-0000000000f1";
  const now = new Date().toISOString();
  return {
    users: new Map(users.map((user) => [user.email, user])),
    tokens: new Map(),
    refreshUserId: null,
    idempotency: new Map(),
    applications: new Map([
      [
        pendingId,
        {
          id: pendingId,
          owner_user_id: DEMO_USERS.user.id,
          company_name: "Công ty TNHH Sự Kiện Mẫu",
          tax_code: "0312345678",
          status: "PENDING",
          version: 1,
          created_at: now,
          approved_at: null,
        },
      ],
    ]),
    documents: new Map([
      [pendingId, [{ id: mockId("11000000"), doc_type: "BUSINESS_LICENSE", created_at: now }]],
    ]),
    holds: new Map(),
    sold: new Map(),
    orders: new Map(),
    readNotifications: new Set(),
    payments: new Map(),
    refunds: [],
    reconciliation: { runs: [], discrepancies: [] },
    kyc: new Map(),
    phoneChallenges: new Map(),
    tickets: [],
    gates: [],
    listings: [],
    pickups: [],
    resaleOrders: new Map(),
    queues: new Map(),
    admissions: new Map(),
    merch: {
      combos: seedMerch.combos.map((combo) => ({ ...combo, items: [...combo.items] })),
      products: seedMerch.products.map((product) => ({
        ...product,
        image_url: null,
        thumbnail_url: null,
        version: 0,
        created_at: now,
        updated_at: now,
      })),
      skus: seedMerch.skus.map((sku) => ({
        ...sku,
        reserved: 0,
        available: sku.on_hand,
        version: 0,
        created_at: now,
        updated_at: now,
      })),
    },
    organizer: initialOrganizerState(DEMO_ORGANIZER_ID),
    finance: {
      defaultAccounts: new Map(),
      eventAccounts: new Map(),
      payouts: new Map(),
      settledOrders: new Set(),
      platformAccount: null,
      settlements: [],
      providerReceivable: null,
      clawbacks: [],
      discrepancies: [],
      sellerAccounts: new Map(),
      resalePayouts: new Map(),
    },
    dlq: [
      {
        id: "12000000-0000-4000-8000-000000000001",
        topic: "booking.order.dlq",
        partition: 0,
        offset: "42",
        original_topic: "booking.order",
        message_id: "12100000-0000-4000-8000-000000000001",
        message_key: null,
        payload: btoa('{"note":"mock"}'),
        headers: {},
        error: "SCHEMA_INVALID: missing field total_amount_vnd",
        status: "PENDING",
        created_at: now,
        updated_at: now,
        version: 1,
      },
    ],
    audit: [
      {
        id: "1",
        message_id: "12200000-0000-4000-8000-000000000001",
        actor_id: DEMO_USERS.admin.id,
        action: "ORGANIZER_APPROVED",
        resource_type: "organizer",
        resource_id: DEMO_ORGANIZER_ID,
        before_state: { status: "PENDING" },
        after_state: { status: "APPROVED" },
        prev_hash: "0".repeat(64),
        hash: "a".repeat(64),
        created_at: now,
      },
    ],
    kbDocuments: new Map<string, MockKbDocument>([
      [
        "13000000-0000-4000-8000-000000000001",
        {
          id: "13000000-0000-4000-8000-000000000001",
          event_id: null,
          title: "Chính sách giữ ghế và thanh toán",
          source: "policy-seat-hold",
          source_url: "/about#faq",
          content:
            "## Thời gian giữ ghế\nMỗi phiên giữ ghế tối đa 10 phút.\n\n## Hạn thanh toán\nĐơn hàng chưa thanh toán sau 15 phút sẽ tự hủy.",
          trusted: true,
          status: "ACTIVE",
          version: 1,
          chunk_count: 2,
          embedded_chunk_count: 2,
          created_at: now,
          updated_at: now,
        },
      ],
      [
        "13000000-0000-4000-8000-000000000002",
        {
          id: "13000000-0000-4000-8000-000000000002",
          event_id: null,
          title: "Chính sách hoàn tiền khi sự kiện bị hủy",
          source: "policy-refund",
          source_url: "/about#faq",
          content: "## Sự kiện bị hủy\nMọi đơn đã thanh toán được hoàn tiền tự động 100%.",
          trusted: true,
          status: "ACTIVE",
          version: 1,
          chunk_count: 1,
          embedded_chunk_count: 1,
          created_at: now,
          updated_at: now,
        },
      ],
    ]),
  };
}

interface Persisted {
  refreshUserId: string | null;
  users: MockUser[];
}

function persist(): void {
  try {
    const data: Persisted = {
      refreshUserId: state.refreshUserId,
      users: [...state.users.values()],
    };
    mockConfig.storage?.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Trình duyệt chặn storage: chỉ mất phiên khi tải lại, mock vẫn chạy.
  }
}

function restore(): void {
  try {
    const raw = mockConfig.storage?.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as Persisted;
    for (const user of data.users) state.users.set(user.email, user);
    state.refreshUserId = data.refreshUserId;
  } catch {
    // Dữ liệu cũ hỏng: bỏ qua, dùng trạng thái mặc định.
  }
}

export let state: MockState = initialState();

/** Gọi khi khởi động worker để khôi phục phiên đăng nhập sau khi tải lại trang. */
export function restoreMockState(storage: Storage | null): void {
  mockConfig.storage = storage;
  restore();
}

/** Trả về trạng thái ban đầu (dùng giữa các test). */
export function resetMockState(): void {
  counter = 0;
  state = initialState();
  seatListeners.clear();
  try {
    mockConfig.storage?.removeItem(STORAGE_KEY);
  } catch {
    // Không quan trọng với mock.
  }
}

export function savePersistedUsers(): void {
  persist();
}
