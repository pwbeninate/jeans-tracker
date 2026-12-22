import { eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, users } from "@/db";
import { auth } from "@/lib/auth";
import { PasswordForm } from "@/components/password-form";
import { Passkeys } from "@/components/passkeys";

export default async function AccountPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const [user] = await db
    .select({ hasPassword: sql<boolean>`${users.passwordHash} is not null` })
    .from(users)
    .where(eq(users.id, session.user.id));
  const hasPassword = user?.hasPassword ?? false;
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Account</h1>
        <p className="text-sm text-muted">{session.user.email}</p>
      </div>
      <Passkeys hasPassword={hasPassword} />
      <PasswordForm email={session.user.email} hasPassword={hasPassword} />
    </main>
  );
}
