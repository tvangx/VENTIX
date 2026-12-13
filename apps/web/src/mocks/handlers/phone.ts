import { HttpResponse } from "msw";
import { SERVICE_PREFIX } from "@/lib/api";
import { normalizePhone, type PhonePaths } from "@/lib/auth/phone";
import { MOCK_OTP, mockId, savePersistedUsers, state, userById } from "../db";
import { authenticate, mockService, problem } from "./typed";

// API xác thực số điện thoại ĐỀ XUẤT cho identity (chưa có trong openapi.json). Mã luôn là MOCK_OTP.

const api = mockService<PhonePaths>(SERVICE_PREFIX.identity);
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const statusOf = (phone: string | undefined) => ({
  verified: phone !== undefined,
  phone_masked: phone ? `${phone.slice(0, 3)}****${phone.slice(-3)}` : null,
});

export const phoneHandlers = [
  api.get("/v1/phone/me", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    return HttpResponse.json(statusOf(userById(auth.grant.userId)?.phone));
  }),

  api.post("/v1/phone/challenges", async ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const phone = normalizePhone((await request.json()).phone);
    if (!phone) return problem(400, "INVALID_INPUT", "Số điện thoại không hợp lệ");
    if (userById(auth.grant.userId)?.phone) {
      return problem(409, "PHONE_ALREADY_VERIFIED", "Tài khoản đã xác thực");
    }
    if ([...state.users.values()].some((user) => user.phone === phone)) {
      return problem(409, "PHONE_ALREADY_LINKED", "Số đã dùng cho tài khoản khác");
    }
    const challenge = { id: mockId("14000000"), phone, expiresAt: Date.now() + CHALLENGE_TTL_MS };
    state.phoneChallenges.set(auth.grant.userId, challenge);
    return HttpResponse.json(
      { challenge_id: challenge.id, expires_at: new Date(challenge.expiresAt).toISOString() },
      { status: 201 },
    );
  }),

  api.post("/v1/phone/verify", async ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const body = await request.json();
    const user = userById(auth.grant.userId);
    const challenge = state.phoneChallenges.get(auth.grant.userId);
    if (
      !user ||
      !challenge ||
      challenge.id !== body.challenge_id ||
      challenge.expiresAt <= Date.now() ||
      body.code !== MOCK_OTP
    ) {
      return problem(400, "OTP_INVALID_OR_EXPIRED", "Mã không đúng hoặc đã hết hạn");
    }
    user.phone = challenge.phone;
    state.phoneChallenges.delete(auth.grant.userId);
    savePersistedUsers();
    return HttpResponse.json(statusOf(user.phone));
  }),
];
