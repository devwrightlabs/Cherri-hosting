import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'src', 'templates');
const to = path.join(root, 'dist', 'templates');

if (!fs.existsSync(from)) {
  console.error('Template source directory is missing:', from);
  process.exit(1);
}

fs.mkdirSync(path.dirname(to), { recursive: true });
fs.cpSync(from, to, { recursive: true });
console.log('Copied templates to', to);
