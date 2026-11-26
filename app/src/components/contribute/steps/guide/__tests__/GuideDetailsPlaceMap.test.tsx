// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactNode } from "react";
import type * as XyflowReact from "@xyflow/react";
import type { GuideReference } from "@bluelearn/schemas";

import type { GuideContribution } from "@/types/contributions";

import { GuideDetails } from "@/components/contribute/steps/guide/GuideDetails";

vi.hoisted(() => {
  // The real API client builds its URLs from this when the module loads.
  vi.stubEnv("VITE_API_BASE", "http://api.test");
});

// The read-first map draws with xyflow. Render each card through its
// registered type so jsdom never measures, as GuidePlaceMap.test.tsx does.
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
      nodes: Array<{ id: string; type: string; data: unknown }>;
      edges: Array<{ source: string; target: string }>;
      nodeTypes: Record<string, ComponentType<{ id: string; data: unknown }>>;
    }) => (
      <div
        data-testid="react-flow"
        data-edges={edges.map((e) => `${e.source}>${e.target}`).join(" ")}
      >
        {nodes.map((node) => {
          const NodeComponent = nodeTypes[node.type];
          return (
            <div key={node.id} data-testid="card" data-id={node.id}>
              <NodeComponent id={node.id} data={node.data} />
            </div>
          );
        })}
      </div>
    ),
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

const guide: GuideContribution = {
  type: "theoretical",
  title: "Binary search",
  summary: "Find a value in sorted data.",
  body: "",
  subjects: [],
  newSubjects: [],
  prereqs: [],
  requests: [],
  disclaimers: [],
};

const algebra: GuideReference = { slug: "algebra", title: "Algebra" };
const guides = [
  { slug: "limits", title: "Limits", summary: null },
  { slug: "vectors", title: "Vectors", summary: null },
];

// Each guide's own page by slug; a missing slug is a 404.
let pages: Record<string, { status: number; needs?: Array<GuideReference> }>;
// Every path the step asked the API for.
let asked: Array<string>;
let wide: boolean;

beforeEach(() => {
  pages = {};
  asked = [];
  wide = true;
  // jsdom has no matchMedia; the map asks it whether the screen is wide.
  window.matchMedia = () =>
    ({
      matches: wide,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  // The picker's popover measures itself and scrolls its options.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("fetch", (url: string) => {
    const path = new URL(url).pathname;
    asked.push(path);
    const slug = path.replace("/guides/", "");
    const page = pages[slug] ?? { status: 404 };
    return Promise.resolve(
      page.status === 200
        ? Response.json({ slug, prerequisites: page.needs ?? [] })
        : Response.json({ error: "Not found" }, { status: page.status })
    );
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(window, "matchMedia");
});

const Harness = ({ prereqs = [] }: { prereqs?: Array<string> }) => {
  const [data, setData] = useState({ ...guide, prereqs });
  return (
    <>
      <GuideDetails
        type="guide"
        guideContData={data}
        onGuideChange={(update) =>
          setData((current) => ({ ...current, ...update }))
        }
        subjects={[]}
        guides={guides}
        onSaveDraft={() => {}}
      />
      <Toaster />
    </>
  );
};

const picker = () =>
  screen.getByText("Existing Guides").closest("div")!.parentElement!;
const cardNamed = (title: string) =>
  screen
    .getAllByTestId("card")
    .find((card) => card.querySelector("h3")?.textContent === title);
const cardTitle = (id: string) =>
  screen
    .getAllByTestId("card")
    .find((card) => card.dataset.id === id)
    ?.querySelector("h3")?.textContent;
const arrows = () =>
  screen
    .getByTestId("react-flow")
    .dataset.edges!.split(" ")
    .filter(Boolean)
    .map((edge) => edge.split(">").map(cardTitle).join(" -> "));
const pickerChips = () =>
  within(picker())
    .queryAllByRole("button", { name: /^Remove / })
    .map((chip) => chip.getAttribute("aria-label"));

describe("The read-first map on the Check step", () => {
  it("draws each guide picked to read first into her guide, and a removal on either side clears both", () => {
    render(<Harness />);

    expect(arrows()).toEqual([]);
    expect(screen.getByText("Nothing to read first yet.")).toBeTruthy();

    fireEvent.click(within(picker()).getByRole("button", { name: /select/i }));
    fireEvent.click(screen.getByRole("option", { name: "Limits" }));
    fireEvent.click(screen.getByRole("option", { name: "Vectors" }));

    expect(arrows()).toEqual([
      "Limits -> Binary search",
      "Vectors -> Binary search",
    ]);
    expect(screen.queryByText("Nothing to read first yet.")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Limits from read first" })
    );

    expect(pickerChips()).toEqual(["Remove Vectors"]);
    expect(arrows()).toEqual(["Vectors -> Binary search"]);

    fireEvent.click(
      within(picker()).getByRole("button", { name: "Remove Vectors" })
    );

    expect(
      screen.queryByRole("button", { name: "Remove Vectors from read first" })
    ).toBeNull();
    expect(arrows()).toEqual([]);
    expect(screen.getByText("Nothing to read first yet.")).toBeTruthy();
  });

  it("draws a missing guide she names as a dashed request into her guide, and takes it off when she removes it", () => {
    render(<Harness />);

    fireEvent.change(
      screen.getByPlaceholderText("Enter the title of the missing guide."),
      { target: { value: "Epsilon proofs" } }
    );
    fireEvent.change(
      screen.getByPlaceholderText("Enter a summary of the missing guide."),
      { target: { value: "Limits made exact." } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Add Guide" }));

    expect(arrows()).toEqual(["Epsilon proofs -> Binary search"]);
    expect(cardNamed("Epsilon proofs")!.textContent).toContain("Guide request");
    expect(
      cardNamed("Epsilon proofs")!.querySelector(".border-dashed")
    ).not.toBeNull();
    expect(screen.queryByText("Nothing to read first yet.")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Epsilon proofs" })
    );

    expect(arrows()).toEqual([]);
    expect(cardNamed("Epsilon proofs")).toBeUndefined();
    expect(screen.getByText("Nothing to read first yet.")).toBeTruthy();
  });

  it("keeps the step as it was when one chosen guide's page fails to load", async () => {
    pages = {
      limits: { status: 500 },
      vectors: { status: 200, needs: [algebra] },
    };

    render(<Harness prereqs={["limits", "vectors"]} />);

    await waitFor(() => expect(arrows()).toContain("Algebra -> Vectors"));
    expect(arrows()).toEqual([
      "Algebra -> Vectors",
      "Limits -> Binary search",
      "Vectors -> Binary search",
    ]);
    expect(pickerChips()).toEqual(["Remove Limits", "Remove Vectors"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector("[data-sonner-toast]")).toBeNull();
  });

  it.each([
    { width: "wide", isWide: true, maps: 1, requests: ["/guides/limits"] },
    { width: "narrow", isWide: false, maps: 0, requests: [] },
  ])(
    "on a $width screen keeps the picked guide, and draws the map and asks for its page only where the map can be read",
    async ({ isWide, maps, requests }) => {
      wide = isWide;
      pages = { limits: { status: 200, needs: [algebra] } };

      render(<Harness />);
      fireEvent.click(
        within(picker()).getByRole("button", { name: /select/i })
      );
      fireEvent.click(screen.getByRole("option", { name: "Limits" }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(pickerChips()).toEqual(["Remove Limits"]);
      expect(
        screen.queryAllByRole("group", { name: "Read first map" })
      ).toHaveLength(maps);
      expect(asked).toEqual(requests);
    }
  );
});
