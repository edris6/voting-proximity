# O Meu Voto

Vote on what the Portuguese parliament (Assembleia da República) voted on, then
see which party you are closest to. The interface is in European Portuguese.

## Run it

Open `index.html` in a browser (double-click it). There is nothing to install
and no server is needed.

## Put it on a static server

```sh
node scripts/build.mjs
```

Upload the contents of `dist/` to any static host, at the root or in a
subfolder. It holds seven files: one HTML, one CSS and five JS (the vote data is
`data/votes.js`). Upload `dist/`, not the whole project. To try it locally:

```sh
python3 -m http.server --bind 127.0.0.1 --directory dist 8000
```

- Use HTTPS, and preferably a domain or subdomain used only by this app: other
  pages on the same origin can read its `localStorage`.
- Answers saved while opening the file from disk do not carry over to the server
  address. Move them with *Dados* → export, then import.
- To publish new votes, run the update script, build again and upload.
- Optional response headers, if your host lets you set them:

  ```
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Referrer-Policy: no-referrer
  ```

## How it works

- **Votar**: each vote offers *A favor*, *Abstenção*, *Contra* or *Saltar*
  (keys 1–4). Party positions and the result appear only after you answer.
- **Importância** (optional): mark how much a vote matters to you, before or
  after answering: *Pouca* ×0,5, *Normal* ×1 (default), *Muita* ×2,
  *Essencial* ×3.
- Votes **less than one month old** come first. Older ones are under
  *Anteriores* and are never shown unless you ask for them.
- By default, unanimous votes, article-by-article votes and procedural requests
  are hidden. Change this under *Filtros*.
- **Proximidade**: same choice = 1 point, one side abstaining = 0.5, yes against
  no = 0. The percentage is the average over the votes both you and the party
  took part in, weighted by importance. The counts shown next to it are not
  weighted.
- **Histórico**: change or delete answers, and bring skipped votes back.

## Privacy

There is no backend, account, cookie or analytics. The only requests are for the
app's own HTML, CSS and JS files. Answers, importance and filters are kept in
`localStorage` and are never sent anywhere. Imported files are read in the
browser. A Content Security Policy also blocks `fetch` and similar requests,
form submissions and anything loaded from other origins.

A server that hosts the app still sees what any web server sees when files are
requested, such as the IP address, browser name and time.

Links marked ↗ open parlamento.pt in a new tab, only when you click them, and
without a referrer. Parlamento.pt then knows which document was opened.

Clearing browser data deletes your answers. Some browsers also tie the storage
of a local page to its location, so export a backup (*Dados*) before moving this
folder or changing browser.

## Getting new votes

The app includes a snapshot in `data/votes.js`. It does not update by itself,
because it makes no network requests (and parlamento.pt does not let other pages
read its files). There are two ways to update it:

1. **In the app**: download the `…_json.txt` files from the open data pages for
   [Iniciativas](https://www.parlamento.pt/Cidadania/Paginas/DAIniciativas.aspx)
   and [Atividades](https://www.parlamento.pt/Cidadania/Paginas/DAatividades.aspx),
   then import them under *Dados*. They are processed in your browser.
2. **With the script** (Node 18 or later). It downloads the latest legislature
   and rewrites the snapshot:

   ```sh
   node scripts/update-data.mjs
   ```

   If you imported files in the app before, use *Remover dados importados* so the
   older import does not override the new snapshot.

   The file is only written when something changed. A run takes about 20 seconds,
   nearly all of it waiting for parlamento.pt to prepare its 100 MB file. The
   server offers no way to ask whether it changed, so every run downloads it
   (compressed). Both datasets are fetched at once, with up to three attempts per
   request. If the initiatives export covers a single session, the importer can
   keep missing initiative votes from earlier sessions of the same legislature.
   It refuses to write if any other earlier vote would be dropped, unless you
   add `--force`.

## Automatic updates with GitHub Actions

`.github/workflows/update-data.yml` runs every day at 06:23 UTC. It runs the
update script and the tests, and commits `data/votes.js` if it changed.

- **Turn it on:** push the repository to GitHub. There are no secrets to set up.
- **Try it now:** *Actions* → *Update votes* → *Run workflow*.
- **How often:** edit the `cron` line, which uses UTC. For example,
  `'23 6 * * 1'` runs on Mondays only. GitHub may start scheduled runs late.

### Things to know

- **Your static server won't update by itself.** After the workflow commits new
  data, run this and upload `dist/`:

  ```sh
  git pull --rebase && node scripts/build.mjs
  ```

- **Pull before your own pushes**, with `git pull --rebase`, because the workflow
  adds commits on GitHub.
- **A new legislature makes the run fail on purpose**, because earlier votes would
  disappear. Check the data, then run the workflow with *force* ticked.
- **Public repositories:** GitHub turns off scheduled workflows after 60 days
  without repository activity. Re-enable the workflow under *Actions*.

## What counts

- Plenary votes from the *Iniciativas* and *Atividades* files. Committee votes
  and other open data files are not read.
- The position recorded for each party. When a group is divided and only deputy
  counts are listed, the larger count wins; a tie gives no position. Individually
  named deputies are ignored.
- Unanimous votes without a party list are assigned to every party not marked
  absent.

This is not an official app of the Assembleia da República.

## Development

```sh
node --test
```

| File | Purpose |
| --- | --- |
| `js/parser.js` | official JSON → compact format (browser and script) |
| `js/score.js` | proximity, vote categories, one-month cutoff |
| `js/storage.js` | `localStorage` access |
| `js/app.js` | interface |
| `scripts/update-data.mjs` | rebuilds `data/votes.js` |
| `scripts/build.mjs` | creates `dist/` for a static server |
