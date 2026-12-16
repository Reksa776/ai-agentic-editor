import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Editor from '@/components/Editor';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const store = await cookies();
  const user = await verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!user) redirect(`/login?next=${encodeURIComponent(`/project/${id}`)}`);
  return <Editor user={user} initialProjectId={id} />;
}
