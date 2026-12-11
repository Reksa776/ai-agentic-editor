import { NextRequest } from 'next/server';
import { listSources, projectDir } from '@/lib/projects';

export const runtime = 'nodejs';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
    return Response.json({ sources: await listSources(id) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: message === 'Invalid project id' ? 400 : 500 });
  }
}
