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
import type { TitleMatches } from "@bluelearn/schemas";
import type { ContributeSearch } from "@/routes/contribute";
import { Route } from "@/routes/contribute";
import {
  clearAllStoredDrafts,
  createLocalDraftId,
  setStoredDraft,
} from "@/lib/contributionStorage";
import { TooltipProvider } from "@/components/ui/tooltip";

type AuthState = {
  roles: Array<string>;
  status: "active" | "suspended";
};

const { routeState, authState } = vi.hoisted(() => {
  // The real API client builds its URLs from this when the module loads.
  vi.stubEnv("VITE_API_BASE", "http://api.test");

  // The URL's search params: navigating writes them and every reader re-renders.
  const listeners = new Set<() => void>();
  const route = {
    search: {} as ContributeSearch,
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
      listeners.forEach((listener) => listener());
      return Promise.resolve();
    },
  };
  const auth: AuthState = { roles: [], status: "active" };

  return { routeState: route, authState: auth };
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
    // These writers are signed in; without a session the page keeps the draft
    // in the browser and sends nothing.
    session: { access_token: "writer-token" },
    roles: authState.roles,
    currentProfile: { is_suspended: authState.status === "suspended" },
    refreshIdentity: vi.fn(),
  }),
  useSuspensionStatus: () => authState.status,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// Option lists only fill the Check pickers; saving goes through the real client.
vi.mock("@/lib/api/subjects", () => ({
  listSubjects: () => Promise.resolve([]),
}));
vi.mock("@/lib/api/guides", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listGuides: () => Promise.resolve([]),
}));
// These tests are not about the read-first map, which needs a browser's layout.
vi.mock("@/components/graph/GuidePlaceMap", () => ({
  GuidePlaceMap: () => null,
}));

// The rich editor needs a real browser; this stand-in keeps its writing
// surface, and takes the cursor when it opens with autoFocus, as the real one does.
vi.mock("@/components/contribute/editor/Editor", async () => {
  const { useEffect, useRef } = await import("react");

  return {
    default: ({
      value,
      autoFocus,
    }: {
      value?: string;
      autoFocus?: boolean;
    }) => {
      const surface = useRef<HTMLDivElement>(null);

      useEffect(() => {
        if (autoFocus) surface.current?.focus();
      }, [autoFocus]);

      return (
        <div
          ref={surface}
          role="textbox"
          aria-label="Guide body"
          contentEditable
          suppressContentEditableWarning
          tabIndex={0}
        >
          {value}
        </div>
      );
    },
  };
});

type SentRequest = {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
};

const sent: Array<SentRequest> = [];

let titleMatches: TitleMatches = { guides: [], requests: [] };
let wideScreen = true;

const createLocalStorageMock = () => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  };
};

const ContributeRoute = Route.options.component as ComponentType;

const renderContribute = (search: ContributeSearch) => {
  routeState.search = search;

  render(
    <TooltipProvider>
      <ContributeRoute />
    </TooltipProvider>
  );
};

const titleField = () => screen.getByLabelText(/^title/i);
const editorSurface = () =>
  screen.findByRole("textbox", { name: "Guide body" });

const saveDraft = () =>
  fireEvent.click(screen.getAllByRole("button", { name: /^save draft$/i })[0]);

const createdGuide = async () => {
  const creates = () =>
    sent.filter(
      (request) =>
        request.method === "POST" && new URL(request.url).pathname === "/guides"
    );
  await waitFor(() => expect(creates()).toHaveLength(1));

  return creates()[0].body;
};

beforeEach(() => {
  Object.defineProperty(window, "localStorage", {
    value: createLocalStorageMock(),
    writable: true,
    configurable: true,
  });
  clearAllStoredDrafts();

  authState.roles = [];
  authState.status = "active";

  sent.length = 0;
  titleMatches = { guides: [], requests: [] };
  wideScreen = true;
  // jsdom has no matchMedia; the draft rail asks it whether the screen is wide.
  vi.stubGlobal(
    "matchMedia",
    () =>
      ({
        matches: wideScreen,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList
  );
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    sent.push({
      method: init.method ?? "GET",
      url,
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    });

    if (new URL(url).pathname === "/contribute/title-matches") {
      return Promise.resolve(Response.json(titleMatches));
    }

    // No search answers here; Check stays as the writer left it.
    if (new URL(url).pathname === "/guide-proposals") {
      return Promise.resolve(
        Response.json({ subjects: [], summary: "", engine: "none" })
      );
    }

    return Promise.resolve(
      Response.json({ revision_id: "revision-1" }, { status: 201 })
    );
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Contribute opens on the Write step", () => {
  it("puts the cursor in an empty title on a road with no type step", async () => {
    renderContribute({});

    const title = titleField();
    expect(document.activeElement).toBe(title);
    expect((title as HTMLInputElement).maxLength).toBe(100);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "1Write",
      "2Check",
    ]);
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    for (const choice of [
      "Guide",
      "Guide Request",
      "Another Take",
      "Objective",
    ]) {
      expect(screen.queryByRole("button", { name: choice })).toBeNull();
    }

    // Typing a title never pulls the cursor into the editor that just opened.
    await editorSurface();
    fireEvent.change(title, { target: { value: "Binary search" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(title);
  });

  it("brings back a stored guide on Write with the cursor in its text", async () => {
    setStoredDraft({
      localDraftId: createLocalDraftId(),
      type: "guide",
      data: {
        type: "theoretical",
        title: "Graph traversal",
        summary: "",
        body: "Start from one node.",
        subjects: [],
        newSubjects: [],
        prereqs: [],
        requests: [],
        disclaimers: [],
      },
      revisionId: null,
      step: "guide-info",
      updatedAt: Date.now(),
    });

    renderContribute({});

    expect((titleField() as HTMLInputElement).value).toBe("Graph traversal");
    const editor = await editorSurface();
    expect(editor.textContent).toBe("Start from one node.");
    await waitFor(() => expect(document.activeElement).toBe(editor));
  });

  it("moves to Check without an editing control for the title or summary", async () => {
    renderContribute({});
    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);

    const disclosure = await screen.findByText("More guide details");
    expect(disclosure.closest("details")?.open).toBe(false);
    fireEvent.click(disclosure);
    expect(disclosure.closest("details")?.open).toBe(true);

    expect(screen.getByText("Existing Subjects")).toBeTruthy();
    expect(screen.getByText("Read first")).toBeTruthy();
    expect(screen.getByText("Missing Guides")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Practical" })).toBeTruthy();
    expect(screen.getByText("Disclaimers")).toBeTruthy();
    expect(screen.queryByLabelText(/^title/i)).toBeNull();
    expect(screen.queryByLabelText("Summary")).toBeNull();
    expect(screen.getByText("Step 2 of 2")).toBeTruthy();
  });

  it("offers an optional summary alongside the title matches and editor", async () => {
    titleMatches = {
      guides: [],
      requests: [
        {
          id: "0f6b2c1e-8d4a-4e7b-9c3f-2a1d5e6b7c8d",
          title: "Loop invariants",
          summary: "Reason about each iteration.",
          objective_slug: null,
          objective_title: null,
        },
      ],
    };
    renderContribute({});
    fireEvent.change(titleField(), { target: { value: "Loop invariants" } });
    await screen.findByText("Guide request");

    // Everything under the step's header: the rail and the writing beside it.
    const step = within(screen.getByRole("complementary").parentElement!);
    const editor = await editorSurface();

    expect(step.getByRole("textbox", { name: "Guide body" })).toBe(editor);
    expect(
      step.getByRole("button", { name: "Write it for them" })
    ).toBeTruthy();
    expect(step.getByRole("button", { name: "Add guide draft" })).toBeTruthy();

    const disclosure = step.getByText("Add a summary");
    expect(disclosure.closest("details")?.open).toBe(false);
    fireEvent.click(disclosure);
    expect(disclosure.closest("details")?.open).toBe(true);
    const summary = step.getByLabelText<HTMLTextAreaElement>("Summary");
    expect(summary).toBeInstanceOf(HTMLTextAreaElement);
    expect(summary.placeholder).toBe("Write a summary for your guide.");
    expect(summary.required).toBe(false);
    expect(step.queryByText("Existing Subjects")).toBeNull();
    expect(step.queryByText("Disclaimers")).toBeNull();
  });

  it("starts the draft rail closed on a narrow screen, and its button opens it", async () => {
    wideScreen = false;
    renderContribute({});

    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Add guide draft" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(
      screen.getByRole("button", { name: "Add guide draft" })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(
      screen.queryByRole("button", { name: "Add guide draft" })
    ).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);
    await screen.findByText("More guide details");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Add guide draft" })
    ).toBeNull();
  });

  it("opens the draft rail on a wide screen, on Write and on Check", async () => {
    renderContribute({});

    expect(
      screen.getByRole("button", { name: "Add guide draft" })
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);
    await screen.findByText("More guide details");
    expect(
      screen.getByRole("button", { name: "Add guide draft" })
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).toBeNull();
  });
});

describe("A request card", () => {
  it("lands on Write with its title and claims the request on the first save", async () => {
    renderContribute({
      todoTitle: "Loop invariants",
      todoSummary: "Reason about each iteration.",
      todos: "todo-a,todo-b",
    });

    expect((titleField() as HTMLInputElement).value).toBe("Loop invariants");
    const editor = await editorSurface();
    await waitFor(() => expect(document.activeElement).toBe(editor));

    const summary = screen.getByLabelText("Summary");
    expect(summary.closest("details")?.open).toBe(true);
    expect((summary as HTMLTextAreaElement).value).toBe(
      "Reason about each iteration."
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);

    saveDraft();

    expect(await createdGuide()).toMatchObject({
      title: "Loop invariants",
      summary: "Reason about each iteration.",
      requestClaims: ["todo-a", "todo-b"],
    });
  });

  it("is the only start that claims a request", async () => {
    renderContribute({});

    fireEvent.change(titleField(), { target: { value: "Recursion" } });
    saveDraft();

    expect(await createdGuide()).toMatchObject({
      title: "Recursion",
      requestClaims: [],
    });
  });
});

describe("A guide someone asked for, under the title", () => {
  const requestId = "0f6b2c1e-8d4a-4e7b-9c3f-2a1d5e6b7c8d";

  beforeEach(() => {
    titleMatches = {
      guides: [],
      requests: [
        {
          id: requestId,
          title: "Loop invariants",
          summary: "Reason about each iteration.",
          objective_slug: null,
          objective_title: null,
        },
      ],
    };
  });

  const typeMatchingTitle = async () => {
    renderContribute({});
    fireEvent.change(titleField(), { target: { value: "Loop invariants" } });

    return screen.findByRole("button", { name: "Write it for them" });
  };

  it("is claimed by the first save after one tap", async () => {
    const claim = await typeMatchingTitle();
    expect(document.activeElement).toBe(titleField());

    fireEvent.click(claim);
    expect(claim.getAttribute("aria-pressed")).toBe("true");
    saveDraft();

    expect(await createdGuide()).toMatchObject({
      title: "Loop invariants",
      requestClaims: [requestId],
    });
  });

  it("is let go by a second tap", async () => {
    const claim = await typeMatchingTitle();

    fireEvent.click(claim);
    fireEvent.click(claim);
    expect(claim.getAttribute("aria-pressed")).toBe("false");
    saveDraft();

    expect(await createdGuide()).toMatchObject({
      title: "Loop invariants",
      requestClaims: [],
    });
  });

  it("is no longer offered once the guide is saved", async () => {
    await typeMatchingTitle();
    saveDraft();
    await createdGuide();

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Write it for them" })
      ).toBeNull()
    );
    expect(screen.getByText("Guide request")).toBeTruthy();
  });

  it("leaves the Write step as it was when nothing matches", async () => {
    titleMatches = { guides: [], requests: [] };
    renderContribute({});
    fireEvent.change(titleField(), { target: { value: "Loop invariants" } });

    await waitFor(() =>
      expect(
        sent.some((request) =>
          request.url.includes("/contribute/title-matches")
        )
      ).toBe(true)
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.querySelector("[aria-live]")).toBeNull();
    expect(screen.queryByText("Guide request")).toBeNull();
    expect(document.activeElement).toBe(titleField());
  });
});

describe("A suspended curator", () => {
  beforeEach(() => {
    authState.roles = ["curator"];
    authState.status = "suspended";
  });

  it("is refused the guide road that Contribute opens", () => {
    renderContribute({});

    expect(screen.getByText("Account suspended")).toBeTruthy();
    expect(screen.queryByLabelText(/^title/i)).toBeNull();
  });

  it("may still open the objective road", () => {
    renderContribute({ contributionType: "objective" });

    expect(screen.queryByText("Account suspended")).toBeNull();
    expect(screen.getByText("Step 1 of 5")).toBeTruthy();
  });
});
