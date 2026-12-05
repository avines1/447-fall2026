import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { EmailService, emailConfigFromEnv } from "./email_service";

describe("emailConfigFromEnv", () => {
  test("is not configured when nothing is set", () => {
    assert.throws(() => emailConfigFromEnv({}), /set EMAIL_TRANSPORT/);
  });

  test("names every missing SMTP setting", () => {
    assert.throws(() => emailConfigFromEnv({ EMAIL_TRANSPORT: "smtp" }), /EMAIL_FROM and SMTP_HOST/);
  });

  test("refuses an unknown transport", () => {
    assert.throws(() => emailConfigFromEnv({ EMAIL_TRANSPORT: "carrier-pigeon" }), /"smtp" or "log"/);
  });

  test("uses SMTP when SMTP_HOST is set, on port 587 with STARTTLS by default", () => {
    const config = emailConfigFromEnv({
      EMAIL_FROM: "Map <map@example.edu>",
      SMTP_HOST: "smtp.example.edu",
      SMTP_USER: "map",
      SMTP_PASS: "secret",
    });
    assert.deepEqual(config, {
      transport: "smtp",
      from: "Map <map@example.edu>",
      host: "smtp.example.edu",
      port: 587,
      secure: false,
      user: "map",
      pass: "secret",
    });
  });

  test("uses implicit TLS on port 465 unless SMTP_SECURE says otherwise", () => {
    const base = { EMAIL_FROM: "map@example.edu", SMTP_HOST: "smtp.example.edu" };
    assert.equal((emailConfigFromEnv({ ...base, SMTP_PORT: "465" }) as { secure: boolean }).secure, true);
    assert.equal((emailConfigFromEnv({ ...base, SMTP_PORT: "465", SMTP_SECURE: "false" }) as { secure: boolean }).secure, false);
  });

  test("refuses a bad port and a user without a password", () => {
    const base = { EMAIL_FROM: "map@example.edu", SMTP_HOST: "smtp.example.edu" };
    assert.throws(() => emailConfigFromEnv({ ...base, SMTP_PORT: "abc" }), /SMTP_PORT/);
    assert.throws(() => emailConfigFromEnv({ ...base, SMTP_USER: "map" }), /SMTP_PASS/);
  });
});

describe("EmailService with EMAIL_TRANSPORT=log", () => {
  test("prints the email instead of sending it", async () => {
    const lines: string[] = [];
    const email = EmailService.fromEnv({ EMAIL_TRANSPORT: "log", EMAIL_FROM: "Map <map@example.edu>" }, (l) => lines.push(l));
    const sent = await email.send({ to: "workcontrol@example.edu", subject: "BMP failed", text: "Line one\nLine two" });

    assert.ok(sent.messageId);
    assert.deepEqual(sent.accepted, ["workcontrol@example.edu"]);
    assert.deepEqual(sent.rejected, []);
    const printed = lines.join("\n");
    assert.match(printed, /To: workcontrol@example\.edu/);
    assert.match(printed, /Subject: BMP failed/);
    assert.match(printed, /\| Line two/);
  });

  test("lists attachments by name and size", async () => {
    const lines: string[] = [];
    const email = EmailService.fromEnv({ EMAIL_TRANSPORT: "log" }, (l) => lines.push(l));
    await email.send({
      to: "workcontrol@example.edu",
      subject: "s",
      text: "t",
      attachments: [{ filename: "inspection-1.pdf", content: Buffer.from("%PDF-1.7"), contentType: "application/pdf" }],
    });
    assert.match(lines.join("\n"), /Attached: inspection-1\.pdf \(8 bytes\)/);
  });

  test("refuses an email with no recipient", async () => {
    const email = EmailService.fromEnv({ EMAIL_TRANSPORT: "log" }, () => {});
    await assert.rejects(email.send({ to: [], subject: "s", text: "t" }), /recipient/);
    await assert.rejects(email.send({ to: " ", subject: "s", text: "t" }), /recipient/);
  });
});

describe("EmailService over SMTP", () => {
  test("reports a server it cannot reach without leaking the settings", async () => {
    // Port 1 on localhost refuses connections straight away.
    const email = EmailService.fromEnv(
      { EMAIL_FROM: "map@example.edu", SMTP_HOST: "127.0.0.1", SMTP_PORT: "1", SMTP_USER: "map", SMTP_PASS: "hunter2" },
      () => {},
    );
    await assert.rejects(
      email.send({ to: "someone@example.edu", subject: "s", text: "t" }),
      (err: Error) => /could not be sent \((ESOCKET|ECONNECTION)\)/.test(err.message) && !err.message.includes("hunter2"),
    );
  });
});
