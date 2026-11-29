// Creates dist/, the folder to upload to a static web server.
//
//   node scripts/build.mjs
//
// It holds index.html and the CSS and JS files that page loads, and nothing else
// (no tests, scripts or git history).
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);

const html = await readFile(new URL('index.html', root), 'utf8');
const assets = [...html.matchAll(/<(?:script src|link rel="stylesheet" href)="([^"]+)"/g)].map((m) => m[1]);
if (!assets.length || assets.some((a) => !/^[\w-]+\/[\w.-]+\.(js|css)$/.test(a))) {
  throw new Error(`Unexpected files referenced by index.html: ${assets.join(', ') || 'none'}`);
}

// "file:" is only needed to open the page from disk, so the server copy drops it.
const served = html.replaceAll(" 'self' file:", " 'self'");
if (served.includes('file:')) throw new Error('Could not tighten the Content Security Policy.');

await rm(dist, { recursive: true, force: true });
await mkdir(dist);
await writeFile(new URL('index.html', dist), served);
for (const asset of assets) {
  await mkdir(new URL('./', new URL(asset, dist)), { recursive: true });
  await copyFile(new URL(asset, root), new URL(asset, dist));
}

console.log(`${assets.length + 1} files → ${fileURLToPath(dist)}`);
