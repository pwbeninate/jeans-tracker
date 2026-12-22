import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { HttpError, notFound } from "@/lib/http";
import { verifyStepUp } from "@/lib/passkeys";
import { rateLimit } from "@/lib/rate-limit";
import type { WebAuthnResponse } from "@/lib/validators";

export type Proof = { currentPassword?: string; stepUp?: WebAuthnResponse };

export async function getUser(userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw notFound();
  return user;
}

/**
 * Confirms the signed-in person owns the account before a sensitive change:
 * the current password, or a fresh check with one of the account's passkeys,
 * which is the only option for an account without a password.
 * Passkey checks are bounded by the step-up options limit, since each needs a fresh challenge.
 */
export async function requireProof(user: { id: string; passwordHash: string | null }, proof: Proof) {
  if (proof.stepUp) {
    if (await verifyStepUp(user.id, proof.stepUp)) return;
    throw new HttpError(400, "The passkey check didn't succeed. Try again.");
  }
  if (!user.passwordHash) throw new HttpError(400, "Confirm with one of your passkeys");
  if (!proof.currentPassword) throw new HttpError(400, "Current password is required");
  // One budget for password guesses, whichever route takes them.
  await rateLimit(`password:${user.id}`, 5, 15 * 60);
  if (!(await bcrypt.compare(proof.currentPassword, user.passwordHash))) {
    throw new HttpError(400, "Current password is incorrect");
  }
}
