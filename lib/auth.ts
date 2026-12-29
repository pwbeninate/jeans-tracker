import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { db, passkeys, users } from "@/db";
import { completeSignup, removePassword, verifyLogin } from "@/lib/passkeys";
import { clientIp, hit } from "@/lib/rate-limit";
import { signupOpen } from "@/lib/signup";
import { credentialsSchema, passkeySignInSchema } from "@/lib/validators";

// Hash of a discarded random string: compared against when the email is unknown,
// so a missing account takes as long to reject as a wrong password.
const DUMMY_HASH = "$2b$10$akyfQnkByUP11W3yKYh1PeCEW4VbsLQ4wzh7I7fPS05yPdT.z6eEq";

const WINDOW = 15 * 60;

/**
 * Stored in the session token; changes when the password does, which ends older sessions.
 * An account without a password has one fixed fingerprint until it sets one.
 */
const fingerprint = (passwordHash: string | null) =>
  createHash("sha256").update(passwordHash ?? "").digest("hex").slice(0, 16);

class RateLimited extends CredentialsSignin {
  code = "rate_limited";
}
class EmailTaken extends CredentialsSignin {
  code = "email_taken";
}
class SignupClosed extends CredentialsSignin {
  code = "signup_closed";
}
/** The browser offered a passkey this app has no record of, e.g. one deleted on the Account page. */
class UnknownPasskey extends CredentialsSignin {
  code = "unknown_passkey";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      async authorize(raw, request) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        // Both counters are always bumped, so neither check short-circuits the other.
        const [ipOk, emailOk] = await Promise.all([
          hit(`login:ip:${clientIp(request)}`, 30, WINDOW),
          hit(`login:email:${parsed.data.email}`, 10, WINDOW),
        ]);
        if (!ipOk || !emailOk) throw new RateLimited();
        const [user] = await db
          .select()
          .from(users)
          .where(eq(users.email, parsed.data.email));
        const ok = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
        return user?.passwordHash && ok ? { id: user.id, email: user.email, name: user.name } : null;
      },
    }),
    // Final step of a passkey sign-in or passkey signup. The browser has already run
    // the ceremony with options from /api/auth/passkeys/options; this verifies it.
    // Removing the password also ends here: it ends every session, and this way the
    // same passkey check starts a new one for this browser.
    Credentials({
      id: "passkey",
      name: "Passkey",
      async authorize(raw, request) {
        const parsed = passkeySignInSchema.safeParse(raw);
        if (!parsed.success) return null;
        if (!(await hit(`login:ip:${clientIp(request)}`, 30, WINDOW))) throw new RateLimited();
        const { kind, response } = parsed.data;
        if (kind === "signup") {
          if (!signupOpen()) throw new SignupClosed();
          const result = await completeSignup(response);
          if (result === "email_taken") throw new EmailTaken();
          return result && { ...result.user, passkeyId: result.passkeyId };
        }
        const result = await (kind === "remove-password" ? removePassword(response) : verifyLogin(response));
        if (result === "unknown") throw new UnknownPasskey();
        return result && { ...result.user, passkeyId: result.passkeyId };
      },
    }),
  ],
  callbacks: {
    // Runs on every auth() call. Returning null ends the session, so a deleted
    // account, a changed password, or a deleted passkey (for sessions signed in
    // with it) takes effect on the next request.
    async jwt({ token, user }) {
      const id = user?.id ?? token.sub;
      if (!id) return null;
      const pk = user ? user.passkeyId : token.pk;
      const [row] = await db
        .select({ passwordHash: users.passwordHash, passkeyId: passkeys.id })
        .from(users)
        .leftJoin(passkeys, and(eq(passkeys.userId, users.id), pk ? eq(passkeys.id, pk) : sql`false`))
        .where(eq(users.id, id));
      if (!row || (pk && !row.passkeyId)) return null;
      const pwf = fingerprint(row.passwordHash);
      if (user) return { ...token, sub: id, pwf, pk };
      return token.pwf === pwf ? token : null;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      return session;
    },
  },
});
