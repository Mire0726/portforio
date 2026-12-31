import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import MarkdownIt from "markdown-it";
import type { Plugin } from "vite";
import { CONTENT_DIR, loadProfile } from "./load-content.ts";
import { readMarkdown, isContentFile } from "../src/lib/frontmatter.ts";

const md = new MarkdownIt();
const esc = md.utils.escapeHtml;
const directory = path.join(CONTENT_DIR, "blog");

// A tear-off calendar leaf for the publication date.
function cover(date: string) {
  const [year, month, day] = date.split("-");
  const weekday = new Date(date).getUTCDay();
  const ink = ["#ac3f30", "#313f4c", "#445d52", "#53455a", "#394c59", "#4b4942", "#34578a"][weekday];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 148">
    <rect width="200" height="148" fill="#e9e5dd"/>
    <path d="M53 16h99v119l-98 2z" fill="#c6c1b6"/>
    <path d="M50 13h100v117l-100 3z" fill="#fffdf7"/>
    <path d="M50 13h100v9H50z" fill="${ink}"/>
    <g fill="${ink}" text-anchor="middle">
      <text x="100" y="46" font-family="monospace" font-size="12">${year} / ${month}</text>
      <text x="100" y="107" font-family="Georgia,serif" font-size="64">${day}</text>
    </g></svg>`;
}

function tagUrl(tag: string) {
  return "/blog/topics/" + Buffer.from(tag).toString("base64url") + "/";
}

async function pages() {
  const files = new Map<string, string>();
  const profile = await loadProfile();
  const brand = "blog";
  const author = esc(profile.name);
  function page(title: string, body: string) {
    return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/blog/style.css"></head><body><header><nav><a class="wordmark" href="/blog/">${brand}</a><a href="/">${author} のポートフォリオ ↗</a></nav></header><main>${body}</main></body></html>`;
  }
  const posts = await Promise.all((await readdir(directory)).filter(isContentFile).map(async file => {
    const slug = file.slice(0, -3);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw Error(`${file}: ファイル名は半角小文字・数字・ハイフンで指定してください`);
    const { fields, markdown } = readMarkdown(file, await readFile(path.join(directory, file), "utf8"));
    const title = esc(fields.str("title"));
    const date = fields.str("date");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toJSON()?.slice(0,10) !== date) fields.fail("date は YYYY-MM-DD で指定してください");
    const tags = [...new Set(fields.strList("tags").map(tag => tag.trim()).filter(Boolean))];
    const meta = `<div class="meta"><time datetime="${date}">${date.replaceAll("-", ".")}</time>${tags.map(t => `<a href="${tagUrl(t)}"># ${esc(t)}</a>`).join("")}</div>`;
    const url = `/blog/${slug}/`;
    const img = `<img src="${url}cover.svg" width="200" height="148" alt="">`;
    files.set(url + "cover.svg", cover(date));
    files.set(url + "index.html", page(`${title} | ${brand}`, `<article><h1>${title}</h1><div class="byline">${author} <span aria-hidden="true">/</span> ${meta}</div><div class="prose">${md.render(markdown)}</div></article><footer><a href="/blog/">← 記事一覧へ</a></footer>`));
    const excerpt = fields.optStr("description") ?? md.parse(markdown, {}).find((token, i, tokens) =>
      token.type === "inline" && tokens[i - 1]?.type === "paragraph_open"
    )?.children?.map(token => token.content).join("") ?? "";
    return { date, slug, tags, card: `<section class="entry"><div><h2><a href="${url}">${title}</a></h2><p class="excerpt">${esc(excerpt)}</p>${meta}</div>${img}</section>` };
  }));
  posts.sort((a,b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
  const tags = [...new Set(posts.flatMap(post => post.tags))].sort((a,b) => a.localeCompare(b, "ja"));
  function archive(selected?: string) {
    const matches = selected ? posts.filter(post => post.tags.includes(selected)) : posts;
    const options = tags.map(tag => `<li><a href="${tagUrl(tag)}"${tag === selected ? ' aria-current="page"' : ""}># ${esc(tag)}</a></li>`).join("");
    const heading = selected ? "# " + esc(selected) : "記事一覧";
    return page(selected ? heading + " | " + brand : brand, `
      <div class="archive">
        <aside aria-label="ブログ情報">
          <h2>プロフィール</h2>
          <p class="author">${author}</p><p class="role">${esc(profile.title)}</p>
          <p class="count">投稿数　${posts.length} 記事</p>
          ${tags.length ? `<h2>タグから探す</h2><ul><li><a href="/blog/"${selected ? "" : ' aria-current="page"'}>すべて</a></li>${options}</ul>` : ""}
        </aside>
        <section><h1 class="list-title">${heading}</h1>${matches.map(post => post.card).join("") || "<p>記事はまだありません。</p>"}</section>
      </div>`);
  }
  files.set("/blog/index.html", archive());
  for (const tag of tags) files.set(tagUrl(tag) + "index.html", archive(tag));
  return files;
}

export function blog(): Plugin {
  return {
    name: "static-blog",
    async generateBundle() {
      for (const [url, source] of await pages()) this.emitFile({ type: "asset", fileName: url.slice(1), source });
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split("?")[0] ?? "";
        if (!(url === "/blog" || url.startsWith("/blog/")) || url === "/blog/style.css") return next();
        try {
          const files = await pages();
          const body = files.get(url) ?? files.get(url.replace(/\/$/, "") + "/index.html");
          if (!body) { res.statusCode = 404; res.end("記事が見つかりません"); return; }
          res.setHeader("Content-Type", url.endsWith(".svg") ? "image/svg+xml" : "text/html; charset=utf-8");
          res.end(body);
        } catch (err) { next(err); }
      });
    },
  };
}
