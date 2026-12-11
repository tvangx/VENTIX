import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { createLogger, loadEnv } from "@ticketing/common";
import { exportSPKI, generateKeyPair, KeyLike, SignJWT } from "jose";
import request from "supertest";
import { createApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import { RecommenderJob } from "../../src/modules/recommend/recommend.job";
import { AiDb, startAiDb } from "../support/ai-db";

/**
 * AI-03 qua HTTP thật + pgvector (Testcontainers): migration seed thể loại, job tính sẵn với
 * Embedder Mock, rồi các API gợi ý không bao giờ trả sự kiện đã hủy/đã đóng bán/đã diễn ra.
 * Dữ liệu là dữ liệu tổng hợp của test (synthetic = true).
 */
const DAY = 86_400_000;
const at = (days: number): string => new Date(Date.now() + days * DAY).toISOString();

interface Fixture {
  id: string;
  ref: string;
}

describe("recommendations HTTP (integration)", () => {
  let db: AiDb;
  let app: INestApplication;
  const ev: Record<string, Fixture> = {};
  const merch: Record<string, Fixture> = {};
  let privateKey: KeyLike;

  const sign = (userId: string): Promise<string> =>
    new SignJWT({ roles: ["USER"] })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setSubject(userId)
      .setIssuer("https://identity.test")
      .setAudience("ticketing-api")
      .setExpirationTime("5m")
      .sign(privateKey);

  async function insertItem(
    type: "EVENT" | "MERCH",
    title: string,
    opts: { status?: string; startsAt?: string; metadata?: Record<string, unknown> } = {},
  ): Promise<Fixture> {
    const fixture = { id: randomUUID(), ref: randomUUID() };
    await db.admin.query(
      `INSERT INTO items (id, item_type, ref_id, title, content, status, starts_at, metadata, synthetic)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, true)`,
      [
        fixture.id,
        type,
        fixture.ref,
        title,
        `${title}. Sự kiện tổng hợp cho test.`,
        opts.status ?? "ACTIVE",
        opts.startsAt ?? null,
        JSON.stringify(opts.metadata ?? {}),
      ],
    );
    return fixture;
  }

  async function purchase(item: Fixture): Promise<void> {
    await db.admin.query(
      `INSERT INTO interactions (user_id, item_id, kind, order_id, synthetic)
       VALUES ($1, $2, 'PURCHASE', $3, true)`,
      [randomUUID(), item.id, randomUUID()],
    );
  }

  beforeAll(async () => {
    db = await startAiDb();
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const env = loadEnv(envSchema, {
      NODE_ENV: "test",
      PORT: "3999",
      DATABASE_URL: db.appUrl,
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
      LLM_PROVIDER: "mock",
    });
    app = await createApp(env, createLogger("ai-test", { level: "silent" }));
    await app.init();

    ev.bolero1 = await insertItem("EVENT", "Đêm nhạc bolero trữ tình Hoa Sứ", {
      startsAt: at(10),
      metadata: { sale_ends_at: at(5) },
    });
    ev.bolero2 = await insertItem("EVENT", "Liveshow bolero trữ tình Hoa Sứ mùa thu", {
      startsAt: at(12),
    });
    ev.rock = await insertItem("EVENT", "Đại nhạc hội rock ngoài trời", { startsAt: at(15) });
    ev.cancelled = await insertItem("EVENT", "Đêm nhạc bolero trữ tình Hoa Sứ đã hủy", {
      status: "HIDDEN",
      startsAt: at(20),
      metadata: { cancelled: true },
    });
    ev.saleClosed = await insertItem("EVENT", "Đêm nhạc bolero trữ tình Hoa Sứ hết bán", {
      startsAt: at(8),
      metadata: { sale_ends_at: at(-1) },
    });
    ev.past = await insertItem("EVENT", "Đêm nhạc bolero trữ tình Hoa Sứ năm ngoái", {
      startsAt: at(-1),
    });
    merch.soldOut = await insertItem("MERCH", "Áo thun Hoa Sứ", {
      metadata: { event_id: ev.bolero1.ref, available: 0 },
    });
    merch.inStock = await insertItem("MERCH", "Lightstick Hoa Sứ", {
      metadata: { event_id: ev.bolero1.ref, available: 5 },
    });
    merch.neighbor = await insertItem("MERCH", "Poster mùa thu", {
      metadata: { event_id: ev.bolero2.ref, available: 2 },
    });
    await purchase(ev.rock);
    await purchase(ev.rock);
    await purchase(ev.bolero2);

    const result = await app.get(RecommenderJob).run();
    expect(result).toMatchObject({ status: "done", embedFailed: false });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await db?.admin.end();
    await db?.container.stop();
  });

  const excluded = (): string[] => [ev.cancelled!.ref, ev.saleClosed!.ref, ev.past!.ref];

  it("job infers categories and lists only recommendable events per category", async () => {
    const res = await request(app.getHttpServer()).get("/v1/categories").expect(200);
    const counts = Object.fromEntries(
      (res.body.items as Array<{ slug: string; event_count: number }>).map((c) => [
        c.slug,
        c.event_count,
      ]),
    );
    expect(Object.keys(counts)).toHaveLength(8);
    expect(counts["bolero-tru-tinh"]).toBe(2);
    expect(counts.rock).toBe(1);
  });

  it("similar returns the closest event first and never excluded ones", async () => {
    const res = await request(app.getHttpServer())
      .get(`/v1/recommendations/similar?event_id=${ev.bolero1!.ref}&k=5`)
      .expect(200);
    const refs = (res.body.items as Array<{ ref_id: string }>).map((i) => i.ref_id);
    expect(res.body.items[0]).toMatchObject({ ref_id: ev.bolero2!.ref, source: "neighbors" });
    expect(refs).not.toContain(ev.bolero1!.ref);
    for (const ref of excluded()) expect(refs).not.toContain(ref);
  });

  it("unknown event falls back to trending (cold start)", async () => {
    const res = await request(app.getHttpServer())
      .get(`/v1/recommendations/similar?event_id=${randomUUID()}`)
      .expect(200);
    expect(res.body.items[0]).toMatchObject({ ref_id: ev.rock!.ref, source: "trending" });
  });

  it("trending ranks by recent purchases and excludes closed events", async () => {
    const res = await request(app.getHttpServer()).get("/v1/recommendations/trending").expect(200);
    const refs = (res.body.items as Array<{ ref_id: string }>).map((i) => i.ref_id);
    expect(refs.slice(0, 2)).toEqual([ev.rock!.ref, ev.bolero2!.ref]);
    for (const ref of excluded()) expect(refs).not.toContain(ref);
  });

  it("merch puts in-stock items first, including merch of similar events", async () => {
    const res = await request(app.getHttpServer())
      .get(`/v1/recommendations/merch?event_id=${ev.bolero1!.ref}`)
      .expect(200);
    expect((res.body.items as Array<{ ref_id: string }>).map((i) => i.ref_id)).toEqual([
      merch.inStock!.ref,
      merch.neighbor!.ref,
      merch.soldOut!.ref,
    ]);
  });

  it("same-event merch with real interest gets score > 1 and ranks first among in-stock", async () => {
    const extra = await insertItem("MERCH", "Quạt cầm tay Hoa Sứ", {
      metadata: { event_id: ev.bolero1!.ref, available: 3 },
    });
    await db.admin.query(
      `INSERT INTO interactions (anonymous_id, item_id, kind, synthetic) VALUES ($1, $2, 'CLICK', true)`,
      [randomUUID(), extra.id],
    );
    const res = await request(app.getHttpServer())
      .get(`/v1/recommendations/merch?event_id=${ev.bolero1!.ref}`)
      .expect(200);
    const items = res.body.items as Array<{ ref_id: string; score: number }>;
    expect(items[0]).toMatchObject({ ref_id: extra.ref });
    expect(items[0]!.score).toBeGreaterThan(1);
    expect(items.find((i) => i.ref_id === merch.inStock!.ref)?.score).toBe(1);
  });

  it("category scope=all keeps closed/past events (catalog filter) but never cancelled ones", async () => {
    const refsOf = async (query: string): Promise<string[]> =>
      (
        (await request(app.getHttpServer()).get(`/v1/categories/bolero-tru-tinh/events${query}`))
          .body.items as Array<{ ref_id: string }>
      ).map((i) => i.ref_id);
    const recommendable = await refsOf("?k=50");
    const all = await refsOf("?k=50&scope=all");
    expect(recommendable).not.toContain(ev.saleClosed!.ref);
    expect(all).toEqual(
      expect.arrayContaining([ev.saleClosed!.ref, ev.past!.ref, ...recommendable]),
    );
    expect(all).not.toContain(ev.cancelled!.ref);
  });

  it("unknown category is a 404 problem+json", async () => {
    const res = await request(app.getHttpServer())
      .get("/v1/categories/khong-co/events")
      .expect(404);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.body.code).toBe("CATEGORY_NOT_FOUND");
  });

  it("for-you requires a JWT (problem+json 401)", async () => {
    const res = await request(app.getHttpServer()).get("/v1/recommendations/me").expect(401);
    expect(res.headers["content-type"]).toContain("application/problem+json");
  });

  it("for-you explains picks from the caller's own history and never returns seen/excluded events", async () => {
    const userId = randomUUID();
    // VIEW (trọng số 1) để không đổi thứ hạng của test thịnh hành ở trên.
    await db.admin.query(
      `INSERT INTO interactions (user_id, item_id, kind, synthetic) VALUES ($1, $2, 'VIEW', true)`,
      [userId, ev.bolero1!.id],
    );
    const res = await request(app.getHttpServer())
      .get("/v1/recommendations/me?k=5")
      .set("Authorization", `Bearer ${await sign(userId)}`)
      .expect(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const items = res.body.items as Array<{ ref_id: string; reason: Record<string, string> }>;
    expect(items[0]).toMatchObject({
      ref_id: ev.bolero2!.ref,
      source: "neighbors",
      reason: { code: "SIMILAR_TO", anchor_event_id: ev.bolero1!.ref },
    });
    expect(items[0]!.reason.text).toContain("Vì bạn đã xem");
    const refs = items.map((i) => i.ref_id);
    expect(refs).not.toContain(ev.bolero1!.ref);
    for (const ref of excluded()) expect(refs).not.toContain(ref);
  });

  it("ALSO_BOUGHT needs >= 3 co-buyers; below that the reason never mentions other buyers", async () => {
    // Đặt cuối file: thêm lượt mua làm đổi thịnh hành của các test phía trên.
    const p = await insertItem("EVENT", "Giải đấu thể thao điện tử mùa đông", { startsAt: at(30) });
    const q = await insertItem("EVENT", "Triển lãm tranh sơn mài phố cổ", { startsAt: at(31) });
    const r = await insertItem("EVENT", "Hội chợ ẩm thực đường phố", { startsAt: at(32) });
    const buy = (userId: string, item: Fixture): Promise<unknown> =>
      db.admin.query(
        `INSERT INTO interactions (user_id, item_id, kind, order_id, synthetic)
         VALUES ($1, $2, 'PURCHASE', $3, true)`,
        [userId, item.id, randomUUID()],
      );
    for (let i = 0; i < 3; i += 1) {
      const buyer = randomUUID();
      await buy(buyer, p);
      await buy(buyer, q);
    }
    const lone = randomUUID();
    await buy(lone, p);
    await buy(lone, r);
    expect(await app.get(RecommenderJob).run()).toMatchObject({ status: "done" });

    const userId = randomUUID();
    await db.admin.query(
      `INSERT INTO interactions (user_id, item_id, kind, synthetic) VALUES ($1, $2, 'VIEW', true)`,
      [userId, p.id],
    );
    const res = await request(app.getHttpServer())
      .get("/v1/recommendations/me?k=10")
      .set("Authorization", `Bearer ${await sign(userId)}`)
      .expect(200);
    const byRef = new Map(
      (
        res.body.items as Array<{ ref_id: string; source: string; reason: Record<string, string> }>
      ).map((i) => [i.ref_id, i]),
    );
    expect(byRef.get(q.ref)).toMatchObject({
      source: "neighbors",
      reason: { code: "ALSO_BOUGHT", anchor_event_id: p.ref },
    });
    expect(byRef.get(q.ref)!.reason.text).toContain("cũng mua");
    // P–R chỉ có 1 người mua chung: vẫn là hàng xóm (xếp hạng không đổi) nhưng không nói "người mua…".
    expect(byRef.get(r.ref)).toMatchObject({ source: "neighbors" });
    expect(byRef.get(r.ref)!.reason.code).not.toBe("ALSO_BOUGHT");
    expect(byRef.get(r.ref)!.reason.text).not.toContain("cũng mua");
  }, 120_000);
});
