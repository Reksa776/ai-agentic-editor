import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { projectsRoot } from './projects';

export type Skill = {
  id: string;
  name: string;
  description: string;
  rule: string;
  createdAt: string;
  /** Built-in presets ship with the app and cannot be deleted. */
  builtin?: boolean;
};

/** Starter skills wired to the motion-graphic and cartoon MCP tools. */
export const BUILTIN_SKILLS: Skill[] = [
  {
    id: 'builtin-motion-graphics',
    name: 'Motion Graphics Director',
    description: 'Adds animated titles, hook cards, callouts and kinetic text.',
    rule: 'Always add at least one motion graphic to each option. Use add_motion_graphic with title or hook in the opening 2 seconds, then a callout/highlight near a key beat and a progress bar. Keep copy to 2-6 words and keep overlays above the caption safe area. Use wipe/zoom only for Option 2 or fast-paced briefs.',
    createdAt: '2026-01-01T00:00:00.000Z',
    builtin: true,
  },
  {
    id: 'builtin-cartoon-animation',
    name: 'Cartoon Animation Director',
    description: 'Adds expressive cartoon characters, comic effects and popups.',
    rule: 'When the brief allows animation, add cartoon overlays with add_cartoon_animation. Use a character with wave/celebrate poses plus comic-lines or sparkle effects, and a comic popup for emphasis. Keep the character on the side (x 68-80, y 52-62), scale 0.5-0.7, and sync any speech bubble to the transcript emphasis. Option 1 should be friendly; Option 2 can be high-energy.',
    createdAt: '2026-01-01T00:00:00.000Z',
    builtin: true,
  },
];

const FILE = () => path.join(projectsRoot(), 'skills.json');

/** Built-in skills are always available; custom skills are appended. */
export async function readSkills(): Promise<Skill[]> {
  let custom: Skill[] = [];
  try {
    const parsed = JSON.parse(await fs.readFile(FILE(), 'utf8'));
    custom = Array.isArray(parsed.skills)
      ? parsed.skills.filter((skill: Skill) => skill && typeof skill.id === 'string' && typeof skill.name === 'string' && !skill.builtin)
      : [];
  } catch {
    custom = [];
  }
  return [...BUILTIN_SKILLS, ...custom];
}

async function writeSkills(skills: Skill[]) {
  const file = FILE();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify({ skills: skills.filter((skill) => !skill.builtin) }, null, 2));
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function createSkill(input: { name: string; description?: string; rule: string }): Promise<Skill> {
  const name = input.name.trim();
  const rule = input.rule.trim();
  if (!name) throw new Error('Skill name is required.');
  if (!rule) throw new Error('Skill editing rule is required.');
  if (name.length > 80) throw new Error('Skill name must be 80 characters or fewer.');
  if (rule.length > 4000) throw new Error('Skill rule must be 4000 characters or fewer.');
  const skills = await readSkills();
  if (skills.some((skill) => skill.name.toLowerCase() === name.toLowerCase())) throw new Error('A skill with this name already exists.');
  const skill: Skill = {
    id: randomUUID(),
    name,
    description: (input.description || '').trim().slice(0, 500),
    rule,
    createdAt: new Date().toISOString(),
  };
  await writeSkills([...skills, skill]);
  return skill;
}

export async function updateSkill(
  id: string,
  input: { name?: string; description?: string; rule?: string },
): Promise<Skill> {
  if (BUILTIN_SKILLS.some((skill) => skill.id === id)) throw new Error('Built-in skills cannot be edited.');
  const skills = await readSkills();
  const index = skills.findIndex((skill) => skill.id === id);
  if (index === -1) throw new Error('Skill not found.');
  const current = skills[index];
  const name = (input.name ?? current.name).trim();
  const rule = (input.rule ?? current.rule).trim();
  const description = (input.description ?? current.description).trim();
  if (!name) throw new Error('Skill name is required.');
  if (!rule) throw new Error('Skill editing rule is required.');
  if (name.length > 80) throw new Error('Skill name must be 80 characters or fewer.');
  if (rule.length > 4000) throw new Error('Skill rule must be 4000 characters or fewer.');
  if (skills.some((skill) => skill.id !== id && skill.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('A skill with this name already exists.');
  }
  const updated: Skill = { ...current, name, description: description.slice(0, 500), rule };
  const next = [...skills];
  next[index] = updated;
  await writeSkills(next);
  return updated;
}

export async function deleteSkill(id: string): Promise<boolean> {
  if (BUILTIN_SKILLS.some((skill) => skill.id === id)) throw new Error('Built-in skills cannot be deleted.');
  const skills = await readSkills();
  const next = skills.filter((skill) => skill.id !== id);
  if (next.length === skills.length) return false;
  await writeSkills(next);
  return true;
}

/** Simple keyword detection so local (non-Claude) generation can honour common skill rules. */
export function skillEffects(skills: Skill[]) {
  const text = skills.map((skill) => `${skill.name} ${skill.description} ${skill.rule}`).join(' ').toLowerCase();
  return {
    wantsZoom: /zoom|punch|scale/.test(text),
    wantsCaptions: /caption|subtitle|teks/.test(text),
    tightCuts: /silence|jeda|pace|cepat|fast|tight/.test(text),
    boldCaptions: /hormozi|bold|kuning|yellow/.test(text),
    wantsMotionGraphics: /motion graphic|motion graphics|title|hook|kinetic|callout|overlay/.test(text),
    wantsCartoons: /cartoon|kartun|animasi|comic|character|mascot/.test(text),
  };
}
