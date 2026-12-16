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
  /** `file` = loaded from `.claude/skills/<slug>/SKILL.md` (full contract, edited on disk). */
  source?: 'builtin' | 'custom' | 'file';
};

/** Starter skills wired to the motion-graphic and cartoon MCP tools. */
export const BUILTIN_SKILLS: Skill[] = [
  {
    id: 'builtin-motion-graphics',
    name: 'Motion Graphics Director',
    description: 'Adds animated titles, hook cards, callouts and kinetic text.',
    rule: 'Motion graphics are one of the tools available for this edit. Use add_motion_graphic where a layer makes the line land: a title/hook, a callout, a highlight, a kinetic emphasis or a sticker. Let the brief decide how many, when and in which order; do not add a title card or progress bar just to fill a slot. Copy stays 2-6 words from the brief or voice-over, inside the readable band and clear of the caption lane.',
    createdAt: '2026-01-01T00:00:00.000Z',
    builtin: true,
  },
  {
    id: 'builtin-cartoon-animation',
    name: 'Cartoon Animation Director',
    description: 'Adds expressive cartoon characters, comic effects and popups.',
    rule: 'When the brief allows animation, cartoons are available through add_cartoon_animation. Add one only where a character or comic beat supports the sentence; choose pose, expression and effect per beat instead of reusing a standard composition. Keep the character clear of the caption lane and the subject, and sync any speech bubble to the spoken beat. Option 1 can stay friendly and Option 2 can go high-energy, but the topic decides the staging.',
    createdAt: '2026-01-01T00:00:00.000Z',
    builtin: true,
  },
];

const FILE = () => path.join(projectsRoot(), 'skills.json');

const FILE_SKILL_PREFIX = 'file:';
/** A full SKILL.md is the contract the agent follows; keep a generous cap so the prompt stays bounded. */
const MAX_FILE_SKILL_CHARS = 30_000;

function skillsDirectory(): string {
  return path.join(process.env.APP_ROOT || process.cwd(), '.claude', 'skills');
}

function frontmatterValue(frontmatter: string, key: string): string {
  const match = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(frontmatter);
  if (!match) return '';
  return match[1].trim().replace(/^["']|["']$/g, '').trim();
}

/**
 * Project skills written as `.claude/skills/<slug>/SKILL.md` (by hand or by Video → Skill). The agent
 * runs with built-in tools disabled, so it cannot open these files itself: the app reads them and
 * hands the whole body to Claude Code as the style contract.
 */
export async function readFileSkills(): Promise<Skill[]> {
  const root = skillsDirectory();
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  // Tool skills installed with `npx skills add` (HyperFrames and the like, listed in skills-lock.json)
  // teach Claude Code how to drive a tool; they are not video style contracts, so the style picker
  // never offers them. The AI Director reaches HyperFrames through its own MCP tool instead.
  const toolSkills = await fs.readFile(path.join(root, '..', '..', 'skills-lock.json'), 'utf8')
    .then((raw) => new Set(Object.keys((JSON.parse(raw) as { skills?: Record<string, unknown> }).skills || {})))
    .catch(() => new Set<string>());
  const skills: Skill[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[\w.-]+$/.test(entry.name)) continue;
    if (toolSkills.has(entry.name)) continue;
    const file = path.join(root, entry.name, 'SKILL.md');
    const [raw, stat] = await Promise.all([
      fs.readFile(file, 'utf8').catch(() => ''),
      fs.stat(file).catch(() => null),
    ]);
    if (!raw.trim()) continue;
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
    const frontmatter = match?.[1] || '';
    const body = (match?.[2] ?? raw).trim();
    const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
    const name = frontmatterValue(frontmatter, 'name') || entry.name;
    skills.push({
      id: `${FILE_SKILL_PREFIX}${entry.name}`,
      name: heading && heading.length <= 80 ? heading : name,
      description: frontmatterValue(frontmatter, 'description').slice(0, 500),
      rule: body.length > MAX_FILE_SKILL_CHARS ? `${body.slice(0, MAX_FILE_SKILL_CHARS)}\n\n[… SKILL.md dipotong]` : body,
      createdAt: stat?.mtime.toISOString() || new Date(0).toISOString(),
      source: 'file',
    });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

export const isFileSkillId = (id: string) => id.startsWith(FILE_SKILL_PREFIX);

/** Built-in skills are always available; SKILL.md skills and custom skills are appended. */
export async function readSkills(): Promise<Skill[]> {
  const fileSkills = await readFileSkills();
  // Video → Skill saves a short JSON summary *and* a SKILL.md; the file is the full version, so hide
  // the JSON twin (same "Gaya Referensi · …" title, possibly with a time stamp suffix).
  const fileTitles = fileSkills.map((skill) => skill.name.toLowerCase());
  const custom = (await readCustomSkills()).filter(
    (skill) => !fileTitles.some((title) => skill.name.toLowerCase().startsWith(title)),
  );
  return [...BUILTIN_SKILLS.map((skill) => ({ ...skill, source: 'builtin' as const })), ...fileSkills, ...custom];
}

async function readCustomSkills(): Promise<Skill[]> {
  let custom: Skill[] = [];
  try {
    const parsed = JSON.parse(await fs.readFile(FILE(), 'utf8'));
    custom = Array.isArray(parsed.skills)
      ? parsed.skills.filter((skill: Skill) => skill && typeof skill.id === 'string' && typeof skill.name === 'string' && !skill.builtin)
      : [];
  } catch {
    custom = [];
  }
  return custom.map((skill) => ({ ...skill, source: 'custom' as const }));
}

async function writeSkills(skills: Skill[]) {
  const file = FILE();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const stored = skills
      .filter((skill) => !skill.builtin && skill.source !== 'file')
      .map(({ source: _source, ...skill }) => skill);
    await fs.writeFile(temporary, JSON.stringify({ skills: stored }, null, 2));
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
  const skills = await readCustomSkills();
  const taken = [...BUILTIN_SKILLS, ...skills];
  if (taken.some((skill) => skill.name.toLowerCase() === name.toLowerCase())) throw new Error('A skill with this name already exists.');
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
  if (isFileSkillId(id)) throw new Error('Skill dari SKILL.md diedit langsung di file .claude/skills/<nama>/SKILL.md.');
  const skills = await readCustomSkills();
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
  if (isFileSkillId(id)) throw new Error('Skill dari SKILL.md dihapus dengan menghapus folder .claude/skills/<nama>/.');
  const skills = await readCustomSkills();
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
