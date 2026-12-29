import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {string} dir
 * @param {{ minBytes?: number; requiredExtensions?: string[] }} [rules]
 */
export function validateRecordingArtifacts(dir, rules = {}) {
  const { minBytes = 1024, requiredExtensions = ['.webm'] } = rules;
  const result = {
    dir,
    ok: true,
    files: [],
    errors: [],
  };

  if (!fs.existsSync(dir)) {
    result.ok = false;
    result.errors.push('directory missing');
    return result;
  }

  for (const ext of requiredExtensions) {
    const matches = fs.readdirSync(dir).filter((f) => f.endsWith(ext));
    if (matches.length === 0) {
      result.ok = false;
      result.errors.push(`missing *${ext}`);
    }
    for (const name of matches) {
      const fp = path.join(dir, name);
      const stat = fs.statSync(fp);
      result.files.push({ name, bytes: stat.size });
      if (stat.size < minBytes) {
        result.ok = false;
        result.errors.push(`${name} too small (${stat.size} bytes)`);
      }
    }
  }

  return result;
}

/** @param {string} dir */
export function removePartialWebm(dir) {
  if (!fs.existsSync(dir)) return [];
  const removed = [];
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.webm') && name.includes('interrupted')) {
      fs.unlinkSync(path.join(dir, name));
      removed.push(name);
    }
  }
  return removed;
}