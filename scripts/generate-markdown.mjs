import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { parse } from "node-html-parser";
import { NodeHtmlMarkdown } from "node-html-markdown";

const root = new URL("../", import.meta.url);
const siteOrigin = "https://logicleaptechnologies.com";
const pages = [
  "index.html",
  "services.html",
  "contact.html",
  "support.html",
  "privacy-policy.html",
  "data-deletion.html",
  "refund-policy.html",
  "security.html",
  "terms.html",
  "404.html"
];

const converter = new NodeHtmlMarkdown({
  bulletMarker: "-",
  codeBlockStyle: "fenced",
  keepDataImages: false,
  useInlineLinks: true
});

function absoluteUrl(value, pageUrl) {
  if (!value || value.startsWith("mailto:") || value.startsWith("tel:")) return value;
  return new URL(value, pageUrl).toString();
}

// These pages ship with edited Markdown covering interactions that HTML
// conversion cannot describe (the flight controls, tabs and brief handoff).
const authored = new Set(["index.html", "services.html", "contact.html"]);
const fullSite = [];

for (const htmlFile of pages) {
  if (authored.has(htmlFile)) {
    const companion = new URL(basename(htmlFile, ".html") + ".md", root);
    fullSite.push(await readFile(companion, "utf8"));
    continue;
  }
  const html = await readFile(new URL(htmlFile, root), "utf8");
  const page = parse(html);
  const canonical = page.querySelector("link[rel='canonical']")?.getAttribute("href")
    ?? new URL("/" + htmlFile, siteOrigin).toString();
  const markdownPath = `/${basename(htmlFile, ".html")}.md`;
  const main = page.querySelector("main");
  if (!main) throw new Error(`Missing <main> in ${htmlFile}`);
  const heading = main.querySelector("h1");
  for (const br of heading?.querySelectorAll("br") ?? []) br.replaceWith(" ");
  const title = heading?.textContent.replace(/\s+/g, " ").trim() || page.querySelector("title")?.textContent.split("|")[0].trim();
  const description = page.querySelector("meta[name='description']")?.getAttribute("content")?.trim();

  heading?.remove();
  const ignored = "script, style, svg, .stripe, .eyebrow, [data-copy], [data-copy-status], [data-markdown-ignore], [hidden]";
  for (const element of main.querySelectorAll(ignored)) element.remove();
  for (const image of main.querySelectorAll("img")) {
    if (!image.getAttribute("alt")?.trim()) image.remove();
  }
  for (const link of main.querySelectorAll("a[href]")) {
    link.setAttribute("href", absoluteUrl(link.getAttribute("href"), canonical));
  }
  for (const image of main.querySelectorAll("img[src]")) {
    image.setAttribute("src", absoluteUrl(image.getAttribute("src"), canonical));
  }

  const body = converter.translate(main.innerHTML).trim().replace(/[ \t]+$/gm, "");
  const metadata = [
    `# ${title}`,
    description ? `\n> ${description}` : "",
    `\n- Canonical HTML: ${canonical}`,
    `- Markdown: ${new URL(markdownPath, siteOrigin)}`
  ].filter(Boolean).join("\n");
  const output = `${metadata}\n\n${body}\n`;

  await writeFile(new URL(markdownPath.slice(1), root), output);
  if (htmlFile !== "404.html") fullSite.push(output);
}

await writeFile(new URL("llms-full.txt", root), fullSite.join("\n---\n\n"));
