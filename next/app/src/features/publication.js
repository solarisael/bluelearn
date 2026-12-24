import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import { accountRequest } from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { editionLink, fillArticle } from "./community-article.js";

const missing =
  "A reference is unavailable. Remove the link or replace it with a public reference before publishing.";
const stale =
  "The draft or preview changed. Reopen the saved draft and check the public preview again.";

function message(error) {
  if (error.status === 404)
    return "This account draft is no longer available. Open Drafts to choose another.";
  if (error.status === 409) return stale;
  if (error.status === 422)
    return "Check for private or missing references. Use public guide links or web addresses, upload images in Write, and put HTML examples in code blocks. Restricted drafts cannot be published.";

  return error.message;
}

// Never send a draft's arbitrary link or variant name to the public catalogue.
async function checkGuide({ guides, get }, link) {
  const query = new URLSearchParams(link.search);
  const slug = query.get("id");
  const variant = query.get("variant");

  if (!guides.some((guide) => guide.slug === slug)) throw new Error(missing);
  if (!variant) return;

  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ limit: 100, page });
    const { variants, total } = await get(
      `/guides/${encodeURIComponent(slug)}/variants?${params}`,
    );

    if (variants.some((guide) => guide.slug === variant)) return;
    if (!variants.length || page * 100 >= total) throw new Error(missing);
  }
}

async function disclose(ctx, panel, preview, signal) {
  const { article, request } = preview;
  fillArticle(panel.querySelector("article"), article, preview);
  const list = panel.querySelector("[data-references]");
  const links = panel.querySelectorAll(".prose a");
  const images = panel.querySelectorAll(".prose img");
  list.replaceChildren();

  for (const link of links) {
    if (link.getAttribute("href").startsWith("/guide/")) {
      await checkGuide(ctx, link);
      signal.throwIfAborted();
    }

    const item = document.createElement("li");
    item.textContent = [link.textContent, link.title, link.href]
      .filter(Boolean)
      .join(" · ");
    list.append(item);
  }

  for (const image of images) {
    const item = document.createElement("li");
    item.textContent = ["Image", image.alt || "No description", image.title]
      .filter(Boolean)
      .join(" · ");
    list.append(item);
  }

  list.hidden = !list.childElementCount;
  panel.querySelector("[data-reference-count]").textContent =
    `One guide · ${links.length} links · ${images.length} images`;
  const answer = panel.querySelector("[data-answer]");
  answer.hidden = !request;

  if (request) {
    const link = answer.querySelector("a");
    link.href = href("requests", "", { request: `local-${request[0]}` });
    link.textContent = request[1];
  }

  for (const link of panel.querySelectorAll("a")) {
    link.target = "_blank";
    link.rel = "noreferrer noopener";
  }
}

export function mountPublication(ctx, { user, signal, draft }, remote) {
  const { root } = ctx;
  const offer = root.querySelector("[data-publication]");
  const open = offer.querySelector("[data-public-preview]");
  const warning = offer.querySelector("[data-preview-error]");
  const published = offer.querySelector("[data-published]");
  const panel = root.querySelector("[data-disclosure]");
  const form = panel.querySelector("form");
  const confirm = form.querySelector("input");
  const publish = form.querySelector('[type="submit"]');
  const error = panel.querySelector("[data-publish-error]");
  const back = panel.querySelectorAll("[data-close-public]");
  const controls = root.querySelectorAll(
    ".bpw-check, .bpw-storage, .bpw-actions",
  );
  const post = (action, body) =>
    accountRequest(`/community/drafts/${draft.id}/${action}`, {
      method: "POST",
      body,
      userId: user.id,
      signal,
    });
  let consent;
  offer.hidden = false;

  function show(visible) {
    for (const node of controls) node.hidden = visible;

    panel.hidden = !visible;
    confirm.checked = false;
    publish.disabled = true;
    setNotice(error, "");

    if (visible) {
      back[0].focus();
      window.scrollTo(0, 0);
    } else {
      consent = null;
      panel.querySelector(".prose").replaceChildren();
      open.focus();
    }
  }

  for (const button of back) button.onclick = () => show(false);
  confirm.onchange = () => {
    publish.disabled = !confirm.checked;
  };

  open.onclick = async () => {
    published.hidden = true;
    if (!draft.title.trim() || !draft.body.trim()) {
      setNotice(
        warning,
        "Return to writing and add a title and guide text before publishing.",
        "error",
      );
      return;
    }
    open.disabled = true;
    open.textContent = "Preparing preview…";
    const toggle = root.querySelector(".bpw-toggle");
    toggle.disabled = true;
    setNotice(warning, "");

    try {
      if (!(await remote.flush()) || signal.aborted) {
        if (!signal.aborted)
          setNotice(
            warning,
            "Save your changes before previewing this edition.",
            "error",
          );
        return;
      }

      const expected_updated_at = remote.revision();
      const preview = await post("preview", { expected_updated_at });

      if (signal.aborted) return;
      if (remote.revision() !== expected_updated_at) throw new Error(stale);
      if (preview.published) {
        published.href = editionLink(preview.published);
        published.hidden = false;
        setNotice(warning, "This saved version is already public.", "info");
        published.focus();
        return;
      }

      await disclose(ctx, panel, preview, signal);

      if (signal.aborted) return;
      if (remote.revision() !== expected_updated_at) throw new Error(stale);

      consent = { expected_updated_at, confirmation: preview.confirmation };
      show(true);
    } catch (failure) {
      if (!signal.aborted) setNotice(warning, message(failure), "error");
    } finally {
      open.disabled = toggle.disabled = false;
      open.textContent = "Preview for Community";
    }
  };

  form.onsubmit = async (event) => {
    event.preventDefault();

    if (!consent || !confirm.checked || publish.disabled) return;
    if (consent.expected_updated_at !== remote.revision()) {
      setNotice(error, stale);
      return;
    }

    for (const button of back) button.disabled = true;
    publish.disabled = confirm.disabled = true;
    publish.textContent = "Publishing…";
    setNotice(error, "");

    try {
      const result = await post("publish", {
        ...consent,
        public_for_all: true,
      });

      if (signal.aborted) return;

      navigate(editionLink(result.id));
    } catch (failure) {
      if (signal.aborted) return;

      for (const button of back) button.disabled = false;
      confirm.checked = confirm.disabled = false;
      publish.textContent = "Publish to Community";
      setNotice(
        error,
        failure.status
          ? message(failure)
          : "Couldn’t confirm publication. Check Community or reopen the preview before trying again. Your draft is still saved.",
      );
    }
  };
}
