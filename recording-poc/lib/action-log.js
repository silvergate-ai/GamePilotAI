import fs from 'node:fs';
import path from 'node:path';

export class ActionLog {
  /** @param {string} filePath */
  constructor(filePath) {
    this.filePath = filePath;
    this.t0 = Date.now();
    this.entries = [];
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  /** @param {string} action @param {Record<string, unknown>} [detail] */
  log(action, detail = {}) {
    const entry = {
      ts: new Date().toISOString(),
      elapsedMs: Date.now() - this.t0,
      action,
      ...detail,
    };
    this.entries.push(entry);
    fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    return entry;
  }

  summary() {
    return {
      count: this.entries.length,
      path: this.filePath,
      durationMs: Date.now() - this.t0,
    };
  }
}