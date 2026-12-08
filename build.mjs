import { mkdir, readFile, writeFile } from 'node:fs/promises';

const manifest = {
  id: 'personal-project-importer',
  name: 'Personal Project Importer',
  version: '1.0.0',
  minSupVersion: '19.1.0',
  manifestVersion: 1,
  description: 'Preview and create a Super Productivity project from a Markdown file or pasted text.',
  hooks: [],
  permissions: [],
  iFrame: true,
};

const [core, view, markdown] = await Promise.all([
  readFile(new URL('./core.js', import.meta.url), 'utf8'),
  readFile(new URL('./view.html', import.meta.url), 'utf8'),
  readFile(new URL('./example-project.md', import.meta.url), 'utf8'),
]);

const html = view.replace('/*__CORE__*/', () => core)
  .replace('/*__EXAMPLE__*/', () => JSON.stringify(markdown).replaceAll('<', '\\u003c'));
if (Buffer.byteLength(html) > 100_000) throw new Error('Plugin page exceeds 100 KB.');

const folder = new URL('./package/', import.meta.url);
await mkdir(folder, { recursive: true });
await Promise.all([
  writeFile(new URL('manifest.json', folder), JSON.stringify(manifest, null, 2)),
  writeFile(new URL('index.html', folder), html),
]);
