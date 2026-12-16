import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { PrismaService } from "../../db/prisma.service";
import { EmailVerificationMailer } from "./email-verification.mailer";

export const hashCode = (userId: string, code: string): string =>
  createHash("sha256").update(`email-otp:${userId}:${code}`).digest("hex");

const HOUR_MS = 3_600_000;

type IssueResult = { code: string } | { skipped: "COOLDOWN" | "LIMITED" };
type VerifyResult = "OK" | "INVALID" | "EXPIRED" | "LOCKED";

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: EmailVerificationMailer,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get required(): boolean {
    return this.env.EMAIL_VERIFICATION_REQUIRED === "true";
  }

  private lock(tx: Pick<PrismaService, "$queryRaw">, userId: string) {
    return tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"emailverify:" + userId}, 0))::text`;
  }

  /** Tạo mã mới (tôn trọng cooldown và giới hạn gửi theo giờ) rồi gửi mail. Lỗi gửi mail được ném ra. */
  async issue(userId: string, email: string): Promise<"SENT" | "COOLDOWN" | "LIMITED"> {
    const result = await this.prisma.$transaction(async (tx): Promise<IssueResult> => {
      await this.lock(tx, userId);
      const now = new Date();
      const previous = await tx.emailVerification.findUnique({ where: { userId } });
      let windowStartedAt = now;
      let sendsInWindow = 1;
      if (previous) {
        if (
          now.getTime() - previous.lastSentAt.getTime() <
          this.env.EMAIL_OTP_COOLDOWN_SECONDS * 1000
        )
          return { skipped: "COOLDOWN" };
        if (now.getTime() - previous.windowStartedAt.getTime() < HOUR_MS) {
          if (previous.sendsInWindow >= this.env.EMAIL_OTP_MAX_SENDS_PER_HOUR)
            return { skipped: "LIMITED" };
          windowStartedAt = previous.windowStartedAt;
          sendsInWindow = previous.sendsInWindow + 1;
        }
      }
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const data = {
        codeHash: hashCode(userId, code),
        expiresAt: new Date(now.getTime() + this.env.EMAIL_OTP_TTL_SECONDS * 1000),
        attempts: 0,
        lastSentAt: now,
        windowStartedAt,
        sendsInWindow,
      };
      await tx.emailVerification.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
      });
      return { code };
    });
    if ("skipped" in result) return result.skipped;
    await this.mailer.send(email, result.code);
    return "SENT";
  }

  /** Gửi lại mã cho email chưa xác minh. Luôn trả như nhau để không lộ email nào đã đăng ký. */
  async resend(email: string): Promise<void> {
    if (!this.required) return;
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== "ACTIVE" || user.emailVerifiedAt) return;
    await this.issue(user.id, user.email);
  }

  async verify(email: string, code: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw this.problem("INVALID");
    if (user.emailVerifiedAt) return;
    const result = await this.prisma.$transaction(async (tx): Promise<VerifyResult> => {
      await this.lock(tx, user.id);
      const row = await tx.emailVerification.findUnique({ where: { userId: user.id } });
      if (!row || row.expiresAt <= new Date()) return "EXPIRED";
      if (row.attempts >= this.env.EMAIL_OTP_MAX_ATTEMPTS) return "LOCKED";
      const expected = Buffer.from(row.codeHash);
      const actual = Buffer.from(hashCode(user.id, code));
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        await tx.emailVerification.update({
          where: { userId: user.id },
          data: { attempts: { increment: 1 } },
        });
        return "INVALID";
      }
      await tx.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: new Date(), version: { increment: 1 } },
      });
      await tx.emailVerification.delete({ where: { userId: user.id } });
      return "OK";
    });
    if (result !== "OK") throw this.problem(result);
  }

  private problem(kind: Exclude<VerifyResult, "OK">): ProblemException {
    if (kind === "EXPIRED")
      return new ProblemException(
        "CODE_EXPIRED",
        400,
        "Mã đã hết hạn hoặc chưa được gửi, hãy yêu cầu mã mới",
      );
    if (kind === "LOCKED")
      return new ProblemException(
        "TOO_MANY_ATTEMPTS",
        429,
        "Nhập sai quá số lần cho phép, hãy yêu cầu mã mới",
      );
    return new ProblemException("INVALID_CODE", 400, "Mã xác minh không đúng");
  }
}
