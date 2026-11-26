// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactNode } from "react";
import type { GuideProposals } from "@bluelearn/schemas";
import type { GuideContribution } from "@/types/contributions";
import type { ContributeSearch } from "@/routes/contribute";
import { Route } from "@/routes/contribute";
import { flows } from "@/lib/contributionFlow";
import {
  clearAllStoredDrafts,
  createLocalDraftId,
  setStoredDraft,
} from "@/lib/contributionStorage";
import { TooltipProvider } from "@/components/ui/tooltip";

const { routeState } = vi.hoisted(() => {
  // The real API client builds its URLs from this when the module loads.
  vi.stubEnv("VITE_API_BASE", "http://api.test");

  // The URL's search params: navigating writes them and every reader
  // re-renders. Each write is kept, to read back the steps the page wrote.
  const listeners = new Set<() => void>();
  const route = {
    search: {} as ContributeSearch,
    written: [] as Array<ContributeSearch>,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    navigate: ({
      search,
    }: {
      search?:
        | ContributeSearch
        | ((prev: ContributeSearch) => ContributeSearch);
    }) => {
      route.search =
        typeof search === "function" ? search(route.search) : (search ?? {});
      route.written.push(route.search);
      listeners.forEach((listener) => listener());
      return Promise.resolve();
    },
  };

  return { routeState: route };
});

vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  const useRouteSearch = () =>
    useSyncExternalStore(routeState.subscribe, () => routeState.search);

  return {
    createFileRoute: () => (options: object) => ({
      options,
      fullPath: "/contribute",
      useSearch: useRouteSearch,
    }),
    useSearch: ({
      select,
    }: {
      select: (search: ContributeSearch) => unknown;
    }) => select(useRouteSearch()),
    useNavigate: () => routeState.navigate,
    useRouter: () => ({ invalidate: () => Promise.resolve() }),
    Link: ({ children, to }: { children: ReactNode; to: string }) => (
      <a href={to}>{children}</a>
    ),
  };
});

vi.mock("@/lib/auth", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/authContext", () => ({
  useAuth: () => ({
    session: { access_token: "writer-token" },
    roles: [],
    currentProfile: { is_suspended: false },
    refreshIdentity: vi.fn(),
  }),
  useSuspensionStatus: () => "active",
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
  },
}));

const ALGORITHMS = "10000000-0000-4000-8000-000000000003";
const DATABASES = "10000000-0000-4000-8000-000000000004";
const CLAIMED_REQUEST = "0f6b2c1e-8d4a-4e7b-9c3f-2a1d5e6b7c8d";

// Option lists only fill the pickers; everything else goes through the real
// client.
vi.mock("@/lib/api/subjects", () => ({
  listSubjects: () =>
    Promise.resolve([
      { id: ALGORITHMS, name: "Algorithms" },
      { id: DATABASES, name: "Databases" },
    ]),
}));
vi.mock("@/lib/api/guides", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listGuides: () => Promise.resolve([]),
}));
// jsdom has no matchMedia, which the read-first map asks for the screen width;
// its own tests cover it.
vi.mock("@/components/graph/GuidePlaceMap", () => ({
  GuidePlaceMap: () => null,
}));

// The rich editor needs a real browser; this stand-in keeps the text.
vi.mock("@/components/contribute/editor/Editor", () => ({
  default: ({
    value = "",
    onChange,
  }: {
    value?: string;
    onChange?: (markdown: string) => void;
  }) => (
    <textarea
      aria-label="Guide body"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

const sortingProposals: GuideProposals = {
  subjects: [{ id: ALGORITHMS, name: "Algorithms", score: 0.84 }],
  summary: "When you pick up a hand of cards, you put them in order.",
  engine: "hybrid",
};

type SentRequest = {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
};

const sent: Array<SentRequest> = [];
let answerProposals: () => Response;
// The server answers a send with 422 when the guide misses a field.
let incompleteRevisions: Set<string>;

const stubServer = () => {
  let created = 0;

  vi.stubGlobal("fetch", (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const body =
      typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : null;
    sent.push({ method: init.method ?? "GET", path: url.pathname, body });

    if (url.pathname === "/guide-proposals") {
      return Promise.resolve(answerProposals());
    }
    if (url.pathname === "/contribute/title-matches") {
      return Promise.resolve(Response.json({ guides: [], requests: [] }));
    }
    if (url.pathname === "/guides") {
      const revision = `rev-${++created}`;
      if (!body?.body) incompleteRevisions.add(revision);
      return Promise.resolve(
        Response.json({ revision_id: revision }, { status: 201 })
      );
    }

    const submitted = /^\/guide-revisions\/(.+)\/submit$/.exec(url.pathname);
    if (submitted && incompleteRevisions.has(submitted[1])) {
      return Promise.resolve(
        Response.json(
          {
            error:
              "Add a title, summary, body, and at least one tag before submitting",
          },
          { status: 422 }
        )
      );
    }

    return Promise.resolve(
      Response.json({ review_case_id: "case-1" }, { status: 201 })
    );
  });
};

const proposalRequests = () =>
  sent.filter(({ path }) => path === "/guide-proposals").map((r) => r.body);

const writes = () =>
  sent
    .filter(
      ({ method, path }) =>
        method !== "GET" &&
        !path.startsWith("/guide-proposals") &&
        path !== "/contribute/title-matches"
    )
    .map(({ method, path }) => `${method} ${path}`);

const ContributeRoute = Route.options.component as ComponentType;

const renderContribute = (search: ContributeSearch) => {
  routeState.search = search;
  routeState.written = [];

  render(
    <TooltipProvider>
      <ContributeRoute />
      <Toaster />
    </TooltipProvider>
  );
};

const titleField = () => screen.getByLabelText<HTMLInputElement>(/^title/i);
const bodyField = () =>
  screen.findByLabelText<HTMLTextAreaElement>("Guide body");
const summaryField = () =>
  screen.getByLabelText<HTMLTextAreaElement>(/^summary/i);
const subjectsField = () =>
  screen
    .getByText("Existing Subjects")
    .closest<HTMLElement>('[data-slot="field"]')!;
const subjectsPicker = () =>
  within(subjectsField()).getByRole("button", { name: /select/i });

const subjectsSuggested = () =>
  within(
    screen.getByRole("heading", { name: /^subjects/i }).parentElement!
  ).queryByText("Suggested") !== null;
const summarySuggested = () =>
  summaryField().getAttribute("aria-describedby") === "summary-suggested" &&
  screen.queryByText("Suggested", { selector: "#summary-suggested" }) !== null;

const write = async (title: string, body: string) => {
  fireEvent.change(titleField(), { target: { value: title } });
  fireEvent.change(await bodyField(), { target: { value: body } });
};

const next = () =>
  fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);
const back = () =>
  fireEvent.click(screen.getAllByRole("button", { name: "Back" })[0]);
const pressSubmit = () =>
  fireEvent.click(screen.getAllByRole("button", { name: /^submit\b/i })[0]);
const confirmSend = async () => {
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("checkbox"));
  fireEvent.click(within(dialog).getByRole("button", { name: /^submit\b/i }));
};

const pickSubject = (name: string) => {
  fireEvent.click(subjectsPicker());
  fireEvent.click(screen.getByText(name, { selector: "[cmdk-item] span" }));
  fireEvent.click(subjectsPicker());
};

const anyToast = () => document.querySelector("[data-sonner-toast]");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const cardsTitle = "Putting a hand of cards in order";
const cardsBody =
  "Bubble sort swaps neighbours until nothing moves. Merge sort splits the hand and merges the halves.";

beforeEach(() => {
  localStorage.clear();
  clearAllStoredDrafts();
  sent.length = 0;
  incompleteRevisions = new Set();
  answerProposals = () => Response.json(sortingProposals);
  stubServer();
  // The pickers measure themselves and scroll their options.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.unstubAllGlobals();
});

describe("Check proposes, the writer corrects", () => {
  it("fills an empty subject and summary from her text, marked Suggested", async () => {
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();

    expect(
      await screen.findByRole("button", { name: "Remove Algorithms" })
    ).toBeTruthy();
    expect(summaryField().value).toBe(sortingProposals.summary);
    expect(subjectsSuggested()).toBe(true);
    expect(summarySuggested()).toBe(true);
    expect(proposalRequests()).toEqual([
      { title: cardsTitle, body: cardsBody },
    ]);
  });

  it("asks about the first 20000 characters of a longer text", async () => {
    const longBody = `${"word ".repeat(4000)}tail beyond the limit`;
    renderContribute({});
    await write(cardsTitle, longBody);
    next();

    await waitFor(() => expect(proposalRequests()).toHaveLength(1));
    expect(proposalRequests()[0]).toEqual({
      title: cardsTitle,
      body: longBody.slice(0, 20000),
    });
    expect(longBody.length).toBeGreaterThan(20000);
  });

  it("asks once per text: again only after the text changed", async () => {
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();
    await screen.findByRole("button", { name: "Remove Algorithms" });

    back();
    next();
    await settle();
    expect(proposalRequests()).toHaveLength(1);

    back();
    fireEvent.change(await bodyField(), {
      target: { value: `${cardsBody} Insertion sort too.` },
    });
    next();

    await waitFor(() => expect(proposalRequests()).toHaveLength(2));
    expect(proposalRequests()[1]).toEqual({
      title: cardsTitle,
      body: `${cardsBody} Insertion sort too.`,
    });
  });

  it("keeps a subject she removed removed, while a summary she left alone takes the new proposal", async () => {
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Algorithms" })
    );
    expect(subjectsSuggested()).toBe(false);

    answerProposals = () =>
      Response.json({
        subjects: [{ id: DATABASES, name: "Databases", score: 0.9 }],
        summary: "Sorted records make every lookup faster.",
        engine: "hybrid",
      });
    back();
    fireEvent.change(await bodyField(), {
      target: { value: `${cardsBody} Indexes keep records sorted.` },
    });
    next();

    await waitFor(() =>
      expect(summaryField().value).toBe(
        "Sorted records make every lookup faster."
      )
    );
    expect(summarySuggested()).toBe(true);
    expect(screen.queryByRole("button", { name: /^remove /i })).toBeNull();
  });

  it("keeps a summary she edited, while subjects she left alone take the new proposal", async () => {
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();
    await screen.findByRole("button", { name: "Remove Algorithms" });
    fireEvent.change(summaryField(), { target: { value: "My own words." } });
    expect(summarySuggested()).toBe(false);

    answerProposals = () =>
      Response.json({
        subjects: [{ id: DATABASES, name: "Databases", score: 0.9 }],
        summary: "Sorted records make every lookup faster.",
        engine: "hybrid",
      });
    back();
    fireEvent.change(await bodyField(), {
      target: { value: `${cardsBody} Indexes keep records sorted.` },
    });
    next();

    expect(
      await screen.findByRole("button", { name: "Remove Databases" })
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Remove Algorithms" })
    ).toBeNull();
    expect(subjectsSuggested()).toBe(true);
    expect(summaryField().value).toBe("My own words.");
    expect(summarySuggested()).toBe(false);
  });
});

describe("Check without proposals", () => {
  it("stays quiet when the request fails, and the guide still goes by hand", async () => {
    answerProposals = () =>
      Response.json({ error: "Search is down" }, { status: 503 });
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();
    await waitFor(() => expect(proposalRequests()).toHaveLength(1));
    await settle();

    expect(summaryField().value).toBe("");
    expect(screen.queryByRole("button", { name: /^remove /i })).toBeNull();
    expect(screen.queryByText("Suggested")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(anyToast()).toBeNull();

    pickSubject("Databases");
    fireEvent.change(summaryField(), {
      target: { value: "Two ways to order a hand of cards." },
    });
    pressSubmit();
    await confirmSend();

    expect(
      await screen.findByText(`Submitted for review: ${cardsTitle}`)
    ).toBeTruthy();
    expect(writes()).toEqual([
      "POST /guides",
      "POST /guide-revisions/rev-1/submit",
    ]);
    expect(sent.find(({ path }) => path === "/guides")?.body).toMatchObject({
      tags: [DATABASES],
      summary: "Two ways to order a hand of cards.",
    });
  });

  it("leaves the fields empty when no search answered", async () => {
    answerProposals = () =>
      Response.json({
        subjects: [],
        summary: "Bubble sort swaps neighbours until nothing moves.",
        engine: "none",
      });
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();
    await waitFor(() => expect(proposalRequests()).toHaveLength(1));
    await settle();

    expect(summaryField().value).toBe("");
    expect(screen.queryByText("Suggested")).toBeNull();
  });
});

describe("A send that misses a field", () => {
  it("marks the subjects and takes the cursor there, with no dialog and no toast", async () => {
    answerProposals = () =>
      Response.json({ ...sortingProposals, subjects: [] });
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();
    await waitFor(() =>
      expect(summaryField().value).toBe(sortingProposals.summary)
    );

    pressSubmit();

    expect(subjectsPicker().getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Add at least one subject.")).toBeTruthy();
    expect(document.activeElement).toBe(subjectsPicker());
    expect(summaryField().getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(anyToast()).toBeNull();
    expect(writes()).toEqual([]);

    pickSubject("Databases");
    expect(screen.queryByText("Add at least one subject.")).toBeNull();
    pressSubmit();
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("marks the summary and takes the cursor there, with no dialog and no toast", async () => {
    answerProposals = () => Response.json({ ...sortingProposals, summary: "" });
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();
    await screen.findByRole("button", { name: "Remove Algorithms" });

    pressSubmit();

    expect(summaryField().getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Add a summary.")).toBeTruthy();
    expect(document.activeElement).toBe(summaryField());
    expect(subjectsPicker().getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(anyToast()).toBeNull();
  });

  it("offers the way back to Write for a missing title", async () => {
    renderContribute({});
    fireEvent.change(await bodyField(), { target: { value: cardsBody } });
    next();
    await screen.findByRole("button", { name: "Remove Algorithms" });

    pressSubmit();

    expect(screen.getByText("This guide has no title yet.")).toBeTruthy();
    const backToWrite = screen.getByRole("button", { name: "Back to Write" });
    expect(document.activeElement).toBe(backToWrite);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(anyToast()).toBeNull();

    fireEvent.click(backToWrite);
    expect(titleField().value).toBe("");
    expect(screen.queryByText("This guide has no title yet.")).toBeNull();
  });

  it("shows at its fields a guide the server finds incomplete, and sends the rest", async () => {
    const complete: GuideContribution = {
      type: "theoretical",
      title: cardsTitle,
      summary: sortingProposals.summary,
      body: cardsBody,
      subjects: [ALGORITHMS],
      newSubjects: [],
      prereqs: [],
      requests: [],
      disclaimers: [],
    };
    const store = (data: GuideContribution, updatedAt: number) =>
      setStoredDraft({
        localDraftId: createLocalDraftId(),
        type: "guide",
        data,
        revisionId: null,
        step: "guide-check",
        updatedAt,
      });
    store(complete, Date.now());
    store(
      {
        ...complete,
        title: "Half a guide",
        summary: "",
        body: "",
        subjects: [],
      },
      Date.now() - 1000
    );
    answerProposals = () =>
      Response.json({ subjects: [], summary: "", engine: "none" });

    renderContribute({ step: "guide-check" });
    pressSubmit();
    await confirmSend();

    expect(
      await screen.findByText(`Submitted for review: ${cardsTitle}`)
    ).toBeTruthy();
    await waitFor(() =>
      expect(subjectsPicker().getAttribute("aria-invalid")).toBe("true")
    );
    expect(summaryField().getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("This guide has no text yet.")).toBeTruthy();
    expect(screen.queryByText(/could not submit/i)).toBeNull();
    expect(screen.queryByText(/\btag\b/)).toBeNull();
    expect(writes()).toEqual([
      "POST /guides",
      "POST /guide-revisions/rev-1/submit",
      "POST /guides",
      "POST /guide-revisions/rev-2/submit",
    ]);
  });
});

describe("The first save from Check", () => {
  it("carries the claimed request, a missing guide, a disclaimer, a new subject and the type", async () => {
    answerProposals = () =>
      Response.json({ subjects: [], summary: "", engine: "none" });
    renderContribute({
      todoTitle: "Loop invariants",
      todoSummary: "Reason about each iteration.",
      todos: CLAIMED_REQUEST,
    });
    fireEvent.change(await bodyField(), {
      target: { value: "An invariant holds before each pass." },
    });
    next();
    await waitFor(() => expect(proposalRequests()).toHaveLength(1));

    fireEvent.change(
      screen.getByPlaceholderText("Enter the title of the missing guide."),
      { target: { value: "Induction" } }
    );
    fireEvent.change(
      screen.getByPlaceholderText("Enter a summary of the missing guide."),
      { target: { value: "Prove a claim for every n." } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Add Guide" }));

    const disclaimers = screen
      .getByText("Disclaimers")
      .closest<HTMLElement>('[data-slot="field"]')!;
    fireEvent.click(
      within(disclaimers).getByRole("button", { name: /select/i })
    );
    fireEvent.click(screen.getByText("Medical"));
    fireEvent.click(
      within(disclaimers).getByRole("button", { name: /select/i })
    );

    fireEvent.change(screen.getByPlaceholderText("Enter subject name."), {
      target: { value: "Invariants" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("Enter summary of new subject."),
      {
        target: { value: "Facts true on every pass." },
      }
    );
    fireEvent.click(screen.getByRole("button", { name: "Add Subject" }));
    fireEvent.click(screen.getByRole("button", { name: "Practical" }));

    fireEvent.click(
      screen.getAllByRole("button", { name: /^save drafts?$/i })[0]
    );

    await waitFor(() => expect(writes()).toEqual(["POST /guides"]));
    expect(sent.find(({ path }) => path === "/guides")?.body).toEqual({
      knowledge_type: "practical",
      title: "Loop invariants",
      summary: "Reason about each iteration.",
      body: "An invariant holds before each pass.",
      tags: [],
      prerequisites: [],
      newSubjects: [
        { name: "Invariants", summary: "Facts true on every pass." },
      ],
      requests: [{ title: "Induction", summary: "Prove a claim for every n." }],
      disclaimers: ["medical"],
      requestClaims: [CLAIMED_REQUEST],
    });
  });
});

describe("The send dialog", () => {
  it("names the verifier who reviews, and no curator", async () => {
    renderContribute({});
    await write(cardsTitle, cardsBody);
    next();
    await screen.findByRole("button", { name: "Remove Algorithms" });

    pressSubmit();
    const dialog = await screen.findByRole("dialog");

    expect(dialog.textContent).toMatch(/a verifier checks it/);
    expect(dialog.textContent).not.toMatch(/curator/i);
  });
});

describe("The step ids the route writes", () => {
  const roadOf = (search: ContributeSearch) =>
    search.contributionType ?? "guide";

  const writtenSteps = () =>
    routeState.written.flatMap((search) =>
      search.step ? [{ road: roadOf(search), step: search.step }] : []
    );

  const expectStepsOnTheirRoads = () => {
    for (const { road, step } of writtenSteps()) {
      expect(flows[road].map(({ id }) => id)).toContain(step);
    }
  };

  it("are steps of the guide road when she moves between Write and Check", async () => {
    renderContribute({});
    next();
    await screen.findByText("Existing Subjects");
    back();

    expect(writtenSteps()).toEqual([
      { road: "guide", step: "guide-check" },
      { road: "guide", step: "guide-info" },
    ]);
    expectStepsOnTheirRoads();
  });

  it("are steps of the road a resumed draft turns out to be", async () => {
    vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname !== "/guide-revisions/rev-variant") {
        return Promise.resolve(Response.json([]));
      }

      return Promise.resolve(
        Response.json({
          revision: {
            id: "rev-variant",
            guide_id: "guide-1",
            title: "Binary search, drawn",
            summary: null,
            body: null,
            change_summary: null,
            status: "draft",
            created_at: "2026-11-25T00:00:00Z",
          },
          subjects: [],
          knowledge_type: "theoretical",
          is_variant: true,
          base_slug: "binary-search",
          variant_slug: "drawn",
          prerequisites: [],
          todos: [],
          revised_from_case_id: null,
          disclaimers: [],
        })
      );
    });
    renderContribute({ draft: "rev-variant" });

    await waitFor(() =>
      expect(writtenSteps()).toContainEqual({
        road: "variant",
        step: "variant-info",
      })
    );
    expectStepsOnTheirRoads();
  });
});
