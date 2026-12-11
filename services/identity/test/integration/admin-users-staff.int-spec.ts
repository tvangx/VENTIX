import { randomUUID } from "node:crypto";
import request from "supertest";
import { PrismaService } from "../../src/db/prisma.service";
import { seedAdmin } from "../../src/modules/access/admin-seed";
import { testApp } from "../helpers/app";

const PASSWORD = "Password-for-testing-1!";

describe("admin users, staff grants and own organizer applications", () => {
  let context: Awaited<ReturnType<typeof testApp>>;
  let adminId: string;
  let adminToken: string;
  const http = () => context.app.getHttpServer();
  const query = (sql: string, params: unknown[] = []) => context.db.pool.query(sql, params);

  beforeAll(async () => {
    context = await testApp();
    await context.app.listen(0);
    adminId = await seedAdmin(context.app.get(PrismaService), "root@example.test", PASSWORD);
    adminToken = await login("root@example.test");
  });
  afterAll(async () => context?.close());

  async function login(email: string) {
    return (
      await request(http()).post("/v1/auth/login").send({ email, password: PASSWORD }).expect(200)
    ).body.access_token as string;
  }
  async function signup(prefix = "u") {
    const email = `${prefix}-${randomUUID()}@example.test`;
    const res = await request(http())
      .post("/v1/auth/register")
      .set("Idempotency-Key", randomUUID())
      .send({ email, password: PASSWORD })
      .expect(201);
    return { id: res.body.id as string, email };
  }
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const lock = (
    id: string,
    version: number,
    token = adminToken,
    key = randomUUID(),
    path = "lock",
  ) =>
    request(http())
      .post(`/v1/admin/users/${id}/${path}`)
      .set(bearer(token))
      .set("Idempotency-Key", key)
      .send({ reason: "Vi phạm điều khoản", version });

  /** Tạo organizer APPROVED với owner có token tenant. */
  async function organizerWithOwner() {
    const owner = await signup("owner");
    const ownerId = owner.id;
    const organizerId = randomUUID();
    await query(
      "INSERT INTO organizers (id, owner_user_id, company_name, status, approved_by, approved_at, updated_at) VALUES ($1,$2,'Org','APPROVED',$3,now(),now())",
      [organizerId, ownerId, adminId],
    );
    await query("INSERT INTO user_roles (user_id, role_id, organizer_id) VALUES ($1, 2, $2)", [
      ownerId,
      organizerId,
    ]);
    const global = await login(owner.email);
    const token = (
      await request(http())
        .post(`/v1/auth/tenants/${organizerId}/token`)
        .set(bearer(global))
        .expect(200)
    ).body.access_token as string;
    return { owner, organizerId, token };
  }

  describe("GET /admin/users", () => {
    it("rejects anonymous and non-admin callers", async () => {
      await request(http()).get("/v1/admin/users").expect(401);
      const user = await signup();
      await request(http())
        .get("/v1/admin/users")
        .set(bearer(await login(user.email)))
        .expect(403);
    });
    it("searches by email, filters by role/status and paginates by cursor", async () => {
      const marker = randomUUID().slice(0, 8);
      const a = await signup(`find${marker}`);
      await signup(`find${marker}`);
      await signup(`find${marker}`);
      const page1 = await request(http())
        .get("/v1/admin/users")
        .query({ q: marker.toUpperCase(), limit: 2 })
        .set(bearer(adminToken))
        .expect(200);
      expect(page1.body.data).toHaveLength(2);
      expect(page1.body.next_cursor).toEqual(expect.any(String));
      const page2 = await request(http())
        .get("/v1/admin/users")
        .query({ q: marker, limit: 2, cursor: page1.body.next_cursor })
        .set(bearer(adminToken))
        .expect(200);
      expect(page2.body.data).toHaveLength(1);
      expect(page2.body.next_cursor).toBeNull();
      const ids = [...page1.body.data, ...page2.body.data].map((u: { id: string }) => u.id);
      expect(new Set(ids).size).toBe(3);
      expect(ids).toContain(a.id);
      expect(page1.body.data[0]).toEqual(
        expect.objectContaining({
          status: "ACTIVE",
          providers: ["password"],
          roles: ["USER"],
          memberships: [],
          last_login_at: null,
          version: 0,
        }),
      );
      const admins = await request(http())
        .get("/v1/admin/users")
        .query({ role: "ADMIN" })
        .set(bearer(adminToken))
        .expect(200);
      expect(admins.body.data.map((u: { id: string }) => u.id)).toEqual([adminId]);
      const locked = await request(http())
        .get("/v1/admin/users")
        .query({ q: marker, status: "LOCKED" })
        .set(bearer(adminToken))
        .expect(200);
      expect(locked.body.data).toEqual([]);
    });
    it("treats % in q literally and validates parameters", async () => {
      const res = await request(http())
        .get("/v1/admin/users")
        .query({ q: "%" })
        .set(bearer(adminToken))
        .expect(200);
      expect(res.body.data).toEqual([]);
      await request(http())
        .get("/v1/admin/users")
        .query({ status: "WHATEVER" })
        .set(bearer(adminToken))
        .expect(400);
      await request(http())
        .get("/v1/admin/users")
        .query({ limit: 1000 })
        .set(bearer(adminToken))
        .expect(400);
    });
  });

  describe("GET /admin/users/:id", () => {
    it("returns detail with sessions and applications, 404 when unknown", async () => {
      const user = await signup();
      await login(user.email);
      const res = await request(http())
        .get(`/v1/admin/users/${user.id}`)
        .set(bearer(adminToken))
        .expect(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          id: user.id,
          kyc_status: "NONE",
          active_sessions: 1,
          organizer_applications: [],
          locked_at: null,
        }),
      );
      expect(res.body.last_login_at).toEqual(expect.any(String));
      const missing = await request(http())
        .get(`/v1/admin/users/${randomUUID()}`)
        .set(bearer(adminToken))
        .expect(404);
      expect(missing.body.code).toBe("USER_NOT_FOUND");
      await request(http()).get("/v1/admin/users/not-a-uuid").set(bearer(adminToken)).expect(400);
    });
  });

  describe("lock / unlock", () => {
    it("locks: revokes sessions, blocks login with USER_LOCKED, audits via outbox; unlock restores", async () => {
      const user = await signup();
      const agent = request.agent(http());
      await agent
        .post("/v1/auth/login")
        .send({ email: user.email, password: PASSWORD })
        .expect(200);
      const key = randomUUID();
      const locked = await lock(user.id, 0, adminToken, key).expect(200);
      expect(locked.body).toEqual(
        expect.objectContaining({ id: user.id, status: "LOCKED", version: 1 }),
      );
      expect(
        (
          await query(
            "SELECT count(*)::int c FROM refresh_tokens WHERE user_id=$1 AND revoked_at IS NULL",
            [user.id],
          )
        ).rows[0].c,
      ).toBe(0);
      await agent.post("/v1/auth/refresh").expect(401);
      const denied = await request(http())
        .post("/v1/auth/login")
        .send({ email: user.email, password: PASSWORD })
        .expect(403);
      expect(denied.body.code).toBe("USER_LOCKED");
      const wrong = await request(http())
        .post("/v1/auth/login")
        .send({ email: user.email, password: "Wrong-password-1!" })
        .expect(401);
      expect(wrong.body.code).toBe("INVALID_CREDENTIALS");
      // Replay cùng key: cùng kết quả, không ghi thêm.
      expect((await lock(user.id, 0, adminToken, key).expect(200)).body).toEqual(locked.body);
      // Key mới khi đã LOCKED: no-op, không sai version.
      expect((await lock(user.id, 0).expect(200)).body.version).toBe(1);
      const audits = await query(
        "SELECT payload FROM outbox_events WHERE event_type='AuditRecorded' AND message_key=$1",
        [user.id],
      );
      expect(audits.rows).toHaveLength(1);
      expect(audits.rows[0].payload.data).toEqual(
        expect.objectContaining({
          actor_id: adminId,
          action: "USER_LOCKED",
          resource_type: "user",
        }),
      );
      const unlocked = await lock(user.id, 1, adminToken, randomUUID(), "unlock").expect(200);
      expect(unlocked.body).toEqual(expect.objectContaining({ status: "ACTIVE", version: 2 }));
      await request(http())
        .post("/v1/auth/login")
        .send({ email: user.email, password: PASSWORD })
        .expect(200);
      const detail = await request(http())
        .get(`/v1/admin/users/${user.id}`)
        .set(bearer(adminToken))
        .expect(200);
      expect(detail.body.locked_at).toBeNull();
    });
    it("rejects self-lock, stale version, non-admin, missing reason/key and unknown user", async () => {
      const self = await lock(adminId, 0).expect(409);
      expect(self.body.code).toBe("CANNOT_LOCK_SELF");
      const user = await signup();
      const stale = await lock(user.id, 7).expect(409);
      expect(stale.body.code).toBe("USER_VERSION_CONFLICT");
      await lock(user.id, 0, await login(user.email)).expect(403);
      await request(http())
        .post(`/v1/admin/users/${user.id}/lock`)
        .set(bearer(adminToken))
        .send({ reason: "x", version: 0 })
        .expect(400);
      await request(http())
        .post(`/v1/admin/users/${user.id}/lock`)
        .set(bearer(adminToken))
        .set("Idempotency-Key", randomUUID())
        .send({ reason: "  ", version: 0 })
        .expect(400);
      await lock(randomUUID(), 0).expect(404);
      expect((await query("SELECT status FROM users WHERE id=$1", [user.id])).rows[0].status).toBe(
        "ACTIVE",
      );
    });
    it("lets only one of two concurrent lock requests change state and write one audit", async () => {
      const user = await signup();
      const results = await Promise.all([lock(user.id, 0), lock(user.id, 0), lock(user.id, 0)]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(
        (await query("SELECT version FROM users WHERE id=$1", [user.id])).rows[0].version,
      ).toBe(1);
      expect(
        (
          await query(
            "SELECT count(*)::int c FROM outbox_events WHERE event_type='AuditRecorded' AND message_key=$1",
            [user.id],
          )
        ).rows[0].c,
      ).toBe(1);
    });
  });

  describe("organizer staff", () => {
    it("grants idempotently, lists, exposes membership in /auth/me and revokes idempotently", async () => {
      const { organizerId, token } = await organizerWithOwner();
      const staff = await signup("staff");
      const post = () =>
        request(http())
          .post(`/v1/organizers/${organizerId}/staff`)
          .set(bearer(token))
          .send({ email: staff.email.toUpperCase() });
      const first = await post().expect(201);
      expect(first.body).toEqual(
        expect.objectContaining({
          user_id: staff.id,
          email: staff.email,
          organizer_id: organizerId,
          role: "STAFF",
        }),
      );
      expect((await post().expect(201)).body).toEqual(first.body);
      const list = await request(http())
        .get(`/v1/organizers/${organizerId}/staff`)
        .set(bearer(token))
        .expect(200);
      expect(list.body.data).toHaveLength(1);
      const me = await request(http())
        .get("/v1/auth/me")
        .set(bearer(await login(staff.email)))
        .expect(200);
      expect(me.body.memberships).toEqual([{ organizer_id: organizerId, role: "STAFF" }]);
      const tenant = await request(http())
        .post(`/v1/auth/tenants/${organizerId}/token`)
        .set(bearer(await login(staff.email)))
        .expect(200);
      expect(tenant.body.access_token).toEqual(expect.any(String));
      expect(
        (
          await query(
            "SELECT count(*)::int c FROM outbox_events WHERE event_type='AuditRecorded' AND message_key=$1",
            [organizerId],
          )
        ).rows[0].c,
      ).toBe(1);
      await request(http())
        .delete(`/v1/organizers/${organizerId}/staff/${staff.id}`)
        .set(bearer(token))
        .expect(204);
      await request(http())
        .delete(`/v1/organizers/${organizerId}/staff/${staff.id}`)
        .set(bearer(token))
        .expect(204);
      expect(
        (
          await request(http())
            .get(`/v1/organizers/${organizerId}/staff`)
            .set(bearer(token))
            .expect(200)
        ).body.data,
      ).toEqual([]);
      await request(http())
        .post(`/v1/auth/tenants/${organizerId}/token`)
        .set(bearer(await login(staff.email)))
        .expect(403);
      const actions = await query(
        "SELECT payload->'data'->>'action' a FROM outbox_events WHERE event_type='AuditRecorded' AND message_key=$1 ORDER BY created_at",
        [organizerId],
      );
      expect(actions.rows.map((r) => r.a)).toEqual(["STAFF_GRANTED", "STAFF_REVOKED"]);
    });
    it("returns clear errors for unknown email, locked user, other organizer's staff and bad input", async () => {
      const a = await organizerWithOwner();
      const b = await organizerWithOwner();
      const grant = (org: typeof a, email: string) =>
        request(http())
          .post(`/v1/organizers/${org.organizerId}/staff`)
          .set(bearer(org.token))
          .send({ email });
      expect((await grant(a, "ghost@example.test").expect(404)).body.code).toBe("USER_NOT_FOUND");
      await grant(a, "not-an-email").expect(400);
      const locked = await signup();
      await lock(locked.id, 0).expect(200);
      expect((await grant(a, locked.email).expect(409)).body.code).toBe("USER_NOT_ACTIVE");
      const staff = await signup();
      await grant(a, staff.email).expect(201);
      expect((await grant(b, staff.email).expect(409)).body.code).toBe("STAFF_SCOPE_CONFLICT");
      // Revoke của organizer khác không đụng tới staff của A.
      await request(http())
        .delete(`/v1/organizers/${b.organizerId}/staff/${staff.id}`)
        .set(bearer(b.token))
        .expect(204);
      expect(
        (
          await request(http())
            .get(`/v1/organizers/${a.organizerId}/staff`)
            .set(bearer(a.token))
            .expect(200)
        ).body.data,
      ).toHaveLength(1);
    });
    it("enforces tenant and role: other organizer, plain user, staff and admin", async () => {
      const a = await organizerWithOwner();
      const b = await organizerWithOwner();
      const target = await signup();
      const url = (org: string) => `/v1/organizers/${org}/staff`;
      expect(
        (await request(http()).get(url(a.organizerId)).set(bearer(b.token)).expect(403)).body.code,
      ).toBe("TENANT_MISMATCH");
      await request(http())
        .post(url(a.organizerId))
        .set(bearer(b.token))
        .send({ email: target.email })
        .expect(403);
      await request(http())
        .delete(`${url(a.organizerId)}/${target.id}`)
        .set(bearer(b.token))
        .expect(403);
      await request(http())
        .get(url(a.organizerId))
        .set(bearer(await login(target.email)))
        .expect(403);
      await request(http()).get(url(a.organizerId)).expect(401);
      const staff = await signup();
      await request(http())
        .post(url(a.organizerId))
        .set(bearer(a.token))
        .send({ email: staff.email })
        .expect(201);
      const staffToken = (
        await request(http())
          .post(`/v1/auth/tenants/${a.organizerId}/token`)
          .set(bearer(await login(staff.email)))
          .expect(200)
      ).body.access_token;
      await request(http()).get(url(a.organizerId)).set(bearer(staffToken)).expect(403);
      // Admin quản lý được staff của mọi organizer; organizer không tồn tại → 404.
      await request(http()).get(url(a.organizerId)).set(bearer(adminToken)).expect(200);
      const viaAdmin = await signup();
      await request(http())
        .post(url(b.organizerId))
        .set(bearer(adminToken))
        .send({ email: viaAdmin.email })
        .expect(201);
      await request(http()).get(url(randomUUID())).set(bearer(adminToken)).expect(404);
      await request(http())
        .get("/v1/organizers/not-a-uuid/staff")
        .set(bearer(adminToken))
        .expect(400);
    });
    it("refuses to grant on a PENDING organizer", async () => {
      const owner = await signup();
      const organizerId = randomUUID();
      await query(
        "INSERT INTO organizers (id, owner_user_id, company_name, updated_at) VALUES ($1,$2,'Pending Org',now())",
        [organizerId, owner.id],
      );
      const res = await request(http())
        .post(`/v1/organizers/${organizerId}/staff`)
        .set(bearer(adminToken))
        .send({ email: owner.email })
        .expect(409);
      expect(res.body.code).toBe("ORGANIZER_NOT_APPROVED");
    });
  });

  describe("own organizer applications", () => {
    const apply = (token: string, key = randomUUID()) =>
      request(http())
        .post("/v1/organizer-applications")
        .set(bearer(token))
        .set("Idempotency-Key", key)
        .send({ company_name: "Cty A" });
    it("lists own applications (newest first, only own) and requires auth", async () => {
      const user = await signup();
      const other = await signup();
      const token = await login(user.email);
      expect(
        (await request(http()).get("/v1/organizer-applications/me").set(bearer(token)).expect(200))
          .body,
      ).toEqual({ data: [] });
      const created = await apply(token).expect(201);
      await apply(await login(other.email)).expect(201);
      const mine = await request(http())
        .get("/v1/organizer-applications/me")
        .set(bearer(token))
        .expect(200);
      expect(mine.body.data).toHaveLength(1);
      expect(mine.body.data[0]).toEqual(
        expect.objectContaining({ id: created.body.id, status: "PENDING", documents: [] }),
      );
      await request(http()).get("/v1/organizer-applications/me").expect(401);
    });
    it("rejects a second PENDING application with 409, even with a new key or concurrently", async () => {
      const user = await signup();
      const token = await login(user.email);
      const key = randomUUID();
      const first = await apply(token, key).expect(201);
      expect((await apply(token, key).expect(201)).body).toEqual(first.body);
      const dup = await apply(token).expect(409);
      expect(dup.body.code).toBe("ORGANIZER_APPLICATION_PENDING");
      const racer = await signup();
      const racerToken = await login(racer.email);
      const results = await Promise.all([apply(racerToken), apply(racerToken), apply(racerToken)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      expect(
        (await query("SELECT count(*)::int c FROM organizers WHERE owner_user_id=$1", [racer.id]))
          .rows[0].c,
      ).toBe(1);
    });
    it("allows re-applying after rejection", async () => {
      const user = await signup();
      const token = await login(user.email);
      const first = await apply(token).expect(201);
      await request(http())
        .patch(`/v1/admin/organizer-applications/${first.body.id}`)
        .set(bearer(adminToken))
        .send({ decision: "REJECTED", version: 0 })
        .expect(200);
      await apply(token).expect(201);
      expect(
        (await request(http()).get("/v1/organizer-applications/me").set(bearer(token)).expect(200))
          .body.data,
      ).toHaveLength(2);
    });
  });
});
