// Rebuilds data/votes.js from the official open data of the Assembleia da República.
//
//   node scripts/update-data.mjs                     download the latest legislature
//   node scripts/update-data.mjs file.json [...]     use files already downloaded
//
// This script is the only part of the project that uses the network.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const Parser = createRequire(import.meta.url)('../js/parser.js');
const OUTPUT = fileURLToPath(new URL('../data/votes.js', import.meta.url));
const SITE = 'https://www.parlamento.pt';
const PAGES = ['/Cidadania/Paginas/DAIniciativas.aspx', '/Cidadania/Paginas/DAatividades.aspx'];

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} em ${url}`);
  return response.text();
}

function links(html) {
  return [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, label]) => ({
    href: href.replaceAll('&amp;', '&'),
    label: label.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
  }));
}

/** The open data pages list the newest legislature first. */
async function latestFile(page) {
  const folder = links(await get(SITE + page)).find((l) => /^[IVXL]+ Legislatura$/.test(l.label));
  if (!folder) throw new Error(`Não encontrei a legislatura em ${page}. O site pode ter mudado.`);
  const file = links(await get(new URL(folder.href, SITE))).find((l) => /_json\.txt$/i.test(l.label));
  if (!file) throw new Error(`Não encontrei o ficheiro JSON da ${folder.label}.`);
  console.log(`A descarregar ${file.label} (${folder.label})…`);
  return get(file.href);
}

const sources = process.argv.slice(2);
const contents = [];
if (sources.length) for (const path of sources) contents.push(await readFile(path, 'utf8'));
else for (const page of PAGES) contents.push(await latestFile(page));

const raw = contents.map((c) => JSON.parse(c.replace(/^﻿/, '')));
// Two passes, so that unanimous votes in every file know the full list of parties.
const parties = Parser.merge(...raw.map((r) => Parser.parse(r))).parties;
const data = Parser.merge(...raw.map((r) => Parser.parse(r, parties)));
data.votes.sort((a, b) => b.d.localeCompare(a.d) || Number(b.id) - Number(a.id));

await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(OUTPUT, `// Gerado por scripts/update-data.mjs. Fonte: dados abertos da Assembleia da República.\nglobalThis.VP_DATA = ${JSON.stringify(data)};\n`);
console.log(`${data.votes.length} votações, ${data.parties.length} partidos, até ${data.votes[0].d} → ${OUTPUT}`);
