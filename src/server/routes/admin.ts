import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import type { Sql } from "../db";
import type { AppUser, ResolveUser } from "../auth";
import type { EmailMessage, EmailSender } from "../services/email_service";
import { parseId, problem } from "./http";

export interface AdminRouteDeps {
  getSql: () => Sql;
  resolveUser: ResolveUser;
  /** Sends the invitation email. */
  getEmail: () => EmailSender;
  /** The app's address for the email's link; defaults to the request's origin. */
  appUrl?: string;
}

const ROLE_NAME: Record<Role, string> = { inspector: "an inspector", admin: "an administrator" };

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** The email a newly added person gets: who added them, and how to sign in. */
export function invitationEmail(invitee: { name: string; email: string; role: Role }, invitedBy: string, appUrl: string): EmailMessage {
  const role = ROLE_NAME[invitee.role];
  const text = [
    `Hi ${invitee.name},`,
    "",
    `${invitedBy} added you to the UMBC Stormwater Map as ${role}.`,
    "",
    `To get started, open ${appUrl} and choose "Continue with Google", signing in with this address (${invitee.email}).`,
    "UMBC staff: use your UMBC Google account. Contractors: any Google account with this address works.",
    "",
    "If you weren't expecting this, you can ignore this email.",
  ].join("\n");
  const e = escapeHtml;
  const html = `<p>Hi ${e(invitee.name)},</p>
<p>${e(invitedBy)} added you to the <b>UMBC Stormwater Map</b> as ${role}.</p>
<p><a href="${e(appUrl)}" style="display:inline-block;padding:10px 18px;background:#fdb515;color:#000;text-decoration:none;border-radius:6px;font-weight:600">Open the map</a></p>
<p>Choose “Continue with Google” and sign in with this address: <b>${e(invitee.email)}</b>.<br>
UMBC staff: use your UMBC Google account. Contractors: any Google account with this address works.</p>
<p style="color:#666">If you weren't expecting this, you can ignore this email.</p>`;
  return { to: invitee.email, subject: "You've been added to the UMBC Stormwater Map", text, html };
}

type Role = "inspector" | "admin";
const ROLES: readonly Role[] = ["inspector", "admin"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * How the Manage inspectors screen shows a person, worked out from app_user and
 * invitations: active once they have signed in (or were added active); invited
 * while an invitation is open; removed otherwise (an administrator removed them).
 */
const USER_SELECT = (sql: Sql) => sql`
  SELECT u.user_id, u.name, u.email, u.role,
         CASE
           WHEN u.is_active THEN 'active'
           WHEN EXISTS (SELECT 1 FROM invitations i WHERE i.user_id = u.user_id AND i.accepted_at IS NULL) THEN 'invited'
           ELSE 'removed'
         END AS status,
         to_char(u.last_login_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_login_at
  FROM app_user u
`;

/**
 * Administrator routes behind the Manage inspectors screen (src/admin):
 *
 *   GET  /api/admin/users                     everyone, with their status
 *   POST /api/admin/invitations               add a person { name, email, role }
 *   POST /api/admin/users/:userId/deactivate  remove a person's access
 *
 * All need a signed-in, active administrator (401 / 403).
 *
 * An invitation is what lets an email in: the person signs in with Google using
 * that address, and their first sign-in accepts it (server/auth.ts). Adding
 * someone emails them; if that email fails they are still added, and the reply
 * says so (emailed: false, emailError) so the admin can tell them another way.
 */
export function createAdminRoutes(deps: AdminRouteDeps): Hono<{ Variables: { admin: AppUser } }> {
  const app = new Hono<{ Variables: { admin: AppUser } }>();

  app.use("*", async (c, next) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");
    if (user.role !== "admin") return problem(c, 403, "Only administrators can manage inspectors");
    c.set("admin", user);
    await next();
  });

  app.get("/users", async (c) => {
    const sql = deps.getSql();
    const users = await sql`${USER_SELECT(sql)} ORDER BY lower(u.name), u.user_id`;
    return c.json({ users });
  });

  app.post("/invitations", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return problem(c, 400, "Send JSON: { name, email, role }");
    const { name, email, role } = body as Record<string, unknown>;

    const fields: Record<string, string> = {};
    if (typeof name !== "string" || !name.trim()) fields.name = "Enter the person's name";
    else if (name.trim().length > 200) fields.name = "The name is too long";
    if (typeof email !== "string" || !EMAIL.test(email.trim())) fields.email = "Enter a valid email address";
    if (typeof role !== "string" || !ROLES.includes(role as Role)) fields.role = "Role must be inspector or admin";
    if (Object.keys(fields).length > 0) return problem(c, 422, "The invitation is incomplete", fields);

    const person = { name: (name as string).trim(), email: (email as string).trim().toLowerCase(), role: role as Role };
    // Only the hash is stored; the token itself is for the invitation email's link.
    const tokenHash = createHash("sha256").update(randomBytes(32)).digest("hex");

    const sql = deps.getSql();
    const result = await sql.begin(async (tx) => {
      const [existing] = await tx<{ user_id: number; is_active: boolean; open: boolean }[]>`
        SELECT u.user_id, u.is_active,
               EXISTS (SELECT 1 FROM invitations i WHERE i.user_id = u.user_id AND i.accepted_at IS NULL) AS open
        FROM app_user u WHERE lower(u.email) = ${person.email}
        FOR UPDATE`;
      if (existing && (existing.is_active || existing.open)) return null;

      let userId: number;
      if (existing) {
        // Someone removed earlier: invite them again with the name and role given now.
        await tx`UPDATE app_user SET name = ${person.name}, role = ${person.role}, is_invited = true WHERE user_id = ${existing.user_id}`;
        userId = existing.user_id;
      } else {
        [{ user_id: userId }] = await tx<{ user_id: number }[]>`
          INSERT INTO app_user (name, email, role, is_invited, is_active)
          VALUES (${person.name}, ${person.email}, ${person.role}, true, false)
          RETURNING user_id`;
      }
      await tx`INSERT INTO invitations (user_id, token_hash) VALUES (${userId}, ${tokenHash})`;
      return userId;
    });

    if (result === null) return problem(c, 409, `${person.email} already has access`);
    const [user] = await sql`${USER_SELECT(sql)} WHERE u.user_id = ${result}`;

    const appUrl = deps.appUrl ?? new URL(c.req.url).origin;
    try {
      await deps.getEmail().send(invitationEmail(person, c.get("admin").name, appUrl));
      return c.json({ user, emailed: true }, 201);
    } catch (err) {
      console.warn(`Invitation email to ${person.email} failed: ${(err as Error).message}`);
      return c.json({ user, emailed: false, emailError: (err as Error).message }, 201);
    }
  });

  app.post("/users/:userId/deactivate", async (c) => {
    const id = parseId(c.req.param("userId"));
    if (id === null) return problem(c, 400, "User id must be a positive integer");
    if (id === c.get("admin").user_id) return problem(c, 409, "You can't remove your own access");

    const sql = deps.getSql();
    const found = await sql.begin(async (tx) => {
      const [row] = await tx`UPDATE app_user SET is_active = false WHERE user_id = ${id} RETURNING user_id`;
      if (!row) return false;
      // An open invitation would let them back in on their next sign-in.
      await tx`DELETE FROM invitations WHERE user_id = ${id} AND accepted_at IS NULL`;
      return true;
    });
    if (!found) return problem(c, 404, `User ${id} not found`);

    const [user] = await sql`${USER_SELECT(sql)} WHERE u.user_id = ${id}`;
    return c.json({ user });
  });

  return app;
}
