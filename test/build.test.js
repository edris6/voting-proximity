// Guards what gets published to a static server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');

execFileSync(process.execPath, [path.join(root, 'scripts', 'build.mjs')]);
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(dist, path.join(entry.parentPath, entry.name)))
  .sort();
const read = (file) => readFileSync(path.join(dist, file), 'utf8');

test('publishes only the page, its styles and its scripts', () => {
  assert.deepEqual(files, [
    'css/style.css', 'data/votes.js', 'index.html',
    'js/app.js', 'js/parser.js', 'js/score.js', 'js/storage.js',
  ]);
});

test('the policy allows own scripts and styles and no other requests', () => {
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(read('index.html'))[1];
  assert.deepEqual(policy.split('; '), [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", 'img-src data:',
    "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
  ]);
});

test('the code uses nothing that could send data', () => {
  const sending = /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|RTCPeerConnection|importScripts|serviceWorker)\b|\bimport\(|document\.cookie|new Image\b|window\.open\(|location\.(href|search|assign|replace)\b|<form\b/;
  for (const file of files.filter((f) => f.startsWith('js/') || f === 'index.html')) {
    assert.doesNotMatch(read(file).replace(/<!--[\s\S]*?-->/g, ''), sending, file);
  }
  assert.doesNotMatch(read('css/style.css'), /url\(|@import/);
});
