// Puts the shared footer (tools/footer.html + tools/footer.css) into every website page.
//
//   node public-site/tools/sync-footer.mjs
//
// Run it after changing footer.html or footer.css. Each page gets the footer markup in place of its <footer>…</footer>
// and the CSS inlined in <style data-inline="footer.css"> (added before </head> the first time).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const markup = fs.readFileSync(path.join(SITE, "tools", "footer.html"), "utf8").trim();
const css = fs.readFileSync(path.join(SITE, "tools", "footer.css"), "utf8").trim();
const SKIP = new Set(["api-docs.html"]); // has its own one-line footer
const FOOTER = /<footer\b[\s\S]*?<\/footer>/i;
const STYLE = /<style data-inline="footer\.css">[\s\S]*?<\/style>/;
const style = `<style data-inline="footer.css">${css}</style>`;

let n = 0;
for (const name of fs.readdirSync(SITE).filter((f) => f.endsWith(".html") && !SKIP.has(f))) {
  const file = path.join(SITE, name);
  let html = fs.readFileSync(file, "utf8");
  if (!FOOTER.test(html)) continue;
  const before = html;
  html = html.replace(FOOTER, () => markup);
  html = STYLE.test(html) ? html.replace(STYLE, () => style) : html.replace(/<\/head>/i, () => `${style}\n</head>`);
  if (html !== before) fs.writeFileSync(file, html);
  n++;
}
console.log(`footer synced on ${n} pages`);
