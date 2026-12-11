import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Editor from '@/components/Editor';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const store = await cookies();
  const user = await verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!user) redirect('/login');
  return <Editor user={user} />;
}
