import type { Database } from "@ticketing/outbox-inbox";
import { createTransport, type Transporter } from "nodemailer";
import type { Env } from "../config/env.schema";
import { receiptText } from "./receipt";
import { render } from "./render";

const MAX_ATTEMPTS = 5;

interface PendingEmail {
  id: string;
  email: string;
  title: string;
  body: string;
  link: string;
  payload: unknown;
}

export class EmailSender {
  private readonly transport: Transporter;

  constructor(
    private readonly env: Env,
    private readonly db: Database,
  ) {
    this.transport = createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      requireTLS: env.NODE_ENV === "production",
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 5000,
    });
  }

  /**
   * Gửi một email đang chờ; false khi không còn email nào. Giữ khóa dòng trong lúc gửi để nhiều
   * instance không gửi trùng. Email chờ quá một ngày (chưa biết địa chỉ, hoặc sự kiện cũ phát lại) bị bỏ.
   */
  sendNext(): Promise<boolean> {
    return this.db.transaction(async (exec) => {
      const [mail] = await exec.query<PendingEmail>(
        `SELECT n.id, c.email, t.title, t.body, t.link, n.payload
         FROM notifications n
         JOIN user_contacts c ON c.user_id = n.user_id
         JOIN templates t ON t.id = n.template_id
         WHERE n.channel = 'EMAIL' AND n.status = 'PENDING' AND n.next_attempt_at <= now()
           AND n.created_at > now() - interval '1 day'
         ORDER BY n.created_at LIMIT 1 FOR UPDATE OF n SKIP LOCKED`,
      );
      if (!mail) return false;
      const error = await this.send(mail);
      await exec.query(
        `UPDATE notifications SET attempts = attempts + 1,
           status = CASE WHEN $2::text IS NULL THEN 'SENT' WHEN attempts + 1 >= $3::int THEN 'FAILED' ELSE 'PENDING' END,
           next_attempt_at = now() + interval '30 seconds' * power(2, attempts)
         WHERE id = $1::uuid`,
        [mail.id, error, MAX_ATTEMPTS],
      );
      await exec.query(
        `INSERT INTO delivery_logs (notification_id, provider, status, error)
         VALUES ($1::uuid, 'SMTP', CASE WHEN $2::text IS NULL THEN 'SENT' ELSE 'FAILED' END, $2::text)`,
        [mail.id, error],
      );
      return true;
    });
  }

  /** Trả mã lỗi, hoặc null khi gửi xong. Không lưu nội dung lỗi vì có thể chứa địa chỉ email. */
  private async send(mail: PendingEmail): Promise<string | null> {
    const link = new URL(render(mail.link, mail.payload), this.env.WEB_BASE_URL).href;
    try {
      const payload = mail.body.includes("{{receipt}}")
        ? { ...(mail.payload as object), receipt: await receiptText(mail.payload, this.env) }
        : mail.payload;
      await this.transport.sendMail({
        // Cố định theo thông báo: gửi lại sau sự cố thì hộp thư nhận ra email trùng.
        messageId: `<${mail.id}@ventix>`,
        from: this.env.SMTP_FROM,
        to: mail.email,
        subject: render(mail.title, mail.payload),
        text: `${render(mail.body, payload)}\n\n${link}\n`,
      });
      return null;
    } catch (error) {
      return (error as { code?: string }).code ?? "UNKNOWN";
    }
  }
}
