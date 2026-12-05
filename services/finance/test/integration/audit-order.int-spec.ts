import { randomUUID } from "node:crypto";
import { newMessage } from "@ticketing/event-contracts";
import request from "supertest";
import { fixture } from "../support/finance";

interface AuditPageBody {
  items: { id: string }[];
  next_cursor: string | null;
}

describe("Audit list sắp theo id số (issue #146)", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  const total = 25;
  beforeAll(async () => {
    f = await fixture();
    for (let i = 0; i < total; i++)
      await f.deliver(
        newMessage("AuditRecorded", {
          actor_id: null,
          action: "ORDER_TEST",
          resource_type: "test",
          resource_id: randomUUID(),
        }),
      );
  });
  afterAll(async () => {
    await f?.close();
  });

  it("một trang lớn hơn 10 dòng trả id tăng dần theo số, không theo chữ", async () => {
    const api = request(f.app.getHttpServer());
    const res = await api
      .get(`/v1/admin/audit?limit=${total}&action=ORDER_TEST`)
      .set("Authorization", `Bearer ${await f.token(["ADMIN"])}`)
      .expect(200);
    const ids = (res.body as AuditPageBody).items.map((r) => Number(r.id));
    expect(ids).toHaveLength(total);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  it("đi hết các trang bằng cursor (limit 4) không bỏ sót, không trùng dòng", async () => {
    const api = request(f.app.getHttpServer());
    const token = await f.token(["ADMIN"]);
    const seen: number[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 20; guard++) {
      const url: string = `/v1/admin/audit?limit=4&action=ORDER_TEST${cursor ? `&cursor=${cursor}` : ""}`;
      const res = await api.get(url).set("Authorization", `Bearer ${token}`).expect(200);
      const body = res.body as AuditPageBody;
      seen.push(...body.items.map((r) => Number(r.id)));
      cursor = body.next_cursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(total);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(new Set(seen).size).toBe(total);
    expect(seen[total - 1] - seen[0]).toBe(total - 1);
  });
});
