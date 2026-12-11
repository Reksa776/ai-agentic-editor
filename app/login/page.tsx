import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import LoginForm from '@/components/LoginForm';
import { devCredentialsEnabled, devCredentialsHint, SESSION_COOKIE, verifySessionToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const store = await cookies();
  if (await verifySessionToken(store.get(SESSION_COOKIE)?.value)) redirect('/');
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md">
        <LoginForm devCredentials={devCredentialsEnabled() ? devCredentialsHint() : null} />
        <p className="muted mt-4 text-center text-[11px]">
          Configure credentials with AUTH_EMAIL / AUTH_PASSWORD (or AUTH_USERS) and AUTH_SECRET in <code>.env.local</code>.
        </p>
      </div>
    </main>
  );
}
