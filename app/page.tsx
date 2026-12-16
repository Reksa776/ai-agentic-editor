import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import ProjectsMenu from '@/components/ProjectsMenu';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/** After login the user lands here: pick, add or delete a project before opening the editor. */
export default async function Page() {
  const store = await cookies();
  const user = await verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!user) redirect('/login');
  return <ProjectsMenu user={user} />;
}
