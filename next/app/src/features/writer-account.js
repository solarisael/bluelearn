import { href } from "../../shared.js";
import { accountRequest, getAccount, watchAccount } from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { referencedImages } from "./draftImages.js";

export const accountLink = (page, id) => href(page, "", { account: id });

// A device draft can carry a private note and its map. Only public source
// context travels with the manuscript, never the whole local record.
function publicSource(source) {
  if (source?.kind === "guide") {
    const { kind, slug, variant, title, author, local } = source;
    return { kind, slug, variant, title, author, local };
  }

  if (source?.kind === "request") {
    const { kind, id, title, summary } = source;
    return { kind, id, title, summary };
  }
}

function manuscript(draft, images) {
  const {
    title,
    summary,
    body,
    tags,
    tagsEdited,
    placement,
    summarySuggested,
  } = draft;
  let choice;

  if (placement) {
    const { mode, first, second, variant, suggested } = placement;
    choice = { mode, first, second, variant, suggested };
  }

  return {
    title,
    summary,
    body,
    details: {
      images: referencedImages(body, images),
      tags: tags?.map(({ slug, name }) => ({ slug, name })),
      tagsEdited,
      placement: choice,
      summarySuggested,
      source: publicSource(draft.source),
    },
  };
}

export function offerAccountCopy({ root, signal }, draft, images, save) {
  const button = root.querySelector("[data-account-save]");
  const label = button.querySelector("span");
  const notice = root.querySelector("[data-account-copy]");
  const confirm = notice.querySelector("[data-confirm-copy]");
  const cancel = notice.querySelector("[data-cancel-copy]");
  const link = notice.querySelector("a");
  let target;
  let upload;

  function reset() {
    upload?.abort();
    upload = target = null;
    button.disabled = false;
    label.textContent = "Save to my account";
    confirm.hidden = cancel.hidden = link.hidden = true;
    link.removeAttribute("href");
    setNotice(notice, "");
  }

  watchAccount((user) => {
    if (!target || user?.id === target.id) return;

    const sending = !!upload;
    reset();

    if (sending)
      setNotice(
        notice,
        "Account changed. Check Drafts before saving another copy.",
        "warning",
      );
  }, signal);
  window.addEventListener("pagehide", reset, { signal });
  cancel.onclick = () => {
    reset();
    button.focus();
  };

  button.onclick = async () => {
    reset();
    button.disabled = true;
    label.textContent = "Checking account…";
    let user;

    try {
      user = await getAccount();
    } catch (error) {
      if (!signal.aborted) {
        reset();
        setNotice(notice, error.message, "error");
      }

      return;
    }

    if (signal.aborted) return;

    user ??= await openSignIn();

    if (signal.aborted) return;

    reset();

    if (!user) return;

    target = user;
    const privateNote =
      draft.source?.kind === "note" ? " Your private note stays here." : "";
    setNotice(
      notice,
      `Save a separate draft to @${user.username}? The device copy stays on this device.${privateNote}`,
      "info",
    );
    confirm.hidden = cancel.hidden = false;
    confirm.focus();
  };

  confirm.onclick = async () => {
    save();
    upload = new AbortController();
    const pending = AbortSignal.any([signal, upload.signal]);
    confirm.hidden = cancel.hidden = true;
    button.disabled = true;
    label.textContent = "Saving a copy…";
    setNotice(notice, `Saving to @${target.username}…`);
    let result;

    try {
      result = await accountRequest("/drafts", {
        method: "POST",
        body: manuscript(draft, images),
        signal: pending,
        userId: target.id,
      });
    } catch (error) {
      if (!pending.aborted) {
        reset();
        setNotice(notice, error.message, "error");
      }

      return;
    }

    if (pending.aborted) return;

    upload = null;
    button.disabled = false;
    label.textContent = "Save another copy";
    link.href = accountLink(
      root.querySelector(".bpw-check") ? "check" : "write",
      result.id,
    );
    link.hidden = false;
    setNotice(
      notice,
      `Copy saved to @${target.username}. You’re still editing the device draft.`,
      "success",
    );
  };
}

export function mountAccountWriter({ page, params, root, signal }, start) {
  const id = params.get("account");
  const template = document
    .getElementById(`${page}-template`)
    .content.querySelector(".bpw-gate");
  let owner;
  let session;

  function gate(text, tone = "info", action) {
    const panel = template.content.cloneNode(true);
    setNotice(panel.querySelector(".notice"), text, tone);
    const button = panel.querySelector("button");

    if (action) {
      button.hidden = false;
      button.textContent = action;
      button.onclick =
        action === "Sign in" ? openSignIn : () => location.reload();
    }

    root.replaceChildren(panel);
  }

  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
    gate("This account draft link is not valid.", "error");
    return;
  }

  if (new URLSearchParams(location.search).get("account") !== id) return;

  const url = accountLink(page, id);

  if (location.pathname + location.search + location.hash !== url)
    history.replaceState(history.state, "", url);

  // Leave no editor, preview, form state or live request in a cached page.
  const lifetime = new AbortController();
  const active = AbortSignal.any([signal, lifetime.signal]);
  window.addEventListener(
    "pagehide",
    () => {
      lifetime.abort();
      root.replaceChildren();
    },
    { signal },
  );
  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) location.reload();
    },
    { signal },
  );

  gate("Opening account draft…");
  watchAccount(async (user, error) => {
    if (user && owner === user.id) return;

    session?.abort();
    owner = user?.id;

    if (error) return gate(error.message, "error", "Try again");
    if (!user)
      return gate("Sign in to open this account draft.", "info", "Sign in");

    gate("Opening account draft…");
    session = new AbortController();
    const current = AbortSignal.any([active, session.signal]);
    let record;

    try {
      record = await accountRequest(`/drafts/${id}`, {
        userId: user.id,
        signal: current,
      });
    } catch (failure) {
      if (!current.aborted)
        gate(
          failure.message,
          "error",
          failure.status === 404 ? null : "Try again",
        );

      return;
    }

    if (current.aborted) return;

    const { images, tags, tagsEdited, placement, summarySuggested, source } =
      record.details;
    start({
      user,
      signal: current,
      updatedAt: record.updated_at,
      draft: {
        id,
        title: record.title ?? "",
        summary: record.summary ?? "",
        body: record.body ?? "",
        images,
        tags,
        tagsEdited,
        placement,
        summarySuggested,
        source: publicSource(source),
      },
    });
  }, active);
}

export function accountAutosave(
  root,
  { user, signal, draft, updatedAt },
  images,
) {
  const status = root.querySelector(".bpw-status");
  const button = root.querySelector("[data-account-save]");
  const label = button.querySelector("span");
  const notice = root.querySelector("[data-draft-message]");
  const saved = `Saved to @${user.username}`;
  let version = 0;
  let stored = 0;
  let timer;
  let pending;
  let failed = false;
  let stale = false;

  const dirty = () => version !== stored;
  status.textContent = saved;
  label.textContent = "Save changes";
  button.disabled = true;
  button.onclick = retry;
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  document.addEventListener(
    "bluelearn:before-sign-out",
    (event) => {
      if (dirty() && !window.confirm("Sign out and lose your unsaved changes?"))
        event.preventDefault();
    },
    { signal },
  );

  function retry() {
    failed = false;

    return flush();
  }

  function change() {
    version++;

    if (failed || stale || pending) return;

    status.textContent = `Unsaved changes · @${user.username}`;
    button.disabled = false;
    clearTimeout(timer);
    timer = setTimeout(flush, 700);
  }

  // Serialize snapshots: edits made during a PATCH use its returned timestamp,
  // not the timestamp of the version we just replaced.
  async function write() {
    button.disabled = true;
    status.textContent = `Saving to @${user.username}…`;

    try {
      while (dirty()) {
        const snapshot = version;
        const result = await accountRequest(`/drafts/${draft.id}`, {
          method: "PATCH",
          userId: user.id,
          signal,
          body: {
            ...manuscript(draft, images),
            expected_updated_at: updatedAt,
          },
        });

        if (signal.aborted) return false;

        stored = snapshot;
        updatedAt = result.updated_at;
      }

      label.textContent = "Save changes";
      status.textContent = saved;
      setNotice(notice, "");

      return true;
    } catch (error) {
      if (signal.aborted) return false;

      failed = true;
      stale = error.status === 409;
      status.textContent = `Not saved · @${user.username}`;
      button.hidden = stale;
      button.disabled = false;
      label.textContent = "Retry save";
      setNotice(
        notice,
        stale
          ? "This draft changed elsewhere. Export your edits before opening the latest version from Drafts."
          : `${error.message} Your changes are still here. Export before leaving.`,
        "error",
      );

      return false;
    } finally {
      pending = null;
    }
  }

  function flush() {
    if (signal.aborted || failed || stale) return false;
    if (!dirty()) return true;

    clearTimeout(timer);

    return (pending ??= write());
  }

  return {
    dirty,
    change,
    flush,
    retry,
    revision: () => (dirty() ? null : updatedAt),
  };
}
