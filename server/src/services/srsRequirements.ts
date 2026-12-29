import type { SrsRequirement } from '../../../shared/types.ts';

type ParsedRequirement = Pick<SrsRequirement, 'requirementKey' | 'title' | 'description' | 'sourceText'>;

const requirementHeading = /^\s*(?:#{1,6}\s*)?((?:SRS[-_ ]?)?(?:REQ|FR|BR|US)[-_ ]?\d{1,5})\s*(?:[-–—:.)]\s*)?(.*)$/i;
const listItem = /^\s*(?:[-*+]\s+|\d+[.)]\s+)(.+)$/;

/** Parses stable requirement IDs and their following lines from plain text or Markdown SRS content. */
export function parseSrsRequirements(input: string): ParsedRequirement[] {
  if (input.length > 200_000) throw new Error('SRS text is too long (maximum 200 KB).');
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  const hasExplicitIds = lines.some((line) => requirementHeading.test(line));
  const blocks: Array<{ key: string; heading: string; lines: string[] }> = [];
  let current: { key: string; heading: string; lines: string[] } | undefined;

  const flush = () => {
    if (current) blocks.push(current);
    current = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (current && current.lines.length) current.lines.push('');
      continue;
    }
    const heading = line.match(requirementHeading);
    if (heading) {
      flush();
      current = {
        key: heading[1].replace(/\s+/g, '').replace(/_/g, '-').toUpperCase(),
        heading: heading[2]?.trim() || '',
        lines: [line],
      };
      continue;
    }
    const item = line.match(listItem);
    if (item) {
      if (hasExplicitIds) {
        if (current) current.lines.push(line);
        continue;
      }
      flush();
      current = {
        key: `REQ-${String(blocks.length + 1).padStart(3, '0')}`,
        heading: item[1].trim(),
        lines: [line],
      };
      continue;
    }
    if (current) current.lines.push(line);
  }
  flush();

  const requirements = blocks
    .map((block) => {
      const sourceText = block.lines.join('\n').trim();
      const description = block.lines
        .slice(1)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      const title = block.heading || description.split(/[.!?]\s/)[0] || block.key;
      return {
        requirementKey: block.key,
        title: title.slice(0, 180),
        description: description || title,
        sourceText,
      };
    })
    .filter((requirement) => requirement.sourceText.length >= 8);

  if (!requirements.length) {
    throw new Error('No requirements found. Use IDs such as FR-001 or paste a numbered/bulleted requirement list.');
  }
  return requirements;
}
