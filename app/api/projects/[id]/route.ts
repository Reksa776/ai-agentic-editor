import { NextRequest } from 'next/server';
import { deleteProject } from '@/lib/projects';

export const runtime = 'nodejs';

/** Remove a project and every file in it. The UI asks for confirmation first. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    if (!(await deleteProject(id))) return Response.json({ error: 'Project tidak ditemukan.' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
