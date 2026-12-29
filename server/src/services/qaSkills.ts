import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const skillDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../skills');

export function loadQaSkill(name: 'qa-test-case-generator' | 'qa-senior-reviewer' | 'qa-impact-analyst'): string {
  const filePath = path.join(skillDirectory, name, 'SKILL.md');
  return fs.readFileSync(filePath, 'utf8');
}

export const qaImpactAnalystSkill = loadQaSkill('qa-impact-analyst');
