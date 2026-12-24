import DOMPurify from "dompurify";
import katex from "katex";
import { href } from "../../shared.js";

export const editionLink = (edition) => href("community", "", { edition });
export const authorLink = (author) => href("community", "", { author });

export function editionLabel(edition) {
  return `Edition ${edition.number} · ${edition.verified_at ? "Verified" : "Not verified"}`;
}

export function fillArticle(node, article, edition) {
  const { author, subjects, summary } = article;
  node.querySelector("h1").textContent = article.title;
  const byline = node.querySelector(".community-author");
  byline.firstElementChild.textContent =
    author?.slice(0, 2).toUpperCase() || "–";
  byline.lastElementChild.textContent = author
    ? `@${author}`
    : "Deleted account";
  byline.lastElementChild.classList.toggle("bp-forward", !!author);

  if (author) byline.href = authorLink(author);
  else byline.removeAttribute("href");

  node.querySelector("[data-edition]").textContent =
    `Community · Edition ${edition.number}`;
  node.querySelector("[data-mark]").textContent = edition.verified_at
    ? "Verified"
    : "Not verified";
  const date = node.querySelector("time");

  if (edition.published_at) {
    date.dateTime = edition.published_at;
    date.textContent = new Date(edition.published_at).toLocaleDateString();
    date.hidden = false;
  }

  const topics = node.querySelector("[data-subjects]");
  topics.hidden = !subjects.length;
  topics.textContent = subjects.join(" · ");
  const deck = node.querySelector("[data-summary]");
  deck.hidden = !summary;
  deck.textContent = summary;

  // Preview and reader consume the same public projection. Resolve only images
  // carried in that projection, without ever mounting a remote image URL.
  const content = DOMPurify.sanitize(article.html, {
    ALLOWED_TAGS: [
      "a",
      "blockquote",
      "br",
      "code",
      "del",
      "em",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "hr",
      "img",
      "li",
      "ol",
      "p",
      "pre",
      "span",
      "strong",
      "table",
      "tbody",
      "td",
      "th",
      "thead",
      "tr",
      "ul",
    ],
    ALLOWED_ATTR: ["href", "title", "src", "alt", "class", "start", "align"],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });

  for (const image of content.querySelectorAll("img")) {
    const key = image.getAttribute("src");
    image.removeAttribute("src");

    if (Object.hasOwn(article.images, key)) image.src = article.images[key];
  }

  for (const link of content.querySelectorAll("a"))
    link.rel = "noreferrer noopener ugc";

  for (const math of content.querySelectorAll("span.math"))
    katex.render(math.textContent, math, {
      throwOnError: false,
      displayMode: math.classList.contains("math-display"),
      trust: false,
      maxSize: 20,
    });

  node.querySelector(".prose").replaceChildren(content);
}
