import type { SpecRecord } from './types.ts';

export function displaySpecVersion(spec: Pick<SpecRecord, 'versionLabel' | 'specVersion'>): string {
  const label = spec.versionLabel.trim();
  const version = /^v[12]$/i.test(label) || !label ? spec.specVersion.trim() : label;
  return /^v[12]$/i.test(version) ? '' : version;
}
