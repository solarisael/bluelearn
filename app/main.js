import { href } from "./shared.js";
import { setNotice } from "./src/primitives/notice.js";
import { pages } from "./src/pages.js";
import { get, load } from "./src/data/api.js";
import { browserStorage } from "./src/data/storage.js";
import { mountFinder } from "./src/features/finder.js";
import { mountMasthead } from "./src/features/masthead.js";
import { initTypography } from "./src/features/typography.js";

const $ = (selector) => document.querySelector(selector);
const directions = {
  UP: "Bottom to top",
  DOWN: "Top to bottom",
  RIGHT: "Left to right",
  LEFT: "Right to left",
};
const searchable = ["guides", "objectives", "subjects"];
const collections = {
  home: [...searchable, "requests"],
  explore: searchable,
  community: [],
  subjects: searchable,
  teams: searchable,
  teachers: ["guides"],
  teacher: ["guides", "objectives"],
  // A path snapshot holds the titles, slugs and order of its steps, so a
  // guide on a path needs no guide list.
  guide: ["subjects"],
  map: ["guides"],
  maps: ["guides", "objectives"],
  library: ["objectives"],
  history: ["objectives"],
  requests: ["requests"],
  settings: [],
  notifications: [],
  drafts: [],
  check: ["guides", "subjects"],
};

function needs(page, id, params) {
  // The world draws from its stored file.
  if (page === "map" && id === "world") return [];

  if (page === "write")
    return params.has("request") ? ["guides", "requests"] : ["guides"];

  return collections[page];
}

async function withOpenRequests(names, signal) {
  // The request board is supplementary unless a writer starts from a request.
  const [catalogue, requests] = await Promise.all([
    load(names, signal),
    load(["requests"], signal).catch((error) => {
      signal.throwIfAborted();
      console.warn("Request suggestions unavailable", error);

      return { requests: [] };
    }),
  ]);

  return { ...catalogue, ...requests };
}

let active;

const { readLocal, writeLocal, attachShelf } = browserStorage((message) =>
  setNotice($("[data-storage]"), message),
);
initTypography({ readLocal, writeLocal });

const screens = new Map();
let mountedRoot;

// A new script can start before window.load. On a return visit Astro
// reuses the script, so page-load starts the replacement root instead.
export function register(page, render) {
  screens.set(page, render);

  if ($("#content").dataset.page === page) mountPage();
}

function ownsAddress(root) {
  return href(root.dataset.page) === location.pathname.replace(/\/?$/, "/");
}

function mountPage() {
  const root = $("#content");

  if (root === mountedRoot || !ownsAddress(root)) return;

  mountedRoot = root;
  route(root);
}

function oldBookmark() {
  if (location.pathname !== "/" || !location.hash) return false;

  const [target, query] = location.hash.slice(1).split("?");
  const [page, slug] = target.split("/");

  if (!Object.hasOwn(pages, page)) return false;

  if (page === "home") {
    history.replaceState(history.state, "", "/");
    return false;
  }

  const params = Object.fromEntries(new URLSearchParams(query));
  const id = slug ? decodeURIComponent(slug) : "";

  // A pasted fragment can create a history entry without Astro's index.
  location.replace(href(page, id, params));
  return true;
}

async function catalogueFor(page, id, params, signal) {
  const world = page === "map" && id === "world";

  if (params.get("local") === "1" && (page === "guide" || page === "explore"))
    return { subjects: [] };

  if (
    !import.meta.env.BLUEPRINT_LIVE &&
    (page === "write" || page === "requests")
  ) {
    const { sampleRequests } = await import("./src/data/sample-requests.js");
    const response = await fetch("/world/seeded.json", { signal });

    if (!response.ok) throw new Error("Could not open the sample catalogue.");

    const snapshot = await response.json();
    const guides = snapshot.guides.map((guide) => ({
      ...guide,
      duration_minutes: guide.minutes,
      tags: [{ slug: guide.category, name: guide.category }],
    }));

    return { guides, requests: sampleRequests(guides) };
  }

  const names = needs(page, id, params);

  if (
    (world && import.meta.env.BLUEPRINT_LIVE) ||
    (page === "write" && !params.has("request"))
  )
    return withOpenRequests(names, signal);

  try {
    return await load(names, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (page === "requests") return { requests: [], requestsUnavailable: true };
    throw error;
  }
}

async function route(root) {
  active?.abort();
  active = new AbortController();
  const { signal } = active;
  const { page } = root.dataset;
  const render = screens.get(page);
  root.setAttribute("aria-busy", "true");
  root.replaceChildren();
  const loading = $("#loading");
  const delay = setTimeout(() => {
    loading.hidden = false;
  }, 250);

  try {
    if (oldBookmark()) return;

    const params = new URLSearchParams(location.search);
    const id = params.get("id") || (page === "map" ? "world" : "");
    params.delete("id");

    if (!render) throw new Error("This page could not start.");

    masthead.renderNavigation({ page, params, id });
    const catalogue = await catalogueFor(page, id, params, signal);

    if (signal.aborted) return;

    const ctx = {
      root,
      page,
      id,
      params,
      signal,
      ...catalogue,
      directions,
      get pathDirection() {
        const value = readLocal("pathDirection");

        return Object.hasOwn(directions, value) ? value : "UP";
      },
      setPathDirection(value) {
        return writeLocal("pathDirection", value);
      },
      setTheme: masthead.setTheme,
      get: (path) => get(path, signal),
      catalogueFilters(type, subject) {
        const maps = type === "maps";

        if (
          maps === (params.get("type") === "maps") &&
          subject === (params.get("subject") || "")
        )
          return;

        params.set("type", type);
        params.set("subject", subject);
        masthead.renderNavigation(ctx);
      },
    };

    if (!(await attachShelf(ctx, () => route(root)))) return;

    masthead.renderNavigation(ctx);
    await render(ctx);

    if (!signal.aborted && document.activeElement === document.body)
      root.focus({ preventScroll: true });
  } catch (error) {
    if (signal.aborted) return;
    active.abort();
    console.error(error);
    root.replaceChildren($("#page-failure").content.cloneNode(true));
    setNotice(root.querySelector(".notice"), error.message);
    root.querySelector("button").onclick = render
      ? () => route(root)
      : () => location.reload();
  } finally {
    clearTimeout(delay);
    loading.hidden = true;
    root.removeAttribute("aria-busy");
  }
}

const quick = $("#quick");
const masthead = mountMasthead({ quick, labels: pages, writeLocal });
const finder = mountFinder({
  dialog: $("#finder"),
  quick,
  loadCatalogue: async (signal) => ({
    ...(await withOpenRequests(searchable, signal)),
    signal,
    get: (path) => get(path, signal),
  }),
});
// Back changes the address before Astro swaps the page. Stop the departing
// search from replacing the destination's history entry during that gap.
window.addEventListener("popstate", () => {
  if (mountedRoot && !ownsAddress(mountedRoot)) active?.abort();
});
document.addEventListener("astro:before-swap", (event) => {
  active?.abort();
  finder.close();
  event.newDocument.documentElement.dataset.theme =
    document.documentElement.dataset.theme;
});
document.addEventListener("astro:page-load", mountPage);
window.addEventListener("hashchange", oldBookmark);
