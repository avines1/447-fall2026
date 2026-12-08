import { Hono } from "hono";
import type { ResolveUser } from "../auth";
import { problem } from "./http";

export interface MeRouteDeps {
  resolveUser: ResolveUser;
}

/**
 * GET /api/me: who is signed in, so the app can show administrator-only screens
 * (like Manage inspectors) to administrators only. Hiding a screen is not the
 * security: every admin route must still check the role on the server.
 */
export function createMeRoutes(deps: MeRouteDeps): Hono {
  const app = new Hono();

  app.get("/", async (c) => {
    const user = await deps.resolveUser(c);
    if (!user) return problem(c, 401, "Sign-in required");
    if (!user.is_active) return problem(c, 403, "This account has been deactivated");
    const { user_id, name, email, role } = user;
    return c.json({ user: { user_id, name, email, role } });
  });

  return app;
}
