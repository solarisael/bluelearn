import { href } from "../../shared.js";
import {
  accountRequest,
  publicRequest,
  watchAccount,
} from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import {
  authorLink,
  editionLabel,
  editionLink,
  fillArticle,
} from "./community-article.js";

const clone = (name) =>
  document
    .getElementById(`community-${name}`)
    .content.firstElementChild.cloneNode(true);

export async function render(ctx) {
  const { root, params, signal } = ctx;

  if (!params.has("edition")) return browse(ctx);

  const id = params.get("edition");

  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
    root.replaceChildren(clone("unavailable"));
    return;
  }

  let result;
  try {
    result = await publicRequest(`/community/${id}`, { signal });
  } catch (error) {
    if (signal.aborted) return;
    if (error.status !== 404) throw error;

    root.replaceChildren(clone("unavailable"));
    return;
  }

  if (signal.aborted) return;

  const { article, history } = result;
  const edition = history.find((item) => item.id === id.toLowerCase());
  const page = clone("reader");
  fillArticle(page.querySelector("article"), article, edition);
  showEditions(page.querySelector(".community-history"), history, edition);
  share(page, edition);
  root.replaceChildren(page);
  document.title = `${article.title} · Edition ${edition.number} · Bluelearn`;
  bindShelf(ctx, article, edition);

  if (!edition.verified_at) offerVerification(ctx, article, edition);
}

async function browse({ root, params, signal }) {
  const author = params.get("author");
  const index = Number(params.get("page"));
  const page =
    Number.isInteger(index) && index > 0 && index < 2 ** 32 ? index : 1;
  const query = new URLSearchParams({ page });

  if (author) query.set("author", author);

  const { guides, more } = await publicRequest(`/community?${query}`, {
    signal,
  });

  if (signal.aborted) return;

  const screen = clone("list");

  if (author) {
    screen.querySelector("h1").textContent = `Community · @${author}`;
    screen.querySelector("header .text-link").hidden = false;
  }

  const list = screen.querySelector("[data-guides]");

  for (const guide of guides) {
    const row = clone("guide");
    const [title, byline] = row.querySelectorAll("a");
    title.textContent = guide.title;
    title.href = editionLink(guide.id);
    byline.textContent = guide.author ? `@${guide.author}` : "Deleted account";

    if (guide.author) byline.href = authorLink(guide.author);
    else byline.className = "muted";

    row.querySelector("span").textContent = editionLabel(guide);
    const time = row.querySelector("time");
    time.dateTime = guide.published_at;
    time.textContent = new Date(guide.published_at).toLocaleDateString();
    const [summary, subjects] = row.querySelectorAll("p");
    summary.textContent = guide.summary;
    subjects.textContent = guide.subjects.join(" · ");
    list.append(row);
  }

  if (!guides.length)
    setNotice(
      screen.querySelector("[data-empty]"),
      page > 1
        ? "No more guides on this page."
        : "No Community guides published yet.",
    );

  const [newer, older] = screen.querySelectorAll("nav a");
  newer.hidden = page === 1;
  newer.href = href("community", "", { author, page: page - 1 });
  older.hidden = !more;
  older.href = href("community", "", { author, page: page + 1 });
  root.replaceChildren(screen);
}

function showEditions(nav, history, current) {
  if (history.length < 2) return;

  nav.hidden = false;
  const latest = nav.querySelector("[data-newest]");
  latest.hidden = history[0] === current;
  latest.href = editionLink(history[0].id);
  const editions = nav.querySelector("div");

  for (const item of history) {
    const link = document.createElement("a");
    link.href = editionLink(item.id);
    link.className = "btn";
    link.textContent = editionLabel(item);

    if (item === current) link.setAttribute("aria-current", "page");

    editions.append(link);
  }
}

function share(page, edition) {
  const target = new URL(editionLink(edition.id), location.origin).href;
  const notice = page.querySelector("[data-share]");
  page.querySelector("[data-copy]").onclick = async () => {
    try {
      await navigator.clipboard.writeText(target);
      setNotice(notice, "Link copied for this edition.", "success");
    } catch {
      setNotice(notice, `Share this edition: ${target}`, "info");
    }
  };
}

function bindShelf(ctx, article, { id }) {
  const item = {
    kind: "guide",
    slug: id,
    local: "1",
    edition: id,
    title: article.title,
    author: article.author || "Deleted account",
  };
  const button = ctx.root.querySelector("[data-save]");

  function show(saved) {
    const action = saved ? "Remove from library" : "Save to library";
    button.title = `${action} · ${ctx.shelfLabel}`;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(saved));
    button.querySelector("span").textContent = saved ? "Saved" : "Save";
  }

  if (ctx.shelfUnavailable) {
    button.disabled = true;
    button.title =
      "Save unavailable. Reconnect to your account and reload this page.";
    button.setAttribute("aria-label", button.title);
    return;
  }

  show(
    ctx.saved.some(
      (entry) =>
        entry.kind === "guide" && entry.edition === id && entry.local === "1",
    ),
  );
  button.onclick = async () => {
    button.disabled = true;
    try {
      const saved = await ctx.toggleSave(item);

      if (!ctx.signal.aborted && saved !== undefined) show(saved);
    } finally {
      if (!ctx.signal.aborted) button.disabled = false;
    }
  };
  ctx.visit(item);
}

function offerVerification({ root, signal }, article, edition) {
  const panel = root.querySelector(".community-decision");
  const notice = root.querySelector("[data-verification]");
  const form = panel.querySelector("form");
  const check = form.querySelector("input");
  const submit = form.querySelector("button");
  form.querySelector("strong").textContent =
    `${article.title} · Edition ${edition.number}`;
  submit.textContent = `Verify edition ${edition.number}`;
  check.onchange = () => {
    submit.disabled = !check.checked;
  };
  let active;
  let verified = false;

  watchAccount((user) => {
    active = user;
    panel.hidden =
      verified ||
      !user?.roles.includes("verifier") ||
      user.username === article.author;
    check.checked = false;
    submit.disabled = true;
    check.disabled = false;
  }, signal);

  form.onsubmit = async (event) => {
    event.preventDefault();

    if (panel.hidden || !check.checked || submit.disabled) return;

    const verifier = active;
    check.disabled = submit.disabled = true;
    setNotice(notice, "");

    try {
      await accountRequest(`/community/${edition.id}/verify`, {
        method: "POST",
        userId: verifier.id,
        signal,
        body: { standards_checked: true },
      });

      if (signal.aborted) return;

      verified = true;
      panel.hidden = true;
      root.querySelector("[data-mark]").textContent = "Verified";
      const current = root.querySelector(
        '.community-history [aria-current="page"]',
      );

      if (current) current.textContent = `Edition ${edition.number} · Verified`;

      setNotice(notice, `Edition ${edition.number} verified.`, "success");
      notice.tabIndex = -1;
      notice.focus();
    } catch (error) {
      if (signal.aborted || (active && active !== verifier)) return;

      check.disabled = check.checked = false;
      const messages = {
        403: "Only another account with the verifier role can verify this edition.",
        404: "This edition is not public. Return to Community to choose another.",
        409: "This edition was already verified. Reload the page for its current status.",
      };
      setNotice(notice, messages[error.status] || error.message, "error");
    }
  };
}
