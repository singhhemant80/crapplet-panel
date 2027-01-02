# Website build tools

The website pages are plain HTML. Two things are pre-built so pages load fast:

| What | File | Rebuild when |
|---|---|---|
| Tailwind CSS for each page | `css/<page>.css` | you add or change Tailwind classes in a page |
| Icon font (only the icons we use) | `fonts/material-symbols-outlined-subset.woff2` | you add a new Material Symbols icon |

```bash
cd public-site/tools
npm install
npm run build-css                     # all pages; updates each page's ?v= link
pip install fonttools brotli beautifulsoup4 lxml
npm pack material-symbols && tar xzf material-symbols-*.tgz
python3 build-icons.py package/material-symbols-outlined.woff2
```

A page's Tailwind settings (colours, fonts) live in its `<script type="application/json" id="tailwind-config">`.
New page: copy an existing page's `<head>`, then run `npm run build-css`.

## Footer

The footer is shared by every page. Edit `tools/footer.html` (markup) or `tools/footer.css` (styles), then run
`node tools/sync-footer.mjs` to copy it into all pages.

## Blog and Help Center

Articles are Markdown files in `tools/content/blog/` and `tools/content/kb/` (see the header of
`tools/build-content.mjs` for the front-matter fields). After adding or editing one, run
`node tools/build-content.mjs` — it rebuilds `/blog/`, `/kb/`, the help-center search index and the sitemap entries.
