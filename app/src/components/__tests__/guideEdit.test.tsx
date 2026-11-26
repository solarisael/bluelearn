// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactNode } from "react";
import { Route } from "@/routes/guides/$slug/$variantSlug/edit";
import { TooltipProvider } from "@/components/ui/tooltip";

type RevisionStatus = "draft" | "submitted";

const { routeState, sessionState } = vi.hoisted(() => {
  // The real API client builds its URLs from this when the module loads.
  vi.stubEnv("VITE_API_BASE", "http://api.test");

  const route: { loaderData: unknown } = { loaderData: null };
  const session: { session: object | null } = { session: null };

  return { routeState: route, sessionState: session };
});

const params = { slug: "binary-search", variantSlug: "official" };

const fillPath = (to: string, values: Record<string, string> = {}) =>
  to.replace(/\$(\w+)/g, (_, key: string) => values[key]);

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createFileRoute: () => (options: object) => ({
    options,
    useLoaderData: () => routeState.loaderData,
    useParams: () => params,
  }),
  useRouter: () => ({ invalidate: () => Promise.resolve() }),
  Link: ({
    children,
    to,
    params: linkParams,
    className,
  }: {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
    className?: string;
  }) => (
    <a href={fillPath(to, linkParams)} className={className}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () =>
        Promise.resolve({ data: { session: sessionState.session } }),
    },
  },
}));
vi.mock("@/lib/authContext", () => ({
  useSuspensionStatus: () => "active",
}));

// Option lists only fill the Details pickers; saving and sending go through the real client.
vi.mock("@/lib/api/subjects", () => ({
  listSubjects: () => Promise.resolve([]),
}));
vi.mock("@/lib/api/guides", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listGuides: () => Promise.resolve([]),
}));

// The rich editor needs a real browser.
vi.mock("@/components/contribute/editor/Editor", () => ({
  default: () => <div role="textbox" aria-label="Guide body" />,
}));

type SentRequest = { method: string; path: string };

const sent: Array<SentRequest> = [];

const sentTo = (suffix: string) =>
  sent.filter((request) => request.path.endsWith(suffix));

const renderEditPage = (status: RevisionStatus, draftId: string | null) => {
  routeState.loaderData = {
    variant: { id: "variant-1", slug: "official" },
    current: { created_at: "2026-09-16T00:00:00Z" },
    snapshot: {
      knowledge_type: "theoretical",
      base_slug: "binary-search",
      revision: {
        title: "Binary search",
        summary: "Find a value in sorted data.",
        body: "Halve the range.",
        status,
        change_summary: "Clarify the example",
      },
      subjects: [],
      prerequisites: [],
      todos: [],
      disclaimers: [],
    },
    draftId,
  };

  const EditPage = Route.options.component as ComponentType;
  render(
    <TooltipProvider>
      <EditPage />
      <Toaster />
    </TooltipProvider>
  );
};

const titleField = () => screen.queryByLabelText(/^title/i);
const changeSummaryField = () => screen.queryByLabelText(/^change summary/i);

const goToSendStep = () =>
  fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);

const changeTitle = () =>
  fireEvent.change(titleField()!, {
    target: { value: "Binary search, step by step" },
  });

const writeChangeSummary = (value: string) =>
  fireEvent.change(changeSummaryField()!, { target: { value } });

const send = async () => {
  fireEvent.click(
    screen.getByRole("button", { name: "Submit Guide Revision" })
  );

  const dialog = await screen.findByRole("dialog");
  const agreement = within(dialog).getByRole("checkbox");
  if (agreement.getAttribute("aria-checked") !== "true") {
    fireEvent.click(agreement);
  }
  fireEvent.click(within(dialog).getByRole("button", { name: "Submit" }));
};

beforeEach(() => {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
    writable: true,
    configurable: true,
  });
  vi.stubGlobal(
    "matchMedia",
    () =>
      ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList
  );

  sent.length = 0;
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = new URL(url).pathname;
    sent.push({ method, path });

    if (path.endsWith("/revisions") && method === "POST") {
      return Promise.resolve(
        Response.json({ revision_id: "revision-1" }, { status: 201 })
      );
    }
    if (path.endsWith("/submit")) {
      return Promise.resolve(Response.json({ review_case_id: "case-7" }));
    }
    return Promise.resolve(Response.json({ profile: { username: "editor" } }));
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("The guide edit page", () => {
  it("opens on the first step, with the title and a way back to the guide but no change summary", () => {
    renderEditPage("submitted", null);

    expect(titleField()).not.toBeNull();
    expect(changeSummaryField()).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Back to the guide" })
        .getAttribute("href")
    ).toBe("/guides/binary-search/official");
  });

  it("asks for the change summary on the send step, beside the send action", () => {
    renderEditPage("submitted", null);
    goToSendStep();

    expect(titleField()).toBeNull();

    const summary = changeSummaryField();
    expect(summary).not.toBeNull();

    const sendAction = screen.getByRole("button", {
      name: "Submit Guide Revision",
    });
    const preview = screen.getByRole("heading", { name: "Binary search" });
    expect(sendAction.compareDocumentPosition(summary!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(summary!.compareDocumentPosition(preview)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it.each([
    {
      from: "a fresh edit of a submitted revision",
      status: "submitted",
      draftId: null,
      expected: "",
    },
    {
      from: "a draft query on a submitted snapshot",
      status: "submitted",
      draftId: "submitted-id",
      expected: "",
    },
    {
      from: "a resumed draft",
      status: "draft",
      draftId: "draft-id",
      expected: "Clarify the example",
    },
  ] as const)(
    "starts the change summary of $from as '$expected'",
    ({ status, draftId, expected }) => {
      renderEditPage(status, draftId);
      goToSendStep();

      expect((changeSummaryField() as HTMLTextAreaElement).value).toBe(
        expected
      );
    }
  );
});

describe("Sending an edit for review", () => {
  it("refuses an empty change summary with today's message, then sends once it is given", async () => {
    renderEditPage("submitted", null);
    changeTitle();
    goToSendStep();

    await send();
    expect(
      await screen.findByText(
        "No changes summary provided, add a change summary and try again."
      )
    ).toBeTruthy();
    expect(sentTo("/submit")).toHaveLength(0);
    expect(
      screen.getByRole("button", { name: "Submit Guide Revision" })
    ).toBeTruthy();

    writeChangeSummary("Name the steps");
    await send();

    await waitFor(() => expect(sentTo("/submit")).toHaveLength(1));
  });

  it("refuses an edit without changes, as before", async () => {
    renderEditPage("submitted", null);
    goToSendStep();
    writeChangeSummary("Nothing really");

    await send();

    expect(
      await screen.findByText(
        "No changes made to the guide, make a change and try again."
      )
    ).toBeTruthy();
    expect(sentTo("/submit")).toHaveLength(0);
  });

  it("shows the review state after a good send, with no second send", async () => {
    renderEditPage("submitted", null);
    changeTitle();
    goToSendStep();
    writeChangeSummary("Name the steps");

    await send();

    expect(await screen.findByText("Your edit is in review.")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "View the review" }).getAttribute("href")
    ).toBe("/review/case-7");
    expect(
      screen
        .getByRole("link", { name: "Back to the guide" })
        .getAttribute("href")
    ).toBe("/guides/binary-search/official");
    expect(screen.queryByRole("button", { name: /submit/i })).toBeNull();
    expect(changeSummaryField()).toBeNull();
  });
});

describe("The edit route", () => {
  const here = {
    pathname: "/guides/binary-search/original/edit",
    searchStr: "",
  };
  const enter = () =>
    (
      Route.options.beforeLoad as (context: {
        location: typeof here;
      }) => Promise<void>
    )({ location: here });

  it("sends a signed-out reader to the sign-in", async () => {
    sessionState.session = null;

    await expect(enter()).rejects.toMatchObject({
      options: { to: "/login", search: { redirect: here.pathname } },
    });
  });

  it("lets a signed-in reader in", async () => {
    sessionState.session = { user: { id: "user-1" } };

    await expect(enter()).resolves.toBeUndefined();
  });
});
