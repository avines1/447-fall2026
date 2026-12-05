import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/**
 * The app's one way to send email. Failed-inspection alerts to Work Control
 * and the administrator's invitations both go through it, so they share one
 * sender address and one set of settings.
 *
 * Two transports, chosen by EMAIL_TRANSPORT:
 * - smtp: sends through an SMTP server (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS).
 * - log: sends nothing and prints each email to the server console instead,
 *   for local work without an email account.
 *
 * Routes take an EmailSender as a dependency, so tests can pass a fake one.
 */

export interface EmailMessage {
  to: string | string[];
  subject: string;
  /** Plain-text body. Always sent, so every mail client can read it. */
  text: string;
  /** Optional HTML body, shown instead of the text where the client supports it. */
  html?: string;
  replyTo?: string;
  /** Files sent with the email, e.g. an inspection report PDF. */
  attachments?: EmailAttachment[];
}

export interface EmailAttachment {
  filename: string;
  content: Buffer | Uint8Array;
  /** e.g. application/pdf. Worked out from the file name when left out. */
  contentType?: string;
}

export interface SentEmail {
  messageId: string;
  /** Addresses the server accepted. */
  accepted: string[];
  /** Addresses the server refused. Empty when every recipient was accepted. */
  rejected: string[];
  /** A link to view the sent email, for test accounts that offer one (Ethereal). */
  previewUrl?: string;
}

/** What routes need: something that sends an email. */
export interface EmailSender {
  send(message: EmailMessage): Promise<SentEmail>;
}

export type EmailConfig =
  | { transport: "log"; from: string }
  | {
      transport: "smtp";
      from: string;
      host: string;
      port: number;
      /** True for implicit TLS (port 465). Otherwise STARTTLS is used when the server offers it. */
      secure: boolean;
      user?: string;
      pass?: string;
    };

/** How long one send may take before it is given up. */
const SEND_TIMEOUT_MS = 30_000;

export class EmailService implements EmailSender {
  private readonly transporter: Transporter;
  readonly from: string;
  readonly transport: EmailConfig["transport"];
  private readonly log: (line: string) => void;

  constructor(config: EmailConfig, log: (line: string) => void = console.log) {
    this.log = log;
    this.from = config.from;
    this.transport = config.transport;
    this.transporter =
      config.transport === "log"
        ? nodemailer.createTransport({ jsonTransport: true })
        : nodemailer.createTransport({
            host: config.host,
            port: config.port,
            secure: config.secure,
            auth: config.user ? { user: config.user, pass: config.pass } : undefined,
            connectionTimeout: 10_000,
            greetingTimeout: 10_000,
            socketTimeout: SEND_TIMEOUT_MS,
          });
  }

  /**
   * Reads the settings from env vars (process.env or Hono's c.env). Throws,
   * naming what is missing, when they are incomplete.
   */
  static fromEnv(env: Record<string, string | undefined>, log?: (line: string) => void): EmailService {
    return new EmailService(emailConfigFromEnv(env), log);
  }

  async send(message: EmailMessage): Promise<SentEmail> {
    const to = Array.isArray(message.to) ? message.to : [message.to];
    if (to.length === 0 || to.some((address) => !address.trim())) {
      throw new Error("An email needs at least one recipient");
    }

    let info;
    try {
      info = await this.transporter.sendMail({
        from: this.from,
        to,
        replyTo: message.replyTo,
        subject: message.subject,
        text: message.text,
        html: message.html,
        attachments: message.attachments?.map((a) => ({
          filename: a.filename,
          content: Buffer.from(a.content),
          contentType: a.contentType,
        })),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (err) {
      // The SMTP reply can echo credentials or headers; keep only the summary.
      const code = (err as { code?: string; responseCode?: number })?.code;
      const status = (err as { responseCode?: number })?.responseCode;
      throw new Error(
        `The email could not be sent${code ? ` (${code}${status ? ` ${status}` : ""})` : ""}`,
        { cause: err },
      );
    }

    if (this.transport === "log") {
      this.log(
        [
          "[email] Not sent (EMAIL_TRANSPORT=log):",
          `  From: ${this.from}`,
          `  To: ${to.join(", ")}`,
          `  Subject: ${message.subject}`,
          ...(message.attachments ?? []).map((a) => `  Attached: ${a.filename} (${a.content.byteLength} bytes)`),
          ...message.text.split("\n").map((line) => `  | ${line}`),
        ].join("\n"),
      );
    }

    const preview = nodemailer.getTestMessageUrl(info);
    return {
      messageId: info.messageId,
      accepted: (info.accepted ?? to).map(String),
      rejected: (info.rejected ?? []).map(String),
      ...(preview ? { previewUrl: preview } : {}),
    };
  }

  /** Checks that the SMTP server can be reached and accepts the login. Nothing to check for log. */
  async verify(): Promise<void> {
    if (this.transport === "log") return;
    await this.transporter.verify();
  }
}

/** Turns env vars into an EmailConfig, or throws naming every missing setting. */
export function emailConfigFromEnv(env: Record<string, string | undefined>): EmailConfig {
  const value = (name: string) => env[name]?.trim() || undefined;
  const transport = value("EMAIL_TRANSPORT") ?? (value("SMTP_HOST") ? "smtp" : undefined);
  const from = value("EMAIL_FROM");

  if (transport !== "smtp" && transport !== "log") {
    throw new Error(
      transport
        ? `EMAIL_TRANSPORT must be "smtp" or "log", not "${transport}"`
        : "Email is not configured: set EMAIL_TRANSPORT (smtp or log) and EMAIL_FROM",
    );
  }
  if (transport === "log") {
    return { transport, from: from ?? "UMBC Stormwater Map <no-reply@localhost>" };
  }

  const host = value("SMTP_HOST");
  const missing = [!from && "EMAIL_FROM", !host && "SMTP_HOST"].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`Email is not configured: set ${missing.join(" and ")}`);
  }
  const user = value("SMTP_USER");
  const pass = value("SMTP_PASS");
  if (user && !pass) throw new Error("SMTP_USER is set but SMTP_PASS is not");

  const port = Number(value("SMTP_PORT") ?? 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`SMTP_PORT must be a port number, not "${value("SMTP_PORT")}"`);
  }
  const secureSetting = value("SMTP_SECURE");
  const secure = secureSetting === undefined ? port === 465 : secureSetting === "true";

  return { transport, from: from!, host: host!, port, secure, user, pass };
}

let shared: EmailService | undefined;

/**
 * The one EmailService for the server, built from process.env on first use
 * so the app still starts on a machine with no email settings. Pass it to
 * routes as their `getEmail` dependency.
 */
export function getEmailService(): EmailService {
  return (shared ??= EmailService.fromEnv(process.env));
}
