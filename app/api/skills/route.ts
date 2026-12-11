import { NextRequest } from 'next/server';
import { createSkill, deleteSkill, readSkills, updateSkill } from '@/lib/skills';

export const runtime = 'nodejs';

export async function GET() {
  return Response.json({ skills: await readSkills() });
}

export async function POST(req: NextRequest) {
  let body: { name?: unknown; description?: unknown; rule?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (typeof body.name !== 'string' || typeof body.rule !== 'string') {
    return Response.json({ error: 'name and rule are required.' }, { status: 400 });
  }
  try {
    const skill = await createSkill({
      name: body.name,
      rule: body.rule,
      description: typeof body.description === 'string' ? body.description : undefined,
    });
    return Response.json({ ok: true, skill }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: /already exists/.test(message) ? 409 : 422 });
  }
}

export async function PATCH(req: NextRequest) {
  let body: { id?: unknown; name?: unknown; description?: unknown; rule?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) return Response.json({ error: 'id is required.' }, { status: 400 });
  try {
    const skill = await updateSkill(id, {
      ...(typeof body.name === 'string' ? { name: body.name } : {}),
      ...(typeof body.description === 'string' ? { description: body.description } : {}),
      ...(typeof body.rule === 'string' ? { rule: body.rule } : {}),
    });
    return Response.json({ ok: true, skill });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /not found/i.test(message) ? 404 : /already exists/i.test(message) ? 409 : 422;
    return Response.json({ error: message }, { status });
  }
}

export async function DELETE(req: NextRequest) {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return Response.json({ error: 'id query parameter is required.' }, { status: 400 });
  try {
    const removed = await deleteSkill(id);
    return removed ? Response.json({ ok: true }) : Response.json({ error: 'Skill not found.' }, { status: 404 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
