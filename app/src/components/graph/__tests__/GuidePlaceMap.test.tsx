// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactNode } from "react";
import type * as XyflowReact from "@xyflow/react";
import type { GuideReference } from "@bluelearn/schemas";
import { GuidePlaceMap } from "@/components/graph/GuidePlaceMap";

// Every node list the graph was handed; a new one means a new layout.
const { layouts } = vi.hoisted(() => {
  // The real API client builds its URLs from this when the module loads.
  vi.stubEnv("VITE_API_BASE", "http://api.test");
  return { layouts: new Set<unknown>() };
});

// Render each node through its registered type so jsdom never measures, the
// same reason components/graph/__tests__/GuideGraph.test.tsx mocks xyflow.
vi.mock("@xyflow/react", async () => {
  const actual = await vi.importActual<typeof XyflowReact>("@xyflow/react");
  return {
    ...actual,
    ReactFlowProvider: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    ReactFlow: ({
      nodes,
      edges,
      nodeTypes,
    }: {
      nodes: Array<{
        id: string;
        type: string;
        data: unknown;
        position: { x: number; y: number };
      }>;
      edges: Array<{
        source: string;
        target: string;
        type?: string;
        ariaLabel?: string;
      }>;
      nodeTypes: Record<string, ComponentType<{ id: string; data: unknown }>>;
    }) => {
      layouts.add(nodes);
      return (
        <div
          data-testid="react-flow"
          data-edges={edges.map((e) => `${e.source}>${e.target}`).join(" ")}
          data-edge-types={edges.map((e) => e.type).join(" ")}
          data-edge-labels={edges.map((e) => e.ariaLabel ?? "").join("|")}
        >
          {nodes.map((node) => {
            const NodeComponent = nodeTypes[node.type];
            return (
              <div
                key={node.id}
                data-testid="card"
                data-id={node.id}
                data-position={`${node.position.x},${node.position.y}`}
              >
                <NodeComponent id={node.id} data={node.data} />
              </div>
            );
          })}
        </div>
      );
    },
    Controls: () => null,
    Handle: () => null,
    useReactFlow: () => ({ fitView: () => Promise.resolve(true) }),
  };
});

vi.mock("@/lib/themeProvider", () => ({
  useTheme: () => ({ theme: "light" }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
  },
}));

// jsdom has no matchMedia; the map asks it whether the screen is wide. The
// returned function resizes the window across that width.
function showScreen(wide: boolean) {
  const listeners = new Set<() => void>();
  window.matchMedia = () =>
    ({
      matches: wide,
      addEventListener: (_: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        listeners.delete(listener),
    }) as unknown as MediaQueryList;
  return (nowWide: boolean) => {
    wide = nowWide;
    listeners.forEach((listener) => listener());
  };
}

const limits: GuideReference = { slug: "limits", title: "Limits" };
const vectors: GuideReference = { slug: "vectors", title: "Vectors" };
const sets: GuideReference = { slug: "sets", title: "Sets" };
const algebra: GuideReference = { slug: "algebra", title: "Algebra" };

// Each guide's own page as the API serves it, by slug. A missing slug is a 404.
let pages: Record<string, { status: number; needs?: Array<GuideReference> }>;
let asked: Array<{ slug: string; signal: AbortSignal | null | undefined }>;
// A held page answers only when released, and fails like fetch when cancelled.
let hold: Set<string>;
let release: Map<string, () => void>;

beforeEach(() => {
  showScreen(true);
  pages = {};
  asked = [];
  hold = new Set();
  release = new Map();
  layouts.clear();
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    const slug = new URL(url).pathname.replace("/guides/", "");
    asked.push({ slug, signal: init.signal });

    const answer = () => {
      const page = pages[slug] ?? { status: 404 };
      return page.status === 200
        ? Response.json({ slug, prerequisites: page.needs ?? [] })
        : Response.json({ error: "Not found" }, { status: page.status });
    };
    if (!hold.has(slug)) return Promise.resolve(answer());

    return new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener("abort", () =>
        reject(new DOMException("The load was cancelled.", "AbortError"))
      );
      release.set(slug, () => resolve(answer()));
    });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const cards = () => screen.queryAllByTestId("card");
const cardNamed = (title: string) =>
  cards().find((card) => card.querySelector("h3")?.textContent === title);
const titles = () =>
  cards().map((card) => card.querySelector("h3")?.textContent);
const titleOf = (id: string) =>
  cards()
    .find((card) => card.dataset.id === id)
    ?.querySelector("h3")?.textContent;
const arrows = () =>
  screen
    .getByTestId("react-flow")
    .dataset.edges!.split(" ")
    .filter(Boolean)
    .map((edge) => {
      const [from, to] = edge.split(">");
      return `${titleOf(from)} -> ${titleOf(to)}`;
    });
const arrowLabels = () =>
  screen.getByTestId("react-flow").dataset.edgeLabels!.split("|");
const isDimmed = (title: string) =>
  cardNamed(title)!.querySelector(".opacity-30") !== null;
const removeControls = () =>
  screen.queryAllByRole("button", { name: /from read first$/ });
const removeControl = (title: string) =>
  screen.getByRole("button", { name: `Remove ${title} from read first` });
const anyToast = () => document.querySelector("[data-sonner-toast]");
// Lets a cancelled load finish failing before the test goes on.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("GuidePlaceMap", () => {
  it("lights her guide at the end, with an arrow in from each guide she chose and each one she asked for", () => {
    render(
      <GuidePlaceMap
        title="Derivatives"
        readFirst={[limits, vectors]}
        missing={[{ title: "Epsilon proofs" }]}
      />
    );

    expect(screen.getByRole("group", { name: "Read first map" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Read first" })).toBeNull();
    expect(titles()).toEqual([
      "Limits",
      "Vectors",
      "Epsilon proofs",
      "Derivatives",
    ]);
    expect(arrows()).toEqual([
      "Limits -> Derivatives",
      "Vectors -> Derivatives",
      "Epsilon proofs -> Derivatives",
    ]);
    expect(
      screen.getByTestId("react-flow").dataset.edgeTypes!.split(" ")
    ).toEqual(["step", "step", "step"]);

    expect(cardNamed("Derivatives")!.textContent).toContain("Target guide");
    expect(cardNamed("Limits")!.textContent).not.toContain("Target");
    expect(cardNamed("Epsilon proofs")!.textContent).toContain("Guide request");
    expect(
      cardNamed("Epsilon proofs")!.querySelector(".border-dashed")
    ).not.toBeNull();
    expect(cardNamed("Limits")!.querySelector(".border-dashed")).toBeNull();
    expect(screen.queryByText("Nothing to read first yet.")).toBeNull();
  });

  it("names each arrow by the titles at its ends, never by the map's own keys", () => {
    render(
      <GuidePlaceMap
        title=""
        readFirst={[limits]}
        missing={[{ title: "Epsilon proofs" }]}
      />
    );

    expect(arrowLabels()).toEqual([
      "Read Limits before Your guide",
      "Read Epsilon proofs before Your guide",
    ]);
    expect(arrowLabels().join(" ")).not.toMatch(/your_guide|missing_\d/);
  });

  it("shows her guide alone with a line when nothing comes first, and calls an untitled guide Your guide", () => {
    const { rerender } = render(
      <GuidePlaceMap title="" readFirst={[]} missing={[]} />
    );

    expect(titles()).toEqual(["Your guide"]);
    expect(arrows()).toEqual([]);
    expect(screen.getByText("Nothing to read first yet.")).toBeTruthy();

    rerender(
      <GuidePlaceMap
        title=""
        readFirst={[]}
        missing={[{ title: "Epsilon proofs" }]}
      />
    );

    expect(arrows()).toEqual(["Epsilon proofs -> Your guide"]);
    expect(screen.queryByText("Nothing to read first yet.")).toBeNull();
  });

  it("adds what each chosen guide needs one level deeper and dimmed, after it has drawn", async () => {
    pages = {
      limits: { status: 200, needs: [sets, algebra] },
      vectors: { status: 200, needs: [algebra] },
    };

    render(
      <GuidePlaceMap
        title="Derivatives"
        readFirst={[limits, vectors]}
        missing={[]}
      />
    );

    expect(titles()).toEqual(["Limits", "Vectors", "Derivatives"]);

    await waitFor(() => expect(cardNamed("Sets")).toBeDefined());
    await waitFor(() => expect(arrows()).toContain("Algebra -> Vectors"));
    expect(titles()).toEqual([
      "Sets",
      "Algebra",
      "Limits",
      "Vectors",
      "Derivatives",
    ]);
    expect(arrows()).toEqual([
      "Sets -> Limits",
      "Algebra -> Limits",
      "Algebra -> Vectors",
      "Limits -> Derivatives",
      "Vectors -> Derivatives",
    ]);
    expect(isDimmed("Sets")).toBe(true);
    expect(isDimmed("Algebra")).toBe(true);
    expect(isDimmed("Limits")).toBe(false);
    expect(isDimmed("Derivatives")).toBe(false);
    expect(asked.map((request) => request.slug)).toEqual(["limits", "vectors"]);
  });

  it("brings each chosen guide's level in when its own load lands, without waiting on a slow one", async () => {
    hold.add("limits");
    pages = {
      limits: { status: 200, needs: [sets] },
      vectors: { status: 200, needs: [algebra] },
    };

    render(
      <GuidePlaceMap
        title="Derivatives"
        readFirst={[limits, vectors]}
        missing={[]}
      />
    );

    await waitFor(() => expect(cardNamed("Algebra")).toBeDefined());
    expect(cardNamed("Sets")).toBeUndefined();

    release.get("limits")!();

    await waitFor(() => expect(cardNamed("Sets")).toBeDefined());
    expect(arrows()).toContain("Sets -> Limits");
  });

  it("leaves a guide whose page fails without its level, raises nothing else, and does not ask for it again", async () => {
    pages = {
      limits: { status: 500 },
      vectors: { status: 200, needs: [algebra] },
    };

    const { rerender } = render(
      <>
        <GuidePlaceMap
          title="Derivatives"
          readFirst={[limits, vectors]}
          missing={[]}
        />
        <Toaster />
      </>
    );

    await waitFor(() => expect(cardNamed("Algebra")).toBeDefined());
    expect(arrows()).toEqual([
      "Algebra -> Vectors",
      "Limits -> Derivatives",
      "Vectors -> Derivatives",
    ]);

    pages.sets = { status: 200 };
    rerender(
      <>
        <GuidePlaceMap
          title="Derivatives"
          readFirst={[limits, vectors, sets]}
          missing={[]}
        />
        <Toaster />
      </>
    );

    await waitFor(() =>
      expect(asked.map((request) => request.slug)).toContain("sets")
    );
    expect(asked.filter((request) => request.slug === "limits")).toHaveLength(
      1
    );
    expect(titles()).toEqual([
      "Algebra",
      "Limits",
      "Vectors",
      "Sets",
      "Derivatives",
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(anyToast()).toBeNull();
  });

  it("cancels a load that is still on its way when the map goes away", async () => {
    hold.add("limits");

    const { unmount } = render(
      <GuidePlaceMap title="Derivatives" readFirst={[limits]} missing={[]} />
    );

    await waitFor(() => expect(asked).toHaveLength(1));
    const [request] = asked;
    expect(request.slug).toBe("limits");
    expect(request.signal?.aborted).toBe(false);

    unmount();

    expect(request.signal?.aborted).toBe(true);
  });

  it("cancels the load of a guide taken off the list, and asks again when it comes back", async () => {
    hold.add("limits");
    pages = { limits: { status: 200, needs: [sets] } };

    const { rerender } = render(
      <GuidePlaceMap title="Derivatives" readFirst={[limits]} missing={[]} />
    );
    await waitFor(() => expect(asked).toHaveLength(1));

    rerender(<GuidePlaceMap title="Derivatives" readFirst={[]} missing={[]} />);
    expect(asked[0].signal?.aborted).toBe(true);
    await settle();

    hold.delete("limits");
    rerender(
      <GuidePlaceMap title="Derivatives" readFirst={[limits]} missing={[]} />
    );

    await waitFor(() => expect(cardNamed("Sets")).toBeDefined());
    expect(asked.map((request) => request.slug)).toEqual(["limits", "limits"]);
  });

  it("lays out once for a caller that passes new lists of the same guides on each render", () => {
    const { rerender } = render(
      <GuidePlaceMap
        title="Derivatives"
        readFirst={[{ ...limits }]}
        missing={[{ title: "Epsilon proofs" }]}
      />
    );
    const drawn = layouts.size;

    for (let i = 0; i < 3; i++) {
      rerender(
        <GuidePlaceMap
          title="Derivatives"
          readFirst={[{ ...limits }]}
          missing={[{ title: "Epsilon proofs" }]}
        />
      );
    }
    expect(layouts.size).toBe(drawn);

    rerender(
      <GuidePlaceMap
        title="Derivatives"
        readFirst={[{ ...limits }, { ...vectors }]}
        missing={[{ title: "Epsilon proofs" }]}
      />
    );
    expect(layouts.size).toBeGreaterThan(drawn);
    expect(titles()).toEqual([
      "Limits",
      "Vectors",
      "Epsilon proofs",
      "Derivatives",
    ]);
  });

  it("puts a named remove control on each chosen card, and removing one takes its card away", async () => {
    pages = { limits: { status: 200, needs: [sets] } };

    const Harness = () => {
      const [chosen, setChosen] = useState([limits, vectors]);
      return (
        <GuidePlaceMap
          title="Derivatives"
          readFirst={chosen}
          missing={[{ title: "Epsilon proofs" }]}
          onRemove={(slug) =>
            setChosen((current) =>
              current.filter((guide) => guide.slug !== slug)
            )
          }
        />
      );
    };

    render(<Harness />);
    await waitFor(() => expect(cardNamed("Sets")).toBeDefined());

    expect(removeControls()).toHaveLength(2);
    const removeLimits = removeControl("Limits");
    expect(removeControl("Vectors")).toBeTruthy();
    for (const title of ["Sets", "Epsilon proofs", "Derivatives"]) {
      expect(cardNamed(title)!.querySelector("button")).toBeNull();
    }

    removeLimits.focus();
    expect(document.activeElement).toBe(removeLimits);
    fireEvent.click(removeLimits);

    expect(titles()).toEqual(["Vectors", "Epsilon proofs", "Derivatives"]);
    expect(arrows()).toEqual([
      "Vectors -> Derivatives",
      "Epsilon proofs -> Derivatives",
    ]);
  });

  it("moves focus after a removal to the next remove control, the one before when the last goes, and the map itself when none is left", () => {
    const Harness = () => {
      const [chosen, setChosen] = useState([limits, vectors, sets]);
      return (
        <GuidePlaceMap
          title="Derivatives"
          readFirst={chosen}
          missing={[{ title: "Epsilon proofs" }]}
          onRemove={(slug) =>
            setChosen((current) =>
              current.filter((guide) => guide.slug !== slug)
            )
          }
        />
      );
    };

    render(<Harness />);

    removeControl("Vectors").focus();
    fireEvent.click(removeControl("Vectors"));
    expect(document.activeElement).toBe(removeControl("Sets"));

    fireEvent.click(removeControl("Sets"));
    expect(document.activeElement).toBe(removeControl("Limits"));

    fireEvent.click(removeControl("Limits"));
    expect(removeControls()).toHaveLength(0);
    expect(document.activeElement).toBe(
      screen.getByRole("group", { name: "Read first map" })
    );
  });

  it("has no remove control when nothing can remove", () => {
    render(
      <GuidePlaceMap
        title="Derivatives"
        readFirst={[limits, vectors]}
        missing={[]}
      />
    );

    expect(titles()).toEqual(["Limits", "Vectors", "Derivatives"]);
    expect(removeControls()).toHaveLength(0);
  });

  it("reads from the start, left to right: deeper, then chosen, then her guide", async () => {
    pages = { limits: { status: 200, needs: [sets] } };

    render(
      <GuidePlaceMap title="Derivatives" readFirst={[limits]} missing={[]} />
    );
    await waitFor(() => expect(cardNamed("Sets")).toBeDefined());

    const along = (title: string) =>
      Number(cardNamed(title)!.dataset.position!.split(",")[0]);
    expect(along("Sets")).toBeLessThan(along("Limits"));
    expect(along("Limits")).toBeLessThan(along("Derivatives"));
  });

  it("is not drawn and asks for nothing on a narrow screen, and follows the window across the width", async () => {
    const resize = showScreen(false);
    pages = { limits: { status: 200, needs: [sets] } };

    render(
      <GuidePlaceMap
        title="Derivatives"
        readFirst={[limits]}
        missing={[{ title: "Epsilon proofs" }]}
      />
    );
    await settle();

    expect(screen.queryByRole("group", { name: "Read first map" })).toBeNull();
    expect(cards()).toEqual([]);
    expect(asked).toEqual([]);

    act(() => resize(true));

    await waitFor(() => expect(cardNamed("Sets")).toBeDefined());
    expect(screen.getByRole("group", { name: "Read first map" })).toBeTruthy();
    expect(titles()).toEqual([
      "Sets",
      "Limits",
      "Epsilon proofs",
      "Derivatives",
    ]);
    expect(asked.map((request) => request.slug)).toEqual(["limits"]);

    act(() => resize(false));

    expect(screen.queryByRole("group", { name: "Read first map" })).toBeNull();
    expect(cards()).toEqual([]);
  });
});
