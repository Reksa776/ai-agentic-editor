import { NextRequest } from 'next/server';
import { createProject, listProjects } from '@/lib/projects';

export const runtime = 'nodejs';

export async function GET() {
  try {
    return Response.json({ projects: await listProjects() });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let body: { name?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return Response.json({ error: 'name is required.' }, { status: 400 });
  if (name.length > 80) return Response.json({ error: 'name must be 80 characters or fewer.' }, { status: 400 });
  try {
    const project = await createProject(name);
    return Response.json({ ok: true, project: { id: project.id, name }, timeline: project.timeline }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
