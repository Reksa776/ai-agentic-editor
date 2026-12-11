import { NextRequest } from 'next/server';
import { projectDir } from '@/lib/projects';
import { selectOption } from '@/lib/options';
import { publish } from '@/lib/events';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    projectDir(id);
  } catch {
    return Response.json({ error: 'Invalid project id.' }, { status: 400 });
  }
  let body: { optionId?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (typeof body.optionId !== 'string' || !body.optionId) {
    return Response.json({ error: 'optionId is required.' }, { status: 400 });
  }
  try {
    const timeline = await selectOption(id, body.optionId);
    publish(id, 'timeline-updated', timeline);
    return Response.json({ ok: true, timeline, activeOptionId: body.optionId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: /does not exist/.test(message) ? 404 : 400 });
  }
}
