/**
 * Check the email settings in .env by sending one test email.
 *
 *   pnpm email:test you@example.com
 *
 * Connects and logs in first, so a wrong host or password is reported before
 * anything is sent. With EMAIL_TRANSPORT=log the email is printed instead.
 */
import { EmailService } from "../services/email_service";

const to = process.argv[2];
if (!to) {
  console.error("Usage: pnpm email:test <recipient address>");
  process.exit(1);
}

try {
  const email = EmailService.fromEnv(process.env);
  console.log(`Transport: ${email.transport}, from: ${email.from}`);
  await email.verify();
  const sent = await email.send({
    to,
    subject: "UMBC Stormwater Map: test email",
    text: [
      "This is a test email from the UMBC Stormwater Management Interactive Map.",
      "If you can read it, the email settings work: inspection alerts and invitations will be sent the same way.",
    ].join("\n\n"),
  });
  if (email.transport === "log") {
    console.log("Printed above, not sent. Set EMAIL_TRANSPORT=smtp to send for real.");
    process.exit(0);
  }
  console.log(`Sent. Accepted: ${sent.accepted.join(", ") || "none"}`);
  if (sent.rejected.length > 0) console.log(`Refused: ${sent.rejected.join(", ")}`);
  if (sent.previewUrl) console.log(`Preview: ${sent.previewUrl}`);
} catch (err) {
  const cause = (err as Error).cause as { message?: string } | undefined;
  console.error(`${(err as Error).message}${cause?.message ? `: ${cause.message}` : ""}`);
  process.exit(1);
}
