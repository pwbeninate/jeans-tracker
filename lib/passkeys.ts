import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  type VerifiedRegistrationResponse,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { db, passkeys, users, webauthnChallenges } from "@/db";
import type { WebAuthnResponse } from "@/lib/validators";

type Env = Record<string, string | undefined>;
type Purpose = (typeof webauthnChallenges.purpose.enumValues)[number];
type RegistrationInfo = NonNullable<VerifiedRegistrationResponse["registrationInfo"]>;
type Passkey = typeof passkeys.$inferSelect;

/**
 * The relying party is pinned to one origin rather than read from the request.
 * Preview deploys share the production database, so they use the production
 * origin too, and the browser refuses passkeys there. Changing the origin later
 * strands every existing passkey, so production should set WEBAUTHN_ORIGIN.
 */
export function rpConfig(env: Env = process.env) {
  const onVercel = env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview";
  const host = onVercel ? env.VERCEL_PROJECT_PRODUCTION_URL : undefined;
  const origin = new URL(env.WEBAUTHN_ORIGIN || (host ? `https://${host}` : "http://localhost:3000")).origin;
  return { origin, rpID: new URL(origin).hostname, rpName: "Jeans Tracker" };
}

/** Fields that are safe to send to the browser. */
export const publicPasskeyFields = {
  id: passkeys.id,
  name: passkeys.name,
  deviceType: passkeys.deviceType,
  backedUp: passkeys.backedUp,
  createdAt: passkeys.createdAt,
  lastUsedAt: passkeys.lastUsedAt,
};

const CHALLENGE_TTL_SEC = 5 * 60;

async function saveChallenge(
  purpose: Purpose,
  challenge: string,
  data: { userId?: string; email?: string; name?: string | null } = {},
) {
  await db.insert(webauthnChallenges).values({ challenge, purpose, ...data });
  // Occasionally sweep challenges that were never used, as lib/rate-limit.ts does.
  if (Math.random() < 0.01) {
    await db
      .delete(webauthnChallenges)
      .where(lt(webauthnChallenges.createdAt, sql`now() - interval '1 day'`));
  }
}

/** Deletes and returns the challenge if it is live and matches, so each one verifies at most once. */
async function consumeChallenge(purpose: Purpose, challenge: string, userId?: string) {
  const [row] = await db
    .delete(webauthnChallenges)
    .where(
      and(
        eq(webauthnChallenges.challenge, challenge),
        eq(webauthnChallenges.purpose, purpose),
        gt(webauthnChallenges.createdAt, sql`now() - ${CHALLENGE_TTL_SEC}::int * interval '1 second'`),
        userId ? eq(webauthnChallenges.userId, userId) : undefined,
      ),
    )
    .returning();
  return row;
}

const descriptor = (p: Pick<Passkey, "credentialId" | "transports">) => ({
  id: p.credentialId,
  transports: p.transports ?? undefined,
});

const userPasskeys = (userId: string) =>
  db
    .select({ credentialId: passkeys.credentialId, transports: passkeys.transports })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(asc(passkeys.createdAt));

export async function loginOptions() {
  const options = await generateAuthenticationOptions({
    rpID: rpConfig().rpID,
    userVerification: "required",
  });
  await saveChallenge("login", options.challenge);
  return options;
}

/** Options for re-confirming a signed-in user with one of their own passkeys; null if they have none. */
export async function stepUpOptions(userId: string) {
  const existing = await userPasskeys(userId);
  if (!existing.length) return null;
  const options = await generateAuthenticationOptions({
    rpID: rpConfig().rpID,
    userVerification: "required",
    allowCredentials: existing.map(descriptor),
  });
  await saveChallenge("step-up", options.challenge, { userId });
  return options;
}

async function registrationOptions(
  purpose: "register" | "signup",
  user: { id: string; email: string; name: string | null },
) {
  const { rpID, rpName } = rpConfig();
  const existing = purpose === "register" ? await userPasskeys(user.id) : [];
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: user.email,
    userDisplayName: user.name || user.email,
    // The user handle is the account id, so every passkey for one account shares it.
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: existing.map(descriptor),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await saveChallenge(purpose, options.challenge, {
    userId: user.id,
    ...(purpose === "signup" && { email: user.email, name: user.name }),
  });
  return options;
}

export const registerOptions = (user: { id: string; email: string; name: string | null }) =>
  registrationOptions("register", user);

/** The account is only created once the passkey verifies, so the new id travels with the challenge. */
export const signupOptions = (email: string, name?: string) =>
  registrationOptions("signup", { id: crypto.randomUUID(), email, name: name ?? null });

async function verifyRegistration(
  response: WebAuthnResponse,
  expectedChallenge: (challenge: string) => Promise<boolean>,
): Promise<RegistrationInfo | null> {
  const { origin, rpID } = rpConfig();
  try {
    const result = await verifyRegistrationResponse({
      response: response as unknown as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    return result.verified ? result.registrationInfo : null;
  } catch (e) {
    console.warn("Passkey registration failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

const passkeyRow = (userId: string, info: RegistrationInfo, name: string | null) => ({
  userId,
  credentialId: info.credential.id,
  publicKey: isoBase64URL.fromBuffer(info.credential.publicKey),
  counter: info.credential.counter,
  transports: info.credential.transports ?? null,
  deviceType: info.credentialDeviceType,
  backedUp: info.credentialBackedUp,
  name,
});

/** Verifies a registration for a signed-in user and stores the passkey. Null if it doesn't verify. */
export async function addPasskey(userId: string, response: WebAuthnResponse, name: string | null) {
  const info = await verifyRegistration(response, async (c) => !!(await consumeChallenge("register", c, userId)));
  if (!info) return null;
  const [created] = await db
    .insert(passkeys)
    .values(passkeyRow(userId, info, name))
    .onConflictDoNothing({ target: passkeys.credentialId })
    .returning(publicPasskeyFields);
  return created ?? null;
}

const pgCode = (e: unknown): string | undefined =>
  (e as { code?: string })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;

/** Creates a passkey-only account from a verified signup registration. */
export async function completeSignup(response: WebAuthnResponse) {
  let pending: typeof webauthnChallenges.$inferSelect | undefined;
  const info = await verifyRegistration(response, async (c) => !!(pending = await consumeChallenge("signup", c)));
  if (!info || !pending?.userId || !pending.email) return null;
  const user = { id: pending.userId, email: pending.email, name: pending.name };
  try {
    // One transaction, so a failed passkey insert leaves no user without a way to sign in.
    const [, [pk]] = await db.batch([
      db.insert(users).values({ ...user, passwordHash: null }),
      db.insert(passkeys).values(passkeyRow(user.id, info, null)).returning({ id: passkeys.id }),
    ]);
    return { user, passkeyId: pk.id };
  } catch (e) {
    // The email was registered after the options were issued.
    if (pgCode(e) === "23505") return "email_taken" as const;
    throw e;
  }
}

/**
 * Verifies an assertion against the stored passkey and records its use.
 * "unknown" means no passkey has that credential id (for login, it may have been deleted).
 */
async function verifyAssertion(response: WebAuthnResponse, purpose: "login" | "step-up", userId?: string) {
  const [pk] = await db.select().from(passkeys).where(eq(passkeys.credentialId, response.id));
  if (!pk || (userId && pk.userId !== userId)) return "unknown" as const;
  const { origin, rpID } = rpConfig();
  // A step-up challenge belongs to one account, so only that account's passkeys can answer it.
  const challengeOwner = purpose === "step-up" ? pk.userId : undefined;
  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response: response as unknown as AuthenticationResponseJSON,
      expectedChallenge: async (c) => !!(await consumeChallenge(purpose, c, challengeOwner)),
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: pk.credentialId,
        publicKey: isoBase64URL.toBuffer(pk.publicKey),
        counter: pk.counter,
        transports: pk.transports ?? undefined,
      },
    });
    if (!verified) return null;
    await db
      .update(passkeys)
      .set({
        counter: authenticationInfo.newCounter,
        backedUp: authenticationInfo.credentialBackedUp,
        lastUsedAt: new Date(),
      })
      .where(eq(passkeys.id, pk.id));
    return pk;
  } catch (e) {
    console.warn("Passkey authentication failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

export async function verifyLogin(response: WebAuthnResponse) {
  const pk = await verifyAssertion(response, "login");
  if (!pk || pk === "unknown") return pk;
  const [user] = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, pk.userId));
  return user ? { user, passkeyId: pk.id } : null;
}

/** True if the assertion is a fresh step-up check by one of `userId`'s passkeys. */
export async function verifyStepUp(userId: string, response: WebAuthnResponse) {
  const pk = await verifyAssertion(response, "step-up", userId);
  return !!pk && pk !== "unknown";
}

/**
 * Removes the password of the account whose passkey answered a step-up check, which
 * proves the remaining way to sign in works. Null if it doesn't verify.
 */
export async function removePassword(response: WebAuthnResponse) {
  const pk = await verifyAssertion(response, "step-up");
  if (!pk || pk === "unknown") return pk;
  // Locking the user row first makes this take turns with deleting a passkey, so
  // the account can't lose its password and its last passkey at the same time.
  const [, [user]] = await db.batch([
    db.select({ id: users.id }).from(users).where(eq(users.id, pk.userId)).for("update"),
    db
      .update(users)
      .set({ passwordHash: null })
      .where(
        and(
          eq(users.id, pk.userId),
          sql`exists (select 1 from ${passkeys} where ${passkeys.id} = ${pk.id})`,
        ),
      )
      .returning({ id: users.id, email: users.email, name: users.name }),
  ]);
  return user ? { user, passkeyId: pk.id } : null;
}
