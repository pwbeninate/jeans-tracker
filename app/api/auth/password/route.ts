import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { parseBody, requireUser, route } from "@/lib/http";
import { getUser, requireProof } from "@/lib/step-up";
import { passwordChangeSchema } from "@/lib/validators";

/**
 * Changes the password, or sets one on a passkey-only account (confirmed with a passkey).
 * Either way the session fingerprint changes, which signs out every existing session.
 */
export const POST = route(async (req) => {
  const userId = await requireUser();
  const { newPassword, ...proof } = await parseBody(req, passwordChangeSchema);
  await requireProof(await getUser(userId), proof);
  await db
    .update(users)
    .set({ passwordHash: await bcrypt.hash(newPassword, 10) })
    .where(eq(users.id, userId));
  return new Response(null, { status: 204 });
});
