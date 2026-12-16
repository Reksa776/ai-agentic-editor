import { NextRequest } from 'next/server';
import { projectDir } from '@/lib/projects';
import { readAgentLog } from '@/lib/agent-log';

export const runtime = 'nodejs';

/** Log of the latest generation for this project (same entries the SSE stream delivered). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }
  return Response.json({ entries: readAgentLog(id) });
}
