// Rebuilds data/votes.js from the official open data of the Assembleia da República.
//
//   node scripts/update-data.mjs                     download the latest legislature
//   node scripts/update-data.mjs file.json [...]     use files already downloaded
//
//   --force        accept data that drops earlier votes (e.g. a new legislature)
//   --out=FILE     write somewhere other than data/votes.js
//
// Apart from the build output, this script is the only part of the project that
// uses the network. The file is only written when its contents change.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const Parser = createRequire(import.meta.url)('../js/parser.js');
const SITE = 'https://www.parlamento.pt';
const PAGES = ['/Cidadania/Paginas/DAIniciativas.aspx', '/Cidadania/Paginas/DAatividades.aspx'];
const PREFIX = 'globalThis.VP_DATA = ';
const ATTEMPTS = 3;
const TIMEOUT_MS = 180_000;
const RETRY_MS = Number(process.env.VP_RETRY_MS ?? 10_000);
/** Share of the previous votes that must still be present, unless --force. */
const MIN_KEPT = 0.98;

/**
 * Requests a URL and reads the body with `read`, retrying both: a cut-off
 * download shows up as a read error. fetch asks for compression by itself.
 */
async function get(url, read) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      return await read(response);
    } catch (error) {
      const reason = error.cause?.message ?? error.message;
      if (attempt === ATTEMPTS) throw new Error(`${reason} (${ATTEMPTS} tentativas) em ${url}`);
      console.warn(`Tentativa ${attempt} falhou: ${reason}. A repetir…`);
      await sleep(attempt * RETRY_MS);
    }
  }
}

function links(html) {
  return [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, label]) => ({
    href: href.replaceAll('&amp;', '&'),
    label: label.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
  }));
}

/** The open data pages list the newest legislature first. */
async function download(page) {
  const text = (response) => response.text();
  const folder = links(await get(SITE + page, text)).find((l) => /^[IVXL]+ Legislatura$/.test(l.label));
  if (!folder) throw new Error(`Não encontrei a legislatura em ${page}. O site pode ter mudado.`);
  const file = links(await get(new URL(folder.href, SITE), text)).find((l) => /_json\.txt$/i.test(l.label));
  if (!file) throw new Error(`Não encontrei o ficheiro JSON da ${folder.label}.`);

  const started = Date.now();
  console.log(`A descarregar ${file.label} (${folder.label})…`);
  // json() also removes the byte order mark these files may start with.
  const raw = await get(file.href, (response) => response.json());
  console.log(`${file.label} recebido em ${((Date.now() - started) / 1000).toFixed(1)} s`);
  return raw;
}

const readLocal = async (path) => JSON.parse((await readFile(path, 'utf8')).replace(/^﻿/, ''));

/** One record per line, in a fixed order, so that git diffs show what changed. */
function serialise({ version, parties, items, votes }) {
  const itemLines = Object.keys(items).sort()
    .map((key) => `${JSON.stringify(key)}:${JSON.stringify(items[key])}`);
  const voteLines = [...votes]
    .sort((a, b) => b.d.localeCompare(a.d) || Number(b.id) - Number(a.id))
    .map((vote) => JSON.stringify(vote));
  return [
    '// Gerado por scripts/update-data.mjs. Fonte: dados abertos da Assembleia da República.',
    `${PREFIX}{"version":${version},"parties":${JSON.stringify(parties)},`,
    `"items":{\n${itemLines.join(',\n')}\n},`,
    `"votes":[\n${voteLines.join(',\n')}\n]};`,
    '',
  ].join('\n');
}

/** Returns the current file and its vote ids, or nulls if there is none yet. */
async function readPrevious(path) {
  let content;
  try {
    content = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { content: null, ids: [] };
    throw error;
  }
  try {
    const json = content.slice(content.indexOf(PREFIX) + PREFIX.length, content.lastIndexOf(';'));
    return { content, ids: JSON.parse(json).votes.map((v) => v.id) };
  } catch {
    return { content, ids: null }; // unreadable
  }
}

async function main(args) {
  const flags = args.filter((a) => a.startsWith('--'));
  const files = args.filter((a) => !a.startsWith('--'));
  const unknown = flags.find((f) => f !== '--force' && !f.startsWith('--out='));
  if (unknown) throw new Error(`Opção desconhecida: ${unknown}`);
  const force = flags.includes('--force');
  const out = flags.find((f) => f.startsWith('--out='));
  const output = out ? resolve(out.slice('--out='.length))
    : fileURLToPath(new URL('../data/votes.js', import.meta.url));

  // Both datasets are fetched at the same time, and each one is converted as
  // soon as it arrives so that the large original can be freed.
  const sources = files.length ? files.map((f) => () => readLocal(f)) : PAGES.map((p) => () => download(p));
  const parts = await Promise.all(sources.map(async (load) => Parser.convert(await load())));
  const data = Parser.fillUnanimous(Parser.merge(...parts));
  const content = serialise(data);

  const previous = await readPrevious(output);
  if (previous.content === content) {
    console.log(`Sem alterações: ${data.votes.length} votações.`);
    return;
  }

  const current = new Set(data.votes.map((v) => v.id));
  const known = new Set(previous.ids ?? []);
  const lost = [...known].filter((id) => !current.has(id)).length;
  const added = data.votes.filter((v) => !known.has(v.id)).length;
  if (!force && (previous.ids === null || lost > known.size * (1 - MIN_KEPT))) {
    throw new Error(previous.ids === null
      ? `Não consigo ler ${output}. Use --force para o substituir.`
      : `Os novos dados perdem ${lost} de ${known.size} votações. Nada foi alterado. `
        + 'Se for esperado (nova legislatura), use --force.');
  }

  await mkdir(dirname(output), { recursive: true });
  await writeFile(`${output}.tmp`, content);
  await rename(`${output}.tmp`, output); // never leaves a half-written file
  const latest = data.votes.reduce((max, v) => (v.d > max ? v.d : max), '');
  console.log(`${data.votes.length} votações (${added} novas, ${lost} removidas), até ${latest} → ${output}`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`Erro: ${error.message}`);
  process.exitCode = 1;
}
