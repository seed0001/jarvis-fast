import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';

const directory = path.join(ROOT, 'knowledge');
const chapterName = /^[a-z][a-z0-9-]*$/;
const sectionId = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const KNOWLEDGE_TOOL = { type: 'function', function: {
  name: 'knowledge',
  description: 'Look up how you work before explaining your own system. List chapters, open a chapter to list its sections, then read the relevant section by ID. For current usage and costs call analytics.',
  parameters: { type: 'object', properties: {
    chapter: { type: 'string', description: 'Chapter ID. Omit to list chapters.' },
    section: { type: 'string', description: 'Section ID. Omit to list that chapter’s sections.' },
  } },
} };

export function knowledgeTool({ chapter, section } = {}) {
  if (section !== undefined && typeof section !== 'string') return 'Error: use a section ID.';
  if (chapter !== undefined && (typeof chapter !== 'string' || !chapterName.test(chapter))) return 'Error: use a chapter ID.';
  const chapters = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name.slice(0, -3))
    .filter((id) => chapterName.test(id)).sort();
  if (!chapter) return 'Knowledge book chapters:\n' + chapters.join('\n');
  if (!chapters.includes(chapter)) return 'Error: unknown chapter. Available chapters: ' + chapters.join(', ');
  const [heading, ...chunks] = readFileSync(path.join(directory, chapter + '.md'), 'utf8').split(/^## /m);
  const sections = chunks.map((chunk) => {
    const end = chunk.indexOf('\n');
    const title = chunk.slice(0, end).trim();
    return { title, id: sectionId(title), body: chunk.slice(end + 1).trim() };
  });
  if (!section) return heading.trim() + '\n\n' + sections.map(({ id, title }) => id + ' — ' + title).join('\n');
  const match = sections.find(({ id }) => id === section);
  if (!match) return 'Error: unknown section. Available sections: ' + sections.map(({ id }) => id).join(', ');
  return ('## ' + match.title + '\n\n' + match.body).slice(0, 4800);
}
