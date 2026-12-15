// identity_db: người dùng, vai trò, hồ sơ ban tổ chức (kèm giấy phép PDF trên MinIO).
// Ghi thẳng DB của identity (script dev) để đặt được ngày tạo lịch sử; mật khẩu băm argon2id như identity.
import { randomUUID } from "node:crypto";
import { HOUR, info, insertMany, requireFrom, tx } from "../lib/core.mjs";
import { BUCKETS, licensePdf, putObject } from "../lib/storage.mjs";

const argon2 = requireFrom("services/identity")("argon2");
const hashOf = (password) =>
  argon2.hash(password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });

export async function seedIdentity(plan, { password, adminPassword }) {
  const [userHash, adminHash] = await Promise.all([hashOf(password), hashOf(adminPassword)]);
  const users = plan.users.map((u) => ({
    id: u.id,
    email: u.email,
    phone: u.phone,
    password_hash: u === plan.admin ? adminHash : userHash,
    status: u.status,
    email_verified_at: new Date(u.createdAt.getTime() + 5 * 60_000),
    created_at: u.createdAt,
    updated_at: u.lockedAt ?? u.lastLoginAt ?? u.createdAt,
    version: u.status === "LOCKED" ? 1 : 0,
    last_login_at: u.lastLoginAt,
    locked_at: u.lockedAt ?? null,
    locked_by: u.lockedAt ? plan.admin.id : null,
    lock_reason: u.lockReason ?? null,
  }));
  const organizers = plan.organizers.map((o) => ({
    id: o.id,
    owner_user_id: o.ownerId,
    company_name: o.company,
    tax_code: o.tax,
    status: o.status,
    approved_by: o.status === "APPROVED" ? plan.admin.id : null,
    approved_at: o.approvedAt,
    created_at: o.createdAt,
    updated_at: o.approvedAt ?? o.decidedAt ?? o.createdAt,
    version: o.status === "PENDING" ? 0 : 1,
  }));
  const documents = [];
  for (const org of plan.organizers) {
    if (!org.tax) continue; // hộ kinh doanh bị từ chối vì thiếu giấy phép
    const key = `organizers/${org.id}/${randomUUID()}.pdf`;
    await putObject(BUCKETS.docs, key, licensePdf(org.company, org.tax), "application/pdf");
    documents.push({
      id: randomUUID(),
      organizer_id: org.id,
      doc_type: "BUSINESS_LICENSE",
      object_key: key,
      created_at: new Date(org.createdAt.getTime() + HOUR),
    });
  }
  const roles = plan.users.flatMap((u) =>
    u.roles.map((r) => ({
      user_id: u.id,
      role_id: r.role,
      organizer_id: r.organizerId ?? null,
      created_at: r.organizerId
        ? (plan.organizers.find((o) => o.id === r.organizerId)?.approvedAt ?? u.createdAt)
        : u.createdAt,
    })),
  );
  await tx("identity", async (client) => {
    await insertMany(client, "users", users);
    await insertMany(client, "organizers", organizers);
    await insertMany(client, "organizer_documents", documents);
    await insertMany(client, "user_roles", roles);
  });
  info(
    `${users.length} người dùng (${plan.buyers.length} khách, ${[...plan.staff.values()].flat().length} nhân viên), ` +
      `${organizers.length} hồ sơ ban tổ chức, ${documents.length} giấy phép`,
  );
}
