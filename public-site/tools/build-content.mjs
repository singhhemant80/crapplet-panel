// Builds the Blog (/blog/) and the Help Center (/kb/) from Markdown files.
//
//   node public-site/tools/build-content.mjs
//
// Articles live in tools/content/blog/*.md and tools/content/kb/*.md. Each file starts with a front-matter block:
//
//   ---
//   title: How to connect to a Windows VPS with RDP
//   description: One or two sentences for Google and the article card.
//   category: Windows VPS            (blog: topic; kb: help-center section)
//   date: 2027-01-01
//   cta: windows                     (optional: which product box to show — see CTAS below)
//   ---
//
// The file name (without .md) becomes the URL: tools/content/kb/reset-vps-password.md → /kb/reset-vps-password.html.
// The site header comes from index.html and the footer from tools/footer.html, so run this after changing either.
// It also rewrites the blog/kb part of sitemap.xml and writes /kb/search.json for the header search.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ORIGIN = "https://crapplet.co.in";
const read = (p) => fs.readFileSync(path.join(SITE, p), "utf8");

// ── shared chrome, taken from the home page so it always matches the rest of the site ──
const home = read("index.html");
const grab = (re, what) => { const m = home.match(re); if (!m) throw new Error(`index.html: couldn't find ${what}`); return m[0]; };
const interFont = grab(/<style>@font-face\{font-family:"Inter"[\s\S]*?<\/style>/, "Inter font style");
const iconFont = grab(/<style>@font-face\{font-family:"Material Symbols Outlined"[\s\S]*?<\/style>/, "icon font style");
const iconPreload = grab(/<link rel="preload" href="\/fonts\/material-symbols-outlined-subset\.woff2[^>]*>/, "icon font preload");
const headerCss = grab(/<style data-inline="header\.css">[\s\S]*?<\/style>/, "header.css");
const headerHtml = grab(/<header id="site-header"[\s\S]*?<\/header>/, "site header");
const footerHtml = read("tools/footer.html").trim();
const footerCss = `<style data-inline="footer.css">${read("tools/footer.css").trim()}</style>`;
const contentCss = `<style data-inline="content.css">${read("tools/content.css").trim()}</style>`;

const CTAS = {
  linux: ["Linux VPS in India", "Full root access, NVMe SSD and instant setup from our Tier III data centre in Noida.", "/linux-vps-hosting.html", "See Linux VPS plans"],
  windows: ["Windows VPS with RDP", "Genuine Windows Server licence, full RDP access and instant setup.", "/windows-vps-hosting.html", "See Windows VPS plans"],
  forex: ["Forex VPS for MT4 / MT5", "Keep your EAs running 24/7 on a low-latency Windows VPS.", "/forex-vps-hosting.html", "See Forex VPS plans"],
  tally: ["Tally on Cloud", "Use Tally from anywhere, with your data on a secure Indian server.", "/tally-on-cloud.html", "See Tally on Cloud"],
  n8n: ["n8n VPS Hosting", "Self-host n8n with unlimited workflows on your own VPS.", "/n8n-vps-hosting.html", "See n8n plans"],
  minecraft: ["Minecraft VPS", "Run your own Minecraft server with full control.", "/minecraft-vps-hosting.html", "See Minecraft plans"],
  dedicated: ["Dedicated Servers", "Bare-metal servers, fully yours, in our Noida data centre.", "/dedicated-hosting.html", "See dedicated servers"],
  gpu: ["GPU Servers", "NVIDIA GPU servers for AI training, inference and rendering.", "/gpu-server.html", "See GPU servers"],
  colo: ["Colocation in Noida", "Bring your own servers to our Tier III data centre.", "/colocation.html", "See colocation"],
  ddos: ["DDoS Protection", "Always-on protection for your servers and websites.", "/ddos-protection.html", "See DDoS protection"],
  shared: ["Web Hosting with cPanel", "Fast, affordable hosting for websites and blogs.", "/shared-hosting.html", "See hosting plans"],
  wordpress: ["WordPress Hosting", "Hosting tuned for WordPress, with free migration.", "/wordpress-hosting.html", "See WordPress plans"],
  reseller: ["Reseller Hosting", "Start your own hosting business with WHM.", "/reseller-hosting.html", "See reseller plans"],
  domain: ["Domain Names", "Search and register your domain in a minute.", "/domain.html", "Search domains"],
  support: ["Need a hand?", "Our team is available 24/7 on tickets, WhatsApp and phone.", "/client/tickets/new", "Open a support ticket"],
};

// ── tiny Markdown → HTML (headings, paragraphs, lists, tables, code, quotes, links, bold/italic) ──
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(`<code>${esc(c)}</code>`); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => {
      const ext = /^https?:/.test(u) && !u.startsWith(ORIGIN);
      return `<a href="${u}"${ext ? ' target="_blank" rel="noopener"' : ""}>${t}</a>`;
    });
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[i]);
}
function markdown(src) {
  const lines = src.replace(/\r/g, "").split("\n");
  const out = [], toc = [];
  let i = 0;
  const para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para.length = 0; } };
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) {
      flush(); const lang = l.slice(3).trim(); const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(`<pre${lang ? ` data-lang="${esc(lang)}"` : ""}><code>${esc(buf.join("\n"))}</code></pre>`); continue;
    }
    let m;
    if ((m = l.match(/^(#{2,4})\s+(.*)$/))) {
      flush(); const lvl = m[1].length, text = inline(m[2]), id = slugify(m[2]);
      if (lvl === 2) toc.push([id, m[2].replace(/[*`]/g, "")]);
      out.push(`<h${lvl} id="${id}">${text}</h${lvl}>`); i++; continue;
    }
    if (/^>\s?/.test(l)) {
      flush(); const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      let cls = "note", body = buf.join(" ");
      const t = body.match(/^\*\*(Tip|Note|Warning|Important):?\*\*:?\s*/i);
      if (t) { cls = t[1].toLowerCase() === "warning" || t[1].toLowerCase() === "important" ? "warn" : "tip"; }
      out.push(`<div class="callout callout-${cls}">${inline(body)}</div>`); continue;
    }
    if (/^\|/.test(l)) {
      flush(); const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(rows[0]), body = rows.slice(2).map(cells);
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^(\s*)([-*]|\d+\.)\s+/.test(l)) {
      flush(); const ordered = /^\s*\d+\./.test(l); const items = [];
      while (i < lines.length && (/^\s*([-*]|\d+\.)\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        const x = lines[i++];
        if (/^\s*([-*]|\d+\.)\s+/.test(x)) items.push(x.replace(/^\s*([-*]|\d+\.)\s+/, ""));
        else items[items.length - 1] += " " + x.trim();
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</${tag}>`); continue;
    }
    if (!l.trim()) { flush(); i++; continue; }
    para.push(l.trim()); i++;
  }
  flush();
  return { html: out.join("\n"), toc };
}

function load(kind) {
  const dir = path.join(SITE, "tools/content", kind);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => {
    const raw = fs.readFileSync(path.join(dir, f), "utf8");
    const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!m) throw new Error(`${kind}/${f}: missing front matter`);
    const meta = Object.fromEntries(m[1].split("\n").filter(Boolean).map((x) => { const k = x.indexOf(":"); return [x.slice(0, k).trim(), x.slice(k + 1).trim().replace(/^"(.*)"$/, "$1")]; }));
    for (const k of ["title", "description", "category", "date"]) if (!meta[k]) throw new Error(`${kind}/${f}: missing ${k}`);
    const { html, toc } = markdown(m[2]);
    const words = m[2].split(/\s+/).length;
    const text = m[2].replace(/```[\s\S]*?```/g, " ").replace(/[#>*`|\[\]()_-]/g, " ").replace(/\s+/g, " ").trim();
    return { ...meta, order: Number(meta.order || 100), slug: f.replace(/\.md$/, ""), kind, html, toc, minutes: Math.max(2, Math.ceil(words / 200)), text };
  }).sort((a, b) => (a.order - b.order) || b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

const fmtDate = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const ORG = { "@type": "Organization", "@id": `${ORIGIN}/#org`, name: "Crapplet Cloud", url: `${ORIGIN}/`, logo: `${ORIGIN}/Crapplet_Icon.png` };

function page({ title, description, url, type = "website", jsonld, body, extraHead = "" }) {
  const full = `${title} | Crapplet Cloud`;
  return `<!DOCTYPE html>
<html class="light" lang="en-IN">
<head>
<meta charset="utf-8"/>
<link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin/>
${interFont}
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}"/>
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1"/>
<link rel="canonical" href="${ORIGIN}${url}"/>
<meta name="theme-color" content="#7c3aed"/>
<link rel="icon" type="image/png" href="/Crapplet_Icon.png"/>
<link rel="apple-touch-icon" href="/Crapplet_Icon.png"/>
<meta property="og:site_name" content="Crapplet Cloud"/>
<meta property="og:locale" content="en_IN"/>
<meta property="og:type" content="${type}"/>
<meta property="og:url" content="${ORIGIN}${url}"/>
<meta property="og:title" content="${esc(full)}"/>
<meta property="og:description" content="${esc(description)}"/>
<meta property="og:image" content="${ORIGIN}/og/index.jpg"/>
<meta name="twitter:card" content="summary_large_image"/>
<meta name="twitter:title" content="${esc(full)}"/>
<meta name="twitter:description" content="${esc(description)}"/>
<meta name="twitter:image" content="${ORIGIN}/og/index.jpg"/>
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": [ORG, ...jsonld] })}</script>
${iconPreload}
${iconFont}
${headerCss}
${footerCss}
${contentCss}
${extraHead}
</head>
<body class="cx-body">
${headerHtml}
<main class="cx-main">
${body}
</main>
${footerHtml}
<script src="/header.js"></script>
<script src="/currency.js"></script>
<script src="/whatsapp.js" defer></script>
<script src="/tracking.js?v=2" defer></script>
</body>
</html>
`;
}

const crumbs = (items) => `<nav class="cx-crumbs" aria-label="Breadcrumb">${items.map(([t, u], i) => (u && i < items.length - 1 ? `<a href="${u}">${esc(t)}</a>` : `<span>${esc(t)}</span>`)).join('<span class="sep">/</span>')}</nav>`;
const crumbLd = (items) => ({ "@type": "BreadcrumbList", itemListElement: items.map(([t, u], i) => ({ "@type": "ListItem", position: i + 1, name: t, ...(u ? { item: ORIGIN + u } : {}) })) });
const ctaBox = (key) => {
  const c = CTAS[key]; if (!c) return "";
  return `<aside class="cx-cta"><strong>${esc(c[0])}</strong><p>${esc(c[1])}</p><a class="cx-btn" href="${c[2]}">${esc(c[3])} →</a></aside>`;
};
const card = (a, base) => `<a class="cx-card" href="/${base}/${a.slug}.html"><span class="cx-pill">${esc(a.category)}</span><h3>${esc(a.title)}</h3><p>${esc(a.description)}</p><span class="cx-meta">${a.minutes} min read</span></a>`;

function articlePage(a, all, section) {
  const isKb = section === "kb";
  const base = isKb ? "kb" : "blog";
  const root = isKb ? ["Help Center", "/kb/"] : ["Blog", "/blog/"];
  const url = `/${base}/${a.slug}.html`;
  const trail = [["Home", "/"], root, [a.category, isKb ? `/kb/#${slugify(a.category)}` : `/blog/#${slugify(a.category)}`], [a.title, url]];
  const related = all.filter((x) => x !== a && x.category === a.category).slice(0, 3);
  const more = related.length < 3 ? all.filter((x) => x !== a && !related.includes(x)).slice(0, 3 - related.length) : [];
  const toc = a.toc.length >= 3 ? `<nav class="cx-toc" aria-label="On this page"><strong>On this page</strong>${a.toc.map(([id, t]) => `<a href="#${id}">${esc(t)}</a>`).join("")}</nav>` : "";
  const help = isKb ? `<div class="cx-help"><div><strong>Still stuck?</strong><p>Our team replies 24/7. Tell us what you tried and we'll sort it out.</p></div><div class="cx-help-btns"><a class="cx-btn" href="/client/tickets/new">Open a ticket</a><a class="cx-btn cx-btn-ghost" href="https://wa.me/919039573607" target="_blank" rel="noopener">WhatsApp us</a></div></div>` : "";
  const body = `
<div class="cx-wrap">
${crumbs(trail)}
<div class="cx-article-grid">
<article class="cx-article">
  <header class="cx-head">
    <span class="cx-pill">${esc(a.category)}</span>
    <h1>${esc(a.title)}</h1>
    <p class="cx-lede">${esc(a.description)}</p>
    <p class="cx-meta">${isKb ? "Updated" : "Published"} ${fmtDate(a.date)} · ${a.minutes} min read · Crapplet Cloud Team</p>
  </header>
  <div class="cx-prose">
${a.html}
  </div>
  ${help}
</article>
<aside class="cx-side">
  ${toc}
  ${ctaBox(a.cta || (isKb ? "support" : ""))}
</aside>
</div>
${related.length + more.length ? `<section class="cx-related"><h2>${isKb ? "Related guides" : "Keep reading"}</h2><div class="cx-grid">${[...related, ...more].map((x) => card(x, base)).join("")}</div></section>` : ""}
</div>`;
  const ld = [
    { "@type": isKb ? "TechArticle" : "BlogPosting", headline: a.title, description: a.description, datePublished: a.date, dateModified: a.updated || a.date, author: { "@id": `${ORIGIN}/#org` }, publisher: { "@id": `${ORIGIN}/#org` }, mainEntityOfPage: ORIGIN + url, inLanguage: "en-IN", articleSection: a.category },
    crumbLd(trail),
  ];
  return page({ title: a.title, description: a.description, url, type: "article", jsonld: ld, body });
}

function groups(list) {
  const g = new Map();
  for (const a of list) { if (!g.has(a.category)) g.set(a.category, []); g.get(a.category).push(a); }
  return g;
}

function blogIndex(list) {
  const g = groups(list);
  const chips = [`<button class="cx-chip is-on" data-cat="">All</button>`, ...[...g.keys()].map((c) => `<button class="cx-chip" data-cat="${esc(slugify(c))}">${esc(c)}</button>`)].join("");
  const body = `
<section class="cx-hero"><div class="cx-wrap">
  ${crumbs([["Home", "/"], ["Blog", "/blog/"]])}
  <h1>The Crapplet Blog</h1>
  <p>Practical guides on VPS, servers, hosting, trading setups and more — written by the team that runs our Noida data centre.</p>
  <div class="cx-chips" role="group" aria-label="Filter by topic">${chips}</div>
</div></section>
<div class="cx-wrap">
  <div class="cx-grid" id="cx-list">${list.map((a) => card(a, "blog").replace('class="cx-card"', `class="cx-card" data-cat="${slugify(a.category)}" id="${slugify(a.category)}-${a.slug}"`)).join("")}</div>
</div>
<script>(function(){var chips=document.querySelectorAll('.cx-chip'),cards=document.querySelectorAll('#cx-list .cx-card');function pick(c){chips.forEach(function(b){b.classList.toggle('is-on',b.dataset.cat===c)});cards.forEach(function(k){k.style.display=!c||k.dataset.cat===c?'':'none'})}chips.forEach(function(b){b.addEventListener('click',function(){pick(b.dataset.cat);history.replaceState(null,'',b.dataset.cat?'#'+b.dataset.cat:location.pathname)})});var h=location.hash.slice(1);if(h&&document.querySelector('.cx-chip[data-cat="'+h+'"]'))pick(h)})();</script>`;
  return page({ title: "Blog — VPS, Servers & Hosting Guides", description: "Guides on VPS hosting, Windows RDP, Forex VPS, Tally on Cloud, dedicated and GPU servers, WordPress and more from Crapplet Cloud, India.", url: "/blog/", jsonld: [{ "@type": "Blog", name: "The Crapplet Blog", url: `${ORIGIN}/blog/`, publisher: { "@id": `${ORIGIN}/#org` } }, crumbLd([["Home", "/"], ["Blog", "/blog/"]])], body });
}

function kbIndex(list) {
  const g = groups(list);
  const sections = [...g.entries()].map(([c, arts]) => `<section class="cx-kbsec" id="${slugify(c)}"><h2>${esc(c)}</h2><ul>${arts.map((a) => `<li><a href="/kb/${a.slug}.html">${esc(a.title)}</a></li>`).join("")}</ul></section>`).join("");
  const body = `
<section class="cx-hero cx-hero-kb"><div class="cx-wrap">
  ${crumbs([["Home", "/"], ["Help Center", "/kb/"]])}
  <h1>How can we help?</h1>
  <p>Step-by-step guides for your client area, VPS, hosting, domains and billing.</p>
  <div class="cx-search"><input id="kb-q" type="search" placeholder="Search the help center… e.g. reset password, RDP, invoice" aria-label="Search the help center" autocomplete="off"><div id="kb-res" class="cx-search-res" role="listbox"></div></div>
</div></section>
<div class="cx-wrap">
  <div class="cx-kbgrid">${sections}</div>
  <div class="cx-help"><div><strong>Can't find what you need?</strong><p>Our support team is available 24/7 — urgent tickets are answered within the hour.</p></div><div class="cx-help-btns"><a class="cx-btn" href="/client/tickets/new">Open a ticket</a><a class="cx-btn cx-btn-ghost" href="https://wa.me/919039573607" target="_blank" rel="noopener">WhatsApp us</a><a class="cx-btn cx-btn-ghost" href="tel:+919039573607">+91 90395 73607</a></div></div>
</div>
<script>(function(){var q=document.getElementById('kb-q'),box=document.getElementById('kb-res'),idx=null;
function esc(s){return s.replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function load(){if(idx)return Promise.resolve(idx);return fetch('/kb/search.json').then(function(r){return r.json()}).then(function(j){idx=j.filter(function(x){return x.u.indexOf('/kb/')===0});return idx})}
function run(){var v=q.value.trim().toLowerCase();if(v.length<2){box.classList.remove('open');box.innerHTML='';return}load().then(function(list){var words=v.split(/\\s+/);var hits=list.map(function(a){var t=a.t.toLowerCase(),b=(a.d+' '+a.x).toLowerCase(),s=0;words.forEach(function(w){if(t.indexOf(w)>=0)s+=5;if(b.indexOf(w)>=0)s+=1});return[s,a]}).filter(function(h){return h[0]>=words.length}).sort(function(a,b){return b[0]-a[0]}).slice(0,8);
box.innerHTML=hits.length?hits.map(function(h){return'<a href="'+h[1].u+'"><strong>'+esc(h[1].t)+'</strong><span>'+esc(h[1].c)+'</span></a>'}).join(''):'<div class="none">No matching guides — <a href="/client/tickets/new">ask our team</a>.</div>';box.classList.add('open')})}
q.addEventListener('input',run);q.addEventListener('focus',run);document.addEventListener('click',function(e){if(!e.target.closest('.cx-search'))box.classList.remove('open')});q.addEventListener('keydown',function(e){if(e.key==='Enter'){var a=box.querySelector('a');if(a)location.href=a.href}})})();</script>`;
  return page({ title: "Help Center — Guides for Your VPS, Hosting & Billing", description: "Crapplet Cloud help center: how to use the client area, connect to your VPS, reinstall the OS, pay invoices, add funds, manage domains, KYC and more.", url: "/kb/", jsonld: [{ "@type": "CollectionPage", name: "Crapplet Help Center", url: `${ORIGIN}/kb/` }, crumbLd([["Home", "/"], ["Help Center", "/kb/"]])], body });
}

// ── build ──
const blog = load("blog");
const kb = load("kb");
for (const d of ["blog", "kb"]) {
  fs.mkdirSync(path.join(SITE, d), { recursive: true });
  for (const f of fs.readdirSync(path.join(SITE, d))) if (f.endsWith(".html")) fs.unlinkSync(path.join(SITE, d, f)); // drop pages whose .md was deleted
}
for (const a of blog) fs.writeFileSync(path.join(SITE, "blog", `${a.slug}.html`), articlePage(a, blog, "blog"));
for (const a of kb) fs.writeFileSync(path.join(SITE, "kb", `${a.slug}.html`), articlePage(a, kb, "kb"));
fs.writeFileSync(path.join(SITE, "blog/index.html"), blogIndex(blog));
fs.writeFileSync(path.join(SITE, "kb/index.html"), kbIndex(kb));
// standalone pages (compare, status…): tools/content/pages/*.html, first line `<!-- {"title":…,"description":…,"url":"/x.html"} -->`
const pagesDir = path.join(SITE, "tools/content/pages");
const standalone = fs.existsSync(pagesDir) ? fs.readdirSync(pagesDir).filter((f) => f.endsWith(".html")) : [];
for (const f of standalone) {
  const raw = fs.readFileSync(path.join(pagesDir, f), "utf8");
  const m = raw.match(/^<!--\s*(\{[\s\S]*?\})\s*-->\n?/);
  if (!m) throw new Error(`pages/${f}: missing meta comment`);
  const meta = JSON.parse(m[1]);
  const trail = [["Home", "/"], [meta.crumb || meta.title, meta.url]];
  const body = raw.slice(m[0].length).replace("{{crumbs}}", crumbs(trail));
  fs.writeFileSync(path.join(SITE, meta.url.replace(/^\//, "")), page({ title: meta.title, description: meta.description, url: meta.url, jsonld: [{ "@type": "WebPage", name: meta.title, url: ORIGIN + meta.url }, crumbLd(trail)], body, extraHead: meta.noindex ? '<meta name="robots" content="noindex"/>' : "" }));
}
const search = [...kb.map((a) => ({ u: `/kb/${a.slug}.html`, t: a.title, d: a.description, c: `Help · ${a.category}`, x: a.text.slice(0, 600) })), ...blog.map((a) => ({ u: `/blog/${a.slug}.html`, t: a.title, d: a.description, c: `Blog · ${a.category}`, x: "" }))];
fs.writeFileSync(path.join(SITE, "kb/search.json"), JSON.stringify(search));

// sitemap: keep the site's own pages, replace the blog/kb entries
const smPath = path.join(SITE, "sitemap.xml");
let sm = fs.readFileSync(smPath, "utf8").replace(/\s*<url>\s*<loc>https:\/\/crapplet\.co\.in\/(blog|kb)\/[\s\S]*?<\/url>/g, "");
const entries = [["/blog/", blog[0]?.date], ["/kb/", kb[0]?.date], ...blog.map((a) => [`/blog/${a.slug}.html`, a.updated || a.date]), ...kb.map((a) => [`/kb/${a.slug}.html`, a.updated || a.date])]
  .map(([u, d]) => `  <url>\n    <loc>${ORIGIN}${u}</loc>\n    <lastmod>${d || new Date().toISOString().slice(0, 10)}</lastmod>\n  </url>`).join("\n");
sm = sm.replace(/\s*<\/urlset>/, `\n${entries}\n</urlset>`);
fs.writeFileSync(smPath, sm);
console.log(`blog: ${blog.length} articles · help center: ${kb.length} guides · pages: ${standalone.length}`);
