import { count, eq } from "drizzle-orm";
import { db, passkeys, users } from "@/db";
import { HttpError, json, parseBody, requireUser, route } from "@/lib/http";
import { MAX_PASSKEYS_PER_USER } from "@/lib/limits";
import { loginOptions, registerOptions, signupOptions, stepUpOptions } from "@/lib/passkeys";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { signupOpen } from "@/lib/signup";
import { getUser, requireProof } from "@/lib/step-up";
import { passkeyOptionsSchema } from "@/lib/validators";

/**
 * Starts a WebAuthn ceremony: returns options for the browser and stores their
 * single-use challenge. Login and signup finish with signIn("passkey"); register
 * finishes at POST /api/auth/passkeys; step-up assertions go to the route that asked for one.
 */
export const POST = route(async (req) => {
  const body = await parseBody(req, passkeyOptionsSchema);
  switch (body.purpose) {
    case "login":
      await rateLimit(`passkey:options:ip:${clientIp(req)}`, 60, 15 * 60);
      return json(await loginOptions());

    case "signup": {
      if (!signupOpen()) throw new HttpError(403, "Signups are closed");
      await rateLimit(`signup:ip:${clientIp(req)}`, 5, 60 * 60);
      const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, body.email));
      if (taken) throw new HttpError(409, "Email already registered");
      return json(await signupOptions(body.email, body.name));
    }

    case "register": {
      const user = await getUser(await requireUser());
      await requireProof(user, body);
      const [{ n }] = await db.select({ n: count() }).from(passkeys).where(eq(passkeys.userId, user.id));
      if (n >= MAX_PASSKEYS_PER_USER) throw new HttpError(400, "Limit of passkeys reached for this account");
      return json(await registerOptions(user));
    }

    case "step-up": {
      const userId = await requireUser();
      await rateLimit(`step-up:${userId}`, 20, 15 * 60);
      const options = await stepUpOptions(userId);
      if (!options) throw new HttpError(400, "This account has no passkeys");
      return json(options);
    }
  }
});
