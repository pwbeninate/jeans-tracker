import { asc, count, eq } from "drizzle-orm";
import { db, passkeys } from "@/db";
import { HttpError, json, parseBody, requireUser, route } from "@/lib/http";
import { MAX_PASSKEYS_PER_USER } from "@/lib/limits";
import { addPasskey, publicPasskeyFields } from "@/lib/passkeys";
import { writeLimit } from "@/lib/rate-limit";
import { passkeyCreateSchema } from "@/lib/validators";

export const GET = route(async () => {
  const userId = await requireUser();
  const rows = await db
    .select(publicPasskeyFields)
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(asc(passkeys.createdAt));
  return json(rows);
});

/** Finishes adding a passkey: verifies the browser's registration against a "register" challenge. */
export const POST = route(async (req) => {
  const userId = await requireUser();
  await writeLimit(userId);
  const { response, name } = await parseBody(req, passkeyCreateSchema);
  const [{ n }] = await db.select({ n: count() }).from(passkeys).where(eq(passkeys.userId, userId));
  if (n >= MAX_PASSKEYS_PER_USER) throw new HttpError(400, "Limit of passkeys reached for this account");
  const created = await addPasskey(userId, response, name ?? null);
  if (!created) throw new HttpError(400, "The passkey couldn't be verified. Try again.");
  return json(created, 201);
});
