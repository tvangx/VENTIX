import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import nodemailer, { Transporter } from "nodemailer";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";

/** Gửi mã xác minh email qua SMTP (dev: Mailpit). Dùng chung biến KYC_SMTP_*. */
@Injectable()
export class EmailVerificationMailer {
  private transport?: Transporter;
  constructor(@Inject(ENV) private readonly env: Env) {}

  private get transporter(): Transporter {
    this.transport ??= nodemailer.createTransport({
      host: this.env.KYC_SMTP_HOST,
      port: this.env.KYC_SMTP_PORT,
      secure: this.env.KYC_SMTP_SECURE === "true",
      requireTLS: this.env.KYC_SMTP_REQUIRE_TLS === "true",
      auth: this.env.KYC_SMTP_USER
        ? { user: this.env.KYC_SMTP_USER, pass: this.env.KYC_SMTP_PASSWORD }
        : undefined,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 5000,
      dnsTimeout: 3000,
      logger: false,
      debug: false,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    return this.transport;
  }

  async send(email: string, code: string): Promise<void> {
    try {
      const result = await this.transporter.sendMail({
        from: this.env.KYC_SMTP_FROM,
        to: email,
        subject: "VENTIX - Mã xác minh email",
        text: `Mã xác minh email VENTIX của bạn là ${code}. Mã hết hạn sau ${Math.round(
          this.env.EMAIL_OTP_TTL_SECONDS / 60,
        )} phút. Không chia sẻ mã này với bất kỳ ai.`,
      });
      if ((result.rejected?.length ?? 0) > 0 || result.accepted?.length !== 1)
        throw new Error("RECIPIENT_REJECTED");
    } catch {
      throw new ProblemException("OTP_DELIVERY_UNAVAILABLE", 503, "Chưa gửi được mã xác minh");
    }
  }
}
