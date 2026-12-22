import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yazl from 'yazl';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const FICTIONAL_MINI_GTFS_DIR = path.join(__dirname, '__fixtures__', 'fictional-mini-gtfs');

const DEFAULT_ARCHIVE_MTIME = new Date(Date.UTC(2026, 11, 14, 10, 0, 0));

/**
 * Pakuje wszystkie pliki `.txt` z podanego katalogu do archiwum ZIP.
 */
export function buildZipFromDir(
  sourceDir: string,
  outZipPath: string,
  mtime: Date = DEFAULT_ARCHIVE_MTIME,
): Promise<string> {
  const files = fs
    .readdirSync(sourceDir)
    .filter((name) => name.endsWith('.txt'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const entries: Record<string, Buffer> = {};
  for (const file of files) {
    entries[file] = fs.readFileSync(path.join(sourceDir, file));
  }

  return buildZipFromEntries(entries, outZipPath, mtime);
}

/**
 * Pakuje podaną mapę `{ nazwaPliku: treść }` do archiwum ZIP (z ustaloną datą modyfikacji).
 */
export function buildZipFromEntries(
  entries: Record<string, string | Buffer>,
  outZipPath: string,
  mtime: Date = DEFAULT_ARCHIVE_MTIME,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const zipfile = new yazl.ZipFile();
    for (const [name, content] of Object.entries(entries)) {
      const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
      zipfile.addBuffer(buf, name, { mtime });
    }

    const out = fs.createWriteStream(outZipPath);
    out.on('error', reject);
    out.on('close', () => resolve(outZipPath));

    zipfile.outputStream.on('error', reject);
    zipfile.outputStream.pipe(out);
    zipfile.end();
  });
}
