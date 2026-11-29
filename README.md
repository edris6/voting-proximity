# O Meu Voto

Vote on what the Portuguese parliament (Assembleia da República) voted on, then
see which party you are closest to. The interface is in European Portuguese.

## Run it

Open `index.html` in a browser (double-click it). There is nothing to install
and no server.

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

There is no backend, account or analytics. A Content Security Policy blocks
network requests from the page. Answers are kept in `localStorage`. Links marked
↗ open parlamento.pt in a new tab, and only when you click them.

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
