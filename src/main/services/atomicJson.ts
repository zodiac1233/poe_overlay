import * as fs from 'fs';
import * as path from 'path';

// Synchronous main-process saves cannot overlap. Keep the previous file intact
// until the entire new document has been written to the same filesystem.
export function writeJsonAtomic(file: string, value: unknown): void {
  const temp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* No temporary file to remove. */ }
    throw error;
  }
}
