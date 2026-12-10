// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactNode } from "react";
import type * as XyflowReact from "@xyflow/react";
import type * as GraphLayout from "@/lib/useGraphLayout";

import type { GuideListItem } from "@bluelearn/schemas";
import type { CheckedGuide } from "@/lib/guideCheck";
import type { ObjectivePlacement } from "@/components/contribute/steps/guide/usePlacement";

import { GuidePlacement } from "@/components/contribute/steps/guide/GuidePlacement";
import { PLACE_REACH } from "@/components/graph/GuideGraph";

vi.hoisted(() => vi.stubEnv("VITE_API_BASE", "http://api.test"));

type FlowNode = {
  id: string;
  type: string;
  data: unknown;
  draggable?: boolean;
};

// Hit band paths by arrow label, for a test that lays an arrow where it wants.
const arrowPaths = vi.hoisted(() => new Map<string, string>());

// Render each node through its registered type so jsdom never measures, the
// same reason components/graph/__tests__/GuideGraph.test.tsx mocks xyflow. A
// card answers a click as xyflow does, and a draggable card offers one drop
// button per place it could be let go.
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
      onNodeClick,
      onNodeDrag,
      onNodeDragStop,
    }: {
      nodes: Array<FlowNode>;
      edges: Array<{
        id: string;
        source: string;
        target: string;
        label?: string;
        ariaLabel?: string;
        className?: string;
        animated?: boolean;
        interactionWidth?: number;
      }>;
      nodeTypes: Record<string, ComponentType<{ id: string; data: unknown }>>;
      onNodeClick?: (event: unknown, node: FlowNode) => void;
      onNodeDrag?: (event: MouseEvent, node: FlowNode) => void;
      onNodeDragStop?: (event: MouseEvent, node: FlowNode) => void;
    }) => (
      <div
        data-testid="react-flow"
        data-edges={edges.map((e) => `${e.source}>${e.target}`).join(" ")}
        data-edge-labels={edges.map((e) => e.ariaLabel ?? "").join("|")}
        data-proposed={edges
          .filter((e) => e.className)
          .map((e) => `${e.source}>${e.target}`)
          .join(" ")}
        data-draggable={nodes
          .filter((n) => n.draggable)
          .map((n) => n.id)
          .join(" ")}
      >
        {edges.map((edge, index) => (
          <svg key={edge.id}>
            <g
              className={[
                "react-flow__edge",
                edge.animated && "animated",
                edge.className,
              ]
                .filter(Boolean)
                .join(" ")}
              data-id={edge.id}
              aria-label={edge.ariaLabel}
            >
              {/* xyflow draws no hit band for an arrow of width 0. Unless a
                  test lays one where it wants, each band lies far from the
                  others and from the point (0, 0) where events land. */}
              {edge.interactionWidth !== 0 && (
                <path
                  className="react-flow__edge-interaction"
                  d={
                    arrowPaths.get(edge.ariaLabel ?? "") ??
                    `M 0 ${1000 * (index + 1)} L 1 ${1000 * (index + 1)}`
                  }
                />
              )}
              {edge.label && <text>{edge.label}</text>}
            </g>
          </svg>
        ))}
        {nodes.map((node) => {
          const NodeComponent = nodeTypes[node.type];
          return (
            <div
              key={node.id}
              data-testid="card"
              className="react-flow__node"
              data-id={node.id}
              onClick={(event) => onNodeClick?.(event, node)}
            >
              <NodeComponent id={node.id} data={node.data} />
            </div>
          );
        })}
        {nodes
          .filter((node) => node.draggable)
          .map((node) => (
            <button
              key={node.id}
              type="button"
              onMouseMove={(event) => onNodeDrag?.(event.nativeEvent, node)}
              onMouseUp={(event) => onNodeDragStop?.(event.nativeEvent, node)}
            >
              Test draft drag
            </button>
          ))}
      </div>
    ),
    Controls: () => null,
    Handle: () => null,
    Panel: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    useReactFlow: () => ({
      fitView: () => Promise.resolve(true),
      screenToFlowPosition: ({ x, y }: XyflowReact.XYPosition) => ({ x, y }),
    }),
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

// The layout places the draft card beside `dock.besideId`; the map only has
// to name the right card.
const layout = vi.hoisted(() => ({
  dock: undefined as
    | { nodeId: string; besideId: string; beforeId?: string }
    | undefined,
  centers: new Map<string, unknown>(),
}));
vi.mock("@/lib/useGraphLayout", async () => {
  const actual = await vi.importActual<typeof GraphLayout>(
    "@/lib/useGraphLayout"
  );
  return {
    ...actual,
    useGraphLayout: (props: Parameters<typeof actual.useGraphLayout>[0]) => {
      layout.dock = props.dock;
      const result = actual.useGraphLayout(props);
      layout.centers = new Map(
        result.nodes.map((node) => [
          node.id,
          (node.data as GraphLayout.GraphNodeData).center,
        ])
      );
      return result;
    },
  };
});

const WAIT = { timeout: 2000 };

const guideNode = (id: string, slug: string, title: string) => ({
  id,
  guide_base_id: `base-${id}`,
  guide_id: null,
  slug,
  title,
  summary: null,
  request_id: null,
  is_target: false,
  is_included: true,
  is_featured: false,
  target_position: null,
  note: null,
});

function objectiveDetail(
  slug: string,
  title: string,
  { status = "published", revision = "rev-2" } = {}
) {
  return {
    objective: {
      id: `id-${slug}`,
      slug,
      status,
      title,
      summary: null,
      curator: null,
      created_at: "2026-11-01T00:00:00+00:00",
      tags: [],
      current_revision_id: revision,
      guides_total: 3,
      duration_minutes: 30,
    },
    snapshot: {
      // Listed out of order on purpose: the list follows prerequisites.
      nodes: [
        guideNode("n-trees", "trees", "Trees"),
        guideNode("n-search", "binary-search", "Binary Search"),
        guideNode("n-loops", "loops", "Loops"),
        {
          ...guideNode("n-heaps", "", "Heaps"),
          guide_base_id: null,
          slug: null,
        },
      ],
      orders: [] as Array<{
        target_node_id: string;
        node_id: string;
        position: number;
      }>,
      projected_edges: [],
      raw_edges: [],
      drawn_edges: [
        { from_node_id: "n-loops", to_node_id: "n-search" },
        { from_node_id: "n-search", to_node_id: "n-trees" },
        { from_node_id: "n-search", to_node_id: "n-heaps" },
      ],
    },
  };
}

// The curator ordered these guides for a target but drew no prerequisite
// between them, as the seeded objectives do.
function orderedOnly(slug: string, title: string) {
  const detail = objectiveDetail(slug, title);
  return {
    ...detail,
    snapshot: {
      ...detail.snapshot,
      nodes: detail.snapshot.nodes.slice(0, 3),
      orders: [
        { target_node_id: "n-trees", node_id: "n-loops", position: 0 },
        { target_node_id: "n-trees", node_id: "n-search", position: 1 },
        { target_node_id: "n-trees", node_id: "n-trees", position: 2 },
      ],
      drawn_edges: [],
    },
  };
}

const listed = (slug: string, title: string, summary = ""): GuideListItem => ({
  id: `00000000-0000-4000-8000-${slug.length.toString().padStart(12, "0")}`,
  slug,
  title,
  knowledge_type: "theoretical",
  summary,
  status: "published",
  created_at: "2026-11-01T00:00:00+00:00",
  author: null,
  duration_minutes: 10,
  tags: [],
  is_official: false,
});

// The published guides the flow already listed. Only Binary Search shares a
// topic word with the draft "Binary Search Trees".
const corpus = [
  listed("binary-search", "Binary Search", "Halving a sorted list"),
  listed("loops", "Loops", "Repeating a step"),
];

const hits = (documents: Array<Record<string, unknown>>) => ({
  found: documents.length,
  hits: documents.map((document) => ({ document })),
});

type Route = (url: URL) => Response | undefined;

let routes: Array<Route>;
let asked: Array<URL>;

// Answers only the collections asked for, as the search endpoint does.
const searchAnswers: Route = (url) => {
  if (url.pathname !== "/search") return undefined;

  const collections = (url.searchParams.get("collections") ?? "").split(",");
  return Response.json({
    results: {
      ...(collections.includes("guides") && {
        guides: hits([{ slug: "binary-search", title: "Binary Search" }]),
      }),
      ...(collections.includes("objectives") && {
        objectives: hits([{ slug: "graphs", title: "Trees searched by hand" }]),
      }),
    },
  });
};

const holders: Route = (url) =>
  url.pathname === "/guides/binary-search/objectives"
    ? Response.json({
        objectives: [
          {
            id: "id-algorithms",
            slug: "algorithms",
            title: "Algorithms from scratch",
            summary: null,
            author: null,
            updated_at: null,
          },
        ],
        total: 1,
      })
    : undefined;

const objectivePage =
  (slug: string, detail: ReturnType<typeof objectiveDetail>): Route =>
  (url) =>
    url.pathname === `/objectives/${slug}` ? Response.json(detail) : undefined;

const bothPages = [
  objectivePage(
    "algorithms",
    objectiveDetail("algorithms", "Algorithms from scratch")
  ),
  objectivePage("graphs", objectiveDetail("graphs", "Trees searched by hand")),
];

function guide(update: Partial<CheckedGuide> = {}): CheckedGuide {
  return {
    type: "theoretical",
    title: "Binary Search Trees",
    summary: "",
    body: "",
    subjects: [],
    newSubjects: [],
    prereqs: [],
    requests: [],
    disclaimers: [],
    objectivePlacement: null,
    ...update,
  };
}

const map = () =>
  within(screen.getByRole("group", { name: "Objective placement map" }));
const placementPicker = () =>
  screen.getByRole<HTMLSelectElement>("combobox", { name: "Placement" });
const place = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Place it here" });
const openPlacement = () =>
  screen.findByRole("combobox", { name: "Placement" }, WAIT);

function switchTo(value: string) {
  fireEvent.change(
    screen.getByRole("combobox", { name: "Objective to view" }),
    { target: { value } }
  );
}
const objectiveToView = () =>
  screen.getByRole<HTMLSelectElement>("combobox", {
    name: "Objective to view",
  });
const card = (id: string) =>
  map()
    .getAllByTestId("card")
    .find((element) => element.dataset.id === id);

function pointAtCard(id: string) {
  const element = card(id);
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true,
    value: () => [element],
  });
}

function searchFor(text: string) {
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search objectives and guides" }),
    { target: { value: text } }
  );
}

// This Binary Search is a guide of its own, so its card belongs to this
// objective alone.
function sharedGraphs() {
  const graphs = objectiveDetail("graphs", "Trees searched by hand", {
    revision: "rev-graphs",
  });
  graphs.snapshot.nodes[1] = guideNode(
    "n-shared",
    "binary-search",
    "Binary Search"
  );
  graphs.snapshot.nodes[3] = {
    ...graphs.snapshot.nodes[3],
    title: "Graphs request",
  };
  graphs.snapshot.drawn_edges = [
    { from_node_id: "n-shared", to_node_id: "n-trees" },
  ];
  return graphs;
}

beforeEach(() => {
  asked = [];
  routes = [];
  window.matchMedia = () =>
    ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }) as unknown as MediaQueryList;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("fetch", (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    asked.push(url);

    for (const route of routes) {
      const answer = route(url);
      if (answer) return Promise.resolve(answer);
    }

    return Promise.resolve(
      Response.json({ error: "Not found" }, { status: 404 })
    );
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "elementsFromPoint");
  arrowPaths.clear();
  vi.unstubAllGlobals();
});

// A search for her words that finds these guides and no objective by name.
const guideSearch =
  (guides: Array<{ slug: string; title: string }>): Route =>
  (url) =>
    url.pathname === "/search" &&
    (url.searchParams.get("collections") ?? "").includes("guides")
      ? Response.json({
          results: { guides: hits(guides), objectives: hits([]) },
        })
      : undefined;

const heldBy =
  (slug: string, objectives: Array<{ slug: string; title: string }>): Route =>
  (url) =>
    url.pathname === `/guides/${slug}/objectives`
      ? Response.json({
          objectives: objectives.map((objective) => ({
            id: `id-${objective.slug}`,
            ...objective,
            summary: null,
            author: null,
            updated_at: null,
          })),
          total: objectives.length,
        })
      : undefined;

const vectors = { slug: "vectors", title: "Introduction to Vectors" };
const binarySearch = { slug: "binary-search", title: "Binary Search" };

const foundGuides = () =>
  screen.findByRole("list", { name: "Guides found" }, WAIT);
const row = (list: HTMLElement, title: string) =>
  within(within(list).getByText(title).closest("li") as HTMLElement);

describe("GuidePlacement", () => {
  it("switches a single map and preserves the unconfirmed choice for each objective", async () => {
    const graphs = objectiveDetail("graphs", "Trees searched by hand", {
      revision: "rev-graphs",
    });
    graphs.snapshot.nodes[1] = { ...graphs.snapshot.nodes[1], id: "n-shared" };
    graphs.snapshot.nodes[3] = {
      ...graphs.snapshot.nodes[3],
      title: "Graphs request",
    };
    graphs.snapshot.drawn_edges = [
      { from_node_id: "n-shared", to_node_id: "n-trees" },
    ];
    routes = [
      searchAnswers,
      holders,
      bothPages[0],
      objectivePage("graphs", graphs),
    ];
    const onChange = vi.fn();
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={onChange}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    await map().findByLabelText("Binary Search before Trees", undefined, WAIT);
    const canvas = map().getByTestId("react-flow");
    switchTo("algorithms");
    expect(map().getAllByText("Binary Search")).toHaveLength(1);
    fireEvent.click(map().getByText("Loops"));
    expect(placementPicker().value).toBe("n-loops");
    switchTo("graphs");
    expect(map().getByTestId("react-flow")).toBe(canvas);
    expect(place().disabled).toBe(true);
    fireEvent.click(map().getByText("Binary Search"));
    expect(placementPicker().value).toBe("n-shared");
    switchTo("algorithms");
    expect(placementPicker().value).toBe("n-loops");
    switchTo("graphs");
    expect(placementPicker().value).toBe("n-shared");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(place());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      objectiveSlug: "graphs",
      revisionId: "rev-graphs",
      afterNodeId: "n-shared",
    });
  });

  it("shows the splice before release but rejects a request edge", async () => {
    const onChange = vi.fn();
    const graphs = objectiveDetail("graphs", "Trees searched by hand");
    graphs.snapshot.nodes[3] = {
      ...graphs.snapshot.nodes[3],
      title: "Graphs request",
    };
    routes = [
      searchAnswers,
      holders,
      bothPages[0],
      objectivePage("graphs", graphs),
    ];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={onChange}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    function pointAt(label: string) {
      const path = map().getByLabelText(label).querySelector("path");
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true,
        value: () => [path],
      });
    }
    pointAt("Loops before Binary Search");
    fireEvent.mouseMove(draft);
    expect(screen.getByRole("status").textContent).toBe(
      "Between Loops and Binary Search."
    );
    expect(
      map().getByLabelText("Proposed: Loops before Binary Search Trees")
    ).toBeTruthy();
    expect(
      map().getByLabelText("Proposed: Binary Search Trees before Binary Search")
    ).toBeTruthy();
    expect(placementPicker().value).toBe("n-search");
    fireEvent.mouseUp(draft);
    expect(placementPicker().selectedOptions[0].text).toBe(
      "Between Loops and Binary Search"
    );
    pointAt("Binary Search before Heaps");
    fireEvent.mouseUp(draft);
    expect(screen.getByRole("status").textContent).toMatch(/Choose a guide/);
    expect(map().getByLabelText("Binary Search before Trees")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(place());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      objectiveSlug: "algorithms",
      revisionId: "rev-2",
      afterNodeId: "n-loops",
      beforeNodeId: "n-search",
    });
  });

  it("places the guide in another objective on the map when dropped on its card", async () => {
    const onChange = vi.fn();
    routes = [
      searchAnswers,
      holders,
      bothPages[0],
      objectivePage("graphs", sharedGraphs()),
    ];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={onChange}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    pointAtCard("guide:base-n-shared");
    fireEvent.mouseMove(draft);
    expect(screen.getByRole("status").textContent).toBe(
      "After Binary Search, in Trees searched by hand."
    );
    expect(objectiveToView().value).toBe("algorithms");
    fireEvent.mouseUp(draft);
    expect(objectiveToView().value).toBe("graphs");
    expect(placementPicker().value).toBe("n-shared");
    fireEvent.click(place());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      objectiveSlug: "graphs",
      revisionId: "rev-graphs",
      afterNodeId: "n-shared",
    });
  });

  it("refuses a card that no objective on the map can take, and keeps the view and the choice", async () => {
    routes = [
      searchAnswers,
      holders,
      bothPages[0],
      objectivePage("graphs", sharedGraphs()),
    ];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    const before = placementPicker().value;
    pointAtCard("request:graphs:n-heaps");
    fireEvent.mouseMove(draft);
    fireEvent.mouseUp(draft);
    expect(screen.getByRole("status").textContent).toBe(
      "This guide is not part of an objective on this map."
    );
    expect(objectiveToView().value).toBe("algorithms");
    expect(placementPicker().value).toBe(before);
  });

  it("chooses the place between two guides when the draft is let go near their arrow, and keeps it when let go out of reach", async () => {
    routes = [searchAnswers, holders, ...bothPages];
    arrowPaths.set("Loops before Binary Search", "M 0 100 L 200 100");
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });
    const near = { clientX: 100, clientY: 120 };
    fireEvent.mouseMove(draft, near);
    expect(screen.getByRole("status").textContent).toBe(
      "Between Loops and Binary Search."
    );
    fireEvent.mouseUp(draft, near);
    expect(placementPicker().selectedOptions[0].text).toBe(
      "Between Loops and Binary Search"
    );

    const far = { clientX: 100, clientY: 100 + PLACE_REACH + 1 };
    fireEvent.mouseMove(draft, far);
    expect(
      map()
        .getByLabelText("Proposed: Loops before Binary Search Trees")
        .classList.contains("animated")
    ).toBe(false);
    fireEvent.mouseUp(draft, far);
    expect(placementPicker().selectedOptions[0].text).toBe(
      "Between Loops and Binary Search"
    );
  });

  it("draws the draft only towards places of the objective in view, and takes no other objective's arrow it is merely near", async () => {
    const graphs = sharedGraphs();
    graphs.snapshot.nodes[1] = {
      ...graphs.snapshot.nodes[1],
      title: "Searching by hand",
    };
    routes = [
      searchAnswers,
      holders,
      bothPages[0],
      objectivePage("graphs", graphs),
    ];
    arrowPaths.set("Searching by hand before Trees", "M 0 100 L 200 100");
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    await map().findByLabelText(
      "Searching by hand before Trees",
      undefined,
      WAIT
    );
    const before = placementPicker().value;
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });
    const near = { clientX: 100, clientY: 120 };
    fireEvent.mouseMove(draft, near);
    expect(screen.getByRole("status").textContent).not.toMatch(
      /Trees searched by hand/
    );
    fireEvent.mouseUp(draft, near);
    expect(objectiveToView().value).toBe("algorithms");
    expect(placementPicker().value).toBe(before);
  });

  it("takes another objective's card under the pointer over a place of the objective in view within reach", async () => {
    routes = [
      searchAnswers,
      holders,
      bothPages[0],
      objectivePage("graphs", sharedGraphs()),
    ];
    arrowPaths.set("Loops before Binary Search", "M 0 20 L 200 20");
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    pointAtCard("guide:base-n-shared");
    fireEvent.mouseMove(draft, { clientX: 100, clientY: 0 });
    fireEvent.mouseUp(draft, { clientX: 100, clientY: 0 });
    expect(objectiveToView().value).toBe("graphs");
    expect(placementPicker().value).toBe("n-shared");
  });

  it("passes over a card under the pointer that no objective can take for an arrow within reach that one can", async () => {
    routes = [
      searchAnswers,
      holders,
      bothPages[0],
      objectivePage("graphs", sharedGraphs()),
    ];
    arrowPaths.set("Loops before Binary Search", "M 0 20 L 200 20");
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    pointAtCard("request:graphs:n-heaps");
    fireEvent.mouseMove(draft, { clientX: 100, clientY: 0 });
    fireEvent.mouseUp(draft, { clientX: 100, clientY: 0 });
    expect(placementPicker().selectedOptions[0].text).toBe(
      "Between Loops and Binary Search"
    );
    expect(screen.getByRole("status").textContent).not.toMatch(
      /not part of an objective/
    );
  });

  it("dims the proposed arrows and sets them moving only while the draft is in the hand", async () => {
    routes = [searchAnswers, holders, ...bothPages];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    const band = map()
      .getByLabelText("Loops before Binary Search")
      .querySelector("path");
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [band],
    });
    const proposalClasses = () =>
      [
        "Proposed: Loops before Binary Search Trees",
        "Proposed: Binary Search Trees before Binary Search",
      ].map((label) => {
        const { classList } = map().getByLabelText(label);
        return [
          classList.contains("animated"),
          classList.contains("opacity-50"),
        ];
      });

    fireEvent.mouseMove(draft);
    expect(proposalClasses()).toEqual([
      [true, true],
      [true, true],
    ]);

    fireEvent.mouseUp(draft);
    expect(proposalClasses()).toEqual([
      [false, false],
      [false, false],
    ]);
  });

  it("puts the first result of a changed search in view, even after a hand pick", async () => {
    routes = [searchAnswers, holders, ...bothPages];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("graphs");
    searchFor("binary");
    await waitFor(
      () => expect(objectiveToView().value).toBe("algorithms"),
      WAIT
    );
    switchTo("graphs");
    searchFor("binary search");
    await waitFor(
      () => expect(objectiveToView().value).toBe("algorithms"),
      WAIT
    );
  });

  it("ends a hand pick when the search text changes, even if it changes back", async () => {
    routes = [searchAnswers, holders, ...bothPages];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    searchFor("binary");
    await waitFor(
      () => expect(objectiveToView().value).toBe("algorithms"),
      WAIT
    );
    switchTo("graphs");
    searchFor("binary search");
    await screen.findByRole("combobox", { name: "Objective to view" }, WAIT);
    searchFor("binary");
    await screen.findByRole("combobox", { name: "Objective to view" }, WAIT);
    expect(objectiveToView().value).toBe("algorithms");
  });

  it("ignores a click on the map while the objective in view is opening", async () => {
    routes = [searchAnswers, holders, objectivePage("graphs", sharedGraphs())];
    const respond = fetch;
    vi.stubGlobal("fetch", (input: string | URL | Request) =>
      String(input).endsWith("/objectives/algorithms")
        ? new Promise(() => undefined)
        : respond(input)
    );
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await waitFor(() => expect(card("guide:base-n-shared")).toBeTruthy(), WAIT);
    switchTo("algorithms");
    expect(screen.getByText("Opening map...")).toBeTruthy();
    fireEvent.click(card("guide:base-n-shared")!);
    expect(objectiveToView().value).toBe("algorithms");
    switchTo("graphs");
    expect(placementPicker().value).toBe("");
  });

  it("keeps a choice made in one objective through a search change", async () => {
    routes = [searchAnswers, holders, ...bothPages];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("graphs");
    fireEvent.click(card("guide:base-n-loops")!);
    expect(placementPicker().value).toBe("n-loops");
    searchFor("binary");
    await screen.findByRole("combobox", { name: "Objective to view" }, WAIT);
    switchTo("graphs");
    await openPlacement();
    expect(placementPicker().value).toBe("n-loops");
  });

  it("rests the draft card beside the chosen card, not beside a hovered one", async () => {
    routes = [searchAnswers, holders, ...bothPages];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    expect(layout.dock?.besideId).toBe("guide:base-n-search");
    fireEvent.click(card("guide:base-n-loops")!);
    expect(layout.dock?.besideId).toBe("guide:base-n-loops");
    pointAtCard("guide:base-n-trees");
    fireEvent.mouseMove(draft);
    expect(screen.getByRole("status").textContent).toBe("After Trees.");
    expect(layout.dock?.besideId).toBe("guide:base-n-loops");
  });

  it("rests the draft card between both cards of a chosen arrow, and after one card when a card is chosen", async () => {
    routes = [searchAnswers, holders, ...bothPages];
    arrowPaths.set("Loops before Binary Search", "M 0 100 L 200 100");
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    expect(layout.dock?.beforeId).toBeUndefined();
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });
    const near = { clientX: 100, clientY: 120 };
    fireEvent.mouseMove(draft, near);
    expect(layout.dock?.beforeId).toBeUndefined();
    fireEvent.mouseUp(draft, near);
    expect(layout.dock).toMatchObject({
      besideId: "guide:base-n-loops",
      beforeId: "guide:base-n-search",
    });

    fireEvent.click(card("guide:base-n-trees")!);
    expect(layout.dock?.besideId).toBe("guide:base-n-trees");
    expect(layout.dock?.beforeId).toBeUndefined();
  });

  it("does not offer curator order as an insertion and lets the list choose a root", async () => {
    routes = [
      searchAnswers,
      holders,
      objectivePage(
        "algorithms",
        orderedOnly("algorithms", "Algorithms from scratch")
      ),
    ];
    const onChange = vi.fn();
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={onChange}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    expect(screen.getByRole("option", { name: "Loops" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Between/ })).toBeNull();
    fireEvent.change(placementPicker(), { target: { value: "start" } });
    fireEvent.click(place());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      objectiveSlug: "algorithms",
      revisionId: "rev-2",
      afterNodeId: null,
    });
    switchTo("graphs");
    await screen.findByText(
      "This objective could not be opened.",
      undefined,
      WAIT
    );
    expect(screen.queryByRole("button", { name: "Place it here" })).toBeNull();
  });

  it("keeps manual search available after a lookup failure", async () => {
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await screen.findByText(
      "Objectives could not be searched right now.",
      undefined,
      WAIT
    );
    routes = [searchAnswers, holders, ...bothPages];
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search objectives and guides" }),
      {
        target: { value: "sorted halves" },
      }
    );
    await screen.findByRole("option", { name: "Trees searched by hand" }, WAIT);
    expect(
      asked.some(
        (url) =>
          url.pathname === "/search" &&
          url.searchParams.get("q") === "sorted halves"
      )
    ).toBe(true);
  });

  it("shows the whole saved splice, or a stale alert if only the edge disappeared", async () => {
    const detail = objectiveDetail("algorithms", "Algorithms from scratch");
    const placement: ObjectivePlacement = {
      objectiveSlug: "algorithms",
      revisionId: "rev-2",
      afterNodeId: "n-search",
      beforeNodeId: "n-trees",
    };
    const onChange = vi.fn();
    const renderPlacement = () =>
      render(
        <GuidePlacement
          guide={guide({ objectivePlacement: placement })}
          corpus={corpus}
          onChange={onChange}
          onPrereqsChange={vi.fn()}
        />
      );
    routes = [objectivePage("algorithms", detail)];
    const { unmount } = renderPlacement();
    const preview = await screen.findByRole("list", { name: "Preview" }, WAIT);
    expect(
      within(preview)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual(["Binary Search", "Binary Search Trees", "Trees"]);
    expect(
      screen.getByText("Binary Search still leads to Heaps.")
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Leave unplaced" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
    unmount();
    detail.snapshot.drawn_edges = detail.snapshot.drawn_edges.filter(
      (edge) => edge.to_node_id !== "n-trees"
    );
    renderPlacement();
    expect(
      (await screen.findByRole("alert", undefined, WAIT)).textContent
    ).toMatch(/connection.*no longer/);
    expect(screen.queryByRole("list", { name: "Preview" })).toBeNull();
  });

  it("lists the guides a search found, with the objectives that hold each", async () => {
    routes = [
      guideSearch([binarySearch, vectors]),
      searchAnswers,
      holders,
      heldBy("vectors", []),
      ...bothPages,
    ];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    searchFor("physics");
    const list = await foundGuides();
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(
      row(list, "Binary Search").getByText("In Algorithms from scratch.")
    ).toBeTruthy();
    expect(
      row(list, "Introduction to Vectors").getByText("Not in an objective yet.")
    ).toBeTruthy();
    await waitFor(
      () => expect(objectiveToView().value).toBe("algorithms"),
      WAIT
    );
  });

  it("adds a found guide to read first, or removes it when it is there", async () => {
    routes = [
      guideSearch([binarySearch, vectors]),
      searchAnswers,
      holders,
      heldBy("vectors", []),
      ...bothPages,
    ];
    const onPrereqsChange = vi.fn();
    render(
      <GuidePlacement
        guide={guide({ prereqs: ["loops", "binary-search"] })}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={onPrereqsChange}
      />
    );
    searchFor("physics");
    const list = await foundGuides();
    expect(
      row(list, "Binary Search").queryByRole("button", {
        name: "Add to read first",
      })
    ).toBeNull();
    fireEvent.click(
      row(list, "Introduction to Vectors").getByRole("button", {
        name: "Add to read first",
      })
    );
    expect(onPrereqsChange).toHaveBeenLastCalledWith([
      "loops",
      "binary-search",
      "vectors",
    ]);
    fireEvent.click(
      row(list, "Binary Search").getByRole("button", {
        name: "Remove from read first",
      })
    );
    expect(onPrereqsChange).toHaveBeenLastCalledWith(["loops"]);
  });

  it("shows the guides and says so when no objective holds them", async () => {
    routes = [
      guideSearch([vectors]),
      searchAnswers,
      heldBy("vectors", []),
      ...bothPages,
    ];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    searchFor("vectors");
    const list = await foundGuides();
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(
      screen.getByText(
        "No published objective holds these guides. You can still mark one as read first."
      )
    ).toBeTruthy();
    expect(screen.queryByText("No published objective matches.")).toBeNull();
    expect(
      screen.queryByRole("combobox", { name: "Objective to view" })
    ).toBeNull();
  });

  it("drops the found guides when the search text is cleared", async () => {
    routes = [
      guideSearch([vectors]),
      searchAnswers,
      holders,
      heldBy("vectors", []),
      ...bothPages,
    ];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    searchFor("vectors");
    await foundGuides();
    searchFor("");
    await openPlacement();
    expect(screen.getByText("May fit this guide")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Guides found" })).toBeNull();
  });

  it("brings the objective of a found guide into view", async () => {
    routes = [
      guideSearch([binarySearch, vectors]),
      searchAnswers,
      holders,
      heldBy("vectors", [{ slug: "graphs", title: "Trees searched by hand" }]),
      ...bothPages,
    ];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    searchFor("physics");
    await waitFor(
      () => expect(objectiveToView().value).toBe("algorithms"),
      WAIT
    );
    const list = await foundGuides();
    expect(
      row(list, "Binary Search").queryByRole("button", { name: "Show on map" })
    ).toBeNull();
    fireEvent.click(
      row(list, "Introduction to Vectors").getByRole("button", {
        name: "Show on map",
      })
    );
    expect(objectiveToView().value).toBe("graphs");
  });
});

describe("GuidePlacement read first on the map", () => {
  const vectorsListed = listed("vectors", vectors.title);

  async function mapOf(prereqs: Array<string>, onChange = vi.fn()) {
    routes = [searchAnswers, holders, ...bothPages];
    const view = render(
      <GuidePlacement
        guide={guide({ prereqs })}
        corpus={[...corpus, vectorsListed]}
        onChange={onChange}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    switchTo("algorithms");
    const draft = await map().findByRole(
      "button",
      { name: "Test draft drag" },
      WAIT
    );
    return { ...view, draft };
  }

  const arrow = (title: string) =>
    map().queryByLabelText(`Read first: ${title} before Binary Search Trees`);
  const cardsTitled = (title: string) =>
    map()
      .getAllByTestId("card")
      .filter((element) => element.textContent.includes(title));

  it("draws a labelled arrow from a read-first guide's own card, with no second card", async () => {
    await mapOf(["loops"]);

    expect(arrow("Loops")?.textContent).toBe("read first");
    expect(cardsTitled("Loops").map((element) => element.dataset.id)).toEqual([
      "guide:base-n-loops",
    ]);
  });

  it("lists the read-first guides with no card on the map on one card, with one unlabelled arrow, by slug when unlisted", async () => {
    await mapOf(["vectors", "lost-guide"]);

    expect(
      cardsTitled("Read first").map((element) => element.dataset.id)
    ).toEqual(["read-first"]);
    const group = within(card("read-first")!);
    expect(group.getAllByText(vectors.title).length).toBeGreaterThan(0);
    expect(group.getAllByText("lost-guide").length).toBeGreaterThan(0);
    expect(group.getByText("Not in an objective")).toBeTruthy();
    expect(arrow(`${vectors.title}, lost-guide`)?.textContent).toBe("");
  });

  it("removes the read-first card and its arrow when its last guide leaves read first", async () => {
    const { rerender } = await mapOf(["vectors", "loops"]);
    expect(card("read-first")).toBeTruthy();

    rerender(
      <GuidePlacement
        guide={guide({ prereqs: ["loops"] })}
        corpus={[...corpus, vectorsListed]}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );

    expect(card("read-first")).toBeUndefined();
    expect(arrow(vectors.title)).toBeNull();
    expect(arrow("Loops")).toBeTruthy();
    expect(card("guide:base-n-loops")).toBeTruthy();
  });

  it("takes no drop on a read-first arrow and refuses a loose read-first card", async () => {
    const onChange = vi.fn();
    const { draft } = await mapOf(["vectors"], onChange);
    const before = placementPicker().value;

    const band = arrow(vectors.title)!;
    expect(band.querySelector(".react-flow__edge-interaction")).toBeNull();
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [band, ...band.querySelectorAll("*")],
    });
    fireEvent.mouseMove(draft);
    fireEvent.mouseUp(draft);
    expect(placementPicker().value).toBe(before);

    pointAtCard("read-first");
    fireEvent.mouseMove(draft);
    fireEvent.mouseUp(draft);
    expect(screen.getByRole("status").textContent).toBe(
      "This guide is not part of an objective on this map."
    );
    expect(placementPicker().value).toBe(before);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows both the chosen place and read first when they are the same guide", async () => {
    await mapOf(["loops"]);

    fireEvent.click(card("guide:base-n-loops")!);

    expect(
      map().getByLabelText("Proposed: Loops before Binary Search Trees")
    ).toBeTruthy();
    expect(arrow("Loops")?.textContent).toBe("read first");
  });
});

describe("GuidePlacement reading order on the map", () => {
  // Algorithms reads Loops, Binary Search, then Trees; Trees searched by hand
  // has no reading order and a Binary Search card of its own.
  async function mapOfBoth() {
    const algorithms = orderedOnly("algorithms", "Algorithms from scratch");
    algorithms.snapshot.nodes[0] = {
      ...algorithms.snapshot.nodes[0],
      is_target: true,
    };
    routes = [
      searchAnswers,
      holders,
      objectivePage("algorithms", algorithms),
      objectivePage("graphs", sharedGraphs()),
    ];
    render(
      <GuidePlacement
        guide={guide()}
        corpus={corpus}
        onChange={vi.fn()}
        onPrereqsChange={vi.fn()}
      />
    );
    await openPlacement();
    await map().findByLabelText("Binary Search before Trees", undefined, WAIT);
    switchTo("algorithms");
  }
  const stepOf = (id: string) =>
    card(id)!.textContent.match(/Step \d+ of \d+/)?.[0];

  it("numbers the cards of the objective in view in its reading order", async () => {
    await mapOfBoth();

    expect(stepOf("guide:base-n-loops")).toBe("Step 1 of 3");
    expect(stepOf("guide:base-n-search")).toBe("Step 2 of 3");
    expect(stepOf("guide:base-n-trees")).toBe("Step 3 of 3");
  });

  it("shows no number on a card that only another objective holds", async () => {
    await mapOfBoth();

    expect(stepOf("guide:base-n-loops")).toBe("Step 1 of 3");
    expect(stepOf("guide:base-n-shared")).toBeUndefined();
    expect(stepOf("request:graphs:n-heaps")).toBeUndefined();
  });

  it("shows no number when the objective in view has no reading order", async () => {
    await mapOfBoth();
    switchTo("graphs");

    expect(map().queryByText(/Step \d+ of/)).toBeNull();
  });

  it("moves no card when the objective in view changes", async () => {
    await mapOfBoth();
    const before = new Map(layout.centers);
    switchTo("graphs");

    expect(stepOf("guide:base-n-loops")).toBeUndefined();
    expect(layout.centers).toEqual(before);
  });
});
