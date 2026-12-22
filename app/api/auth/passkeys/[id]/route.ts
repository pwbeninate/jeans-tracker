import { and, eq, sql } from "drizzle-orm";
import { db, passkeys, users } from "@/db";
import { HttpError, type IdCtx, idParam, json, notFound, parseBody, requireUser, route } from "@/lib/http";
import { publicPasskeyFields } from "@/lib/passkeys";
import { passkeyPatchSchema } from "@/lib/validators";

const own = (id: string, userId: string) => and(eq(passkeys.id, id), eq(passkeys.userId, userId));

export const PATCH = route<IdCtx>(async (req, ctx) => {
  const userId = await requireUser();
  const id = await idParam(ctx);
  const { name } = await parseBody(req, passkeyPatchSchema);
  const [row] = await db.update(passkeys).set({ name }).where(own(id, userId)).returning(publicPasskeyFields);
  if (!row) throw notFound();
  return json(row);
});

/** Sessions signed in with the passkey end on their next request (see the jwt callback in lib/auth.ts). */
export const DELETE = route<IdCtx>(async (_req, ctx) => {
  const userId = await requireUser();
  const id = await idParam(ctx);
  // Locking the user row first makes concurrent deletes take turns, so the
  // "keep one way to sign in" check below always sees the other's result.
  const [, deleted] = await db.batch([
    db.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update"),
    db
      .delete(passkeys)
      .where(
        and(
          own(id, userId),
          sql`(exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.passwordHash} is not null)
            or (select count(*) from ${passkeys} where ${passkeys.userId} = ${userId}) > 1)`,
        ),
      )
      .returning({ id: passkeys.id }),
  ]);
  if (deleted.length) return new Response(null, { status: 204 });
  const [exists] = await db.select({ id: passkeys.id }).from(passkeys).where(own(id, userId));
  if (!exists) throw notFound();
  throw new HttpError(
    400,
    "This passkey is the only way to sign in to this account. Set a password or add another passkey first.",
  );
});
