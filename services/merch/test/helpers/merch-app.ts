import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createLogger, loadEnv } from "@ticketing/common";
import { SignJWT, decodeJwt, exportSPKI, generateKeyPair } from "jose";
import request from "supertest";
import { createApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import { testDatabase } from "./database";

export const PRODUCTS = "/v1/organizer/products";
export const CATEGORY = "40000000-0000-4000-8000-000000000001";

/**
 * event-service giả: trả sự kiện khi `organizer_id` trong token là chủ, ngược lại 404. Kiêm ticket-service
 * giả: `gates/me` trả sự kiện mà nhân viên (`sub`) được phân công.
 */
async function startFakeEvents() {
  const owners = new Map<string, string>();
  const assigned = new Map<string, string[]>();
  const state = { status: null as number | null };
  const server = createServer((req, res) => {
    const id = /^\/v1\/organizer\/events\/([0-9a-f-]+)$/.exec(req.url ?? "")?.[1] ?? "";
    const claims = decodeJwt((req.headers.authorization ?? "").replace("Bearer ", ""));
    if (req.url?.startsWith("/v1/gates/me")) {
      const items = (assigned.get(claims.sub ?? "") ?? []).map((event_id) => ({ event_id }));
      res.writeHead(state.status ?? 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items, next_cursor: null }));
      return;
    }
    const owned = owners.has(id) && owners.get(id) === claims.organizer_id;
    res.writeHead(state.status ?? (owned ? 200 : 404), { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    owners,
    assigned,
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export async function merchApp(extraEnv: Record<string, string> = {}) {
  const db = await testDatabase();
  const events = await startFakeEvents();
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const env = loadEnv(envSchema, {
    NODE_ENV: "test",
    DATABASE_URL: db.url,
    EVENT_INTERNAL_URL: events.url,
    TICKET_INTERNAL_URL: events.url,
    AUTH_ISSUER: "https://identity.test",
    AUTH_AUDIENCE: "ticketing-api",
    AUTH_PUBLIC_KEY_PEM: await exportSPKI(publicKey),
    ...extraEnv,
  });
  const app = await createApp(env, createLogger("test", { level: "silent" }));
  await app.listen(0, "127.0.0.1");
  const http = request(await app.getUrl());

  const token = (organizerId?: string, roles = ["ORGANIZER"], userId: string = randomUUID()) =>
    new SignJWT({ roles, organizer_id: organizerId })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject(userId)
      .setIssuer(env.AUTH_ISSUER)
      .setAudience(env.AUTH_AUDIENCE)
      .setExpirationTime("5m")
      .sign(privateKey);

  /** Organizer mới kèm một sự kiện của họ và hàm gọi API đã gắn token. */
  async function organizer() {
    const organizerId = randomUUID();
    const eventId = randomUUID();
    events.owners.set(eventId, organizerId);
    const bearer = `Bearer ${await token(organizerId)}`;
    const send = (
      method: "post" | "patch" | "delete",
      path: string,
      body?: object,
      key: string = randomUUID(),
    ) => http[method](path).set("Authorization", bearer).set("Idempotency-Key", key).send(body);
    const get = (path: string) => http.get(path).set("Authorization", bearer);
    const product = async (input: object = {}) => {
      const res = await send("post", PRODUCTS, {
        event_id: eventId,
        category_id: CATEGORY,
        name: "Áo thun",
        ...input,
      }).expect(201);
      return res.body as { id: string; version: number };
    };
    const sku = async (productId: string, input: object = {}) => {
      const res = await send("post", `${PRODUCTS}/${productId}/skus`, {
        sku_code: `SKU-${randomUUID().toUpperCase()}`,
        attributes: { size: "M" },
        price_vnd: 250_000,
        on_hand: 10,
        low_stock_threshold: 2,
        ...input,
      }).expect(201);
      return res.body as { id: string; version: number; sku_code: string };
    };
    return { organizerId, eventId, send, get, product, sku };
  }

  return {
    db,
    events,
    http,
    token,
    organizer,
    async close() {
      await app.close();
      await events.close();
      await db.close();
    },
  };
}

export type MerchApp = Awaited<ReturnType<typeof merchApp>>;
