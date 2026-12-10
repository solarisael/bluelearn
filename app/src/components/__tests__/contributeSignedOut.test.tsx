// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuideContribution } from "@/types/contributions";
import { Route as ContributeRoute } from "@/routes/contribute";
import { Route as LoginRoute } from "@/routes/login";
import { Route as RegisterRoute } from "@/routes/register";
import { Route as VerifyEmailRoute } from "@/routes/verify-email";
import { signIn, signOut } from "@/lib/auth";
import { AuthProvider } from "@/lib/authContext";
import {
  createLocalDraftId,
  getStoredDraftsByType,
  setStoredDraft,
} from "@/lib/contributionStorage";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.hoisted(() => {
  // The real API and Supabase clients build their URLs from these on load.
  vi.stubEnv("VITE_API_BASE", "http://api.test");
  vi.stubEnv("VITE_SUPABASE_URL", "http://auth.test");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
});

const ALGORITHMS = "10000000-0000-4000-8000-000000000003";

// Option lists only fill the Check pickers.
vi.mock("@/lib/api/subjects", () => ({
  listSubjects: () => Promise.resolve([{ id: ALGORITHMS, name: "Algorithms" }]),
}));
vi.mock("@/lib/api/guides", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listGuides: () => Promise.resolve([]),
}));
// These tests are not about the read-first map, which needs a browser's layout.
vi.mock("@/components/graph/GuidePlaceMap", () => ({
  GuidePlaceMap: () => null,
}));
// jsdom has no matchMedia; the draft rail asks it whether the screen is wide.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    () =>
      ({
        matches: true,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList
  );
});

// The rich editor and the reader need a real browser. These stand-ins keep
// the text, and the editor's image upload, which puts the image in the body.
vi.mock("@/components/contribute/editor/Editor", () => ({
  default: ({
    value = "",
    onChange,
    onUploadImage,
  }: {
    value?: string;
    onChange?: (markdown: string) => void;
    onUploadImage?: (file: File) => Promise<string>;
  }) => (
    <>
      <textarea
        aria-label="Guide body"
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
      />
      <input
        type="file"
        aria-label="Add image"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file || !onUploadImage) return;

          onUploadImage(file).then(
            (url) => onChange?.(`${value}\n\n![](${url})`),
            () => {}
          );
        }}
      />
    </>
  ),
}));
vi.mock("@/components/GuideReader", () => ({
  GuideReader: ({
    guide,
  }: {
    guide: { title: string; body: string | null };
  }) => (
    <article>
      <h2>{guide.title}</h2>
      <p>{guide.body}</p>
    </article>
  ),
}));

type ApiRequest = {
  method: string;
  path: string;
  signedIn: boolean;
  body: Record<string, unknown> | null;
};

const apiRequests: Array<ApiRequest> = [];
const emailLinks = new Map<string, string | null>();

const writer = {
  id: "door-writer",
  aud: "authenticated",
  email: "door-writer@example.test",
};

const unconfirmedEmail = "door-unconfirmed@example.test";

// Stands in for Supabase Auth and the API on the wire. Like the API's
// requireUser, every API route answers 401 to a request without a session.
const fakeServers = (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(input instanceof Request ? input.url : String(input));

  if (url.host === "auth.test") {
    if (
      url.pathname === "/auth/v1/signup" ||
      url.pathname === "/auth/v1/resend"
    ) {
      emailLinks.set(url.pathname, url.searchParams.get("redirect_to"));
      return Promise.resolve(Response.json(writer));
    }

    if (String(init.body).includes(unconfirmedEmail)) {
      return Promise.resolve(
        Response.json(
          { error_code: "email_not_confirmed", msg: "Email not confirmed" },
          { status: 400 }
        )
      );
    }

    return Promise.resolve(
      Response.json({
        access_token: "door-access-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: "door-refresh-token",
        user: writer,
      })
    );
  }

  const signedIn = new Headers(init.headers).has("Authorization");
  apiRequests.push({
    method: init.method ?? "GET",
    path: url.pathname,
    signedIn,
    body: typeof init.body === "string" ? JSON.parse(init.body) : null,
  });

  // The API asks no session for proposals.
  if (url.pathname === "/guide-proposals") {
    return Promise.resolve(
      Response.json({
        subjects: [{ id: ALGORITHMS, name: "Algorithms", score: 0.84 }],
        summary: "A paragraph written before any account.",
        engine: "hybrid",
      })
    );
  }

  if (!signedIn) {
    return Promise.resolve(
      Response.json({ error: "Unauthorized" }, { status: 401 })
    );
  }

  const answers: Record<string, unknown> = {
    "/me": {
      roles: [],
      profile: {
        id: writer.id,
        username: "door-writer",
        display_name: null,
        bio: null,
        is_suspended: false,
      },
    },
    "/guides": { revision_id: "door-revision" },
    "/me/drafts": { guide_drafts: [] },
    "/media/upload": { url: "http://media.test/door.png" },
    "/guide-revisions/door-revision/submit": { review_case_id: "door-case" },
  };

  return Promise.resolve(Response.json(answers[url.pathname] ?? {}));
};

const rootRoute = createRootRoute({
  component: () => (
    <>
      <Outlet />
      <Toaster />
    </>
  ),
});

const routeTree = rootRoute.addChildren([
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <h1>Home</h1>,
  }),
  ContributeRoute.update({
    id: "/contribute",
    path: "/contribute",
    getParentRoute: () => rootRoute,
  } as never),
  LoginRoute.update({
    id: "/login",
    path: "/login",
    getParentRoute: () => rootRoute,
  } as never),
  RegisterRoute.update({
    id: "/register",
    path: "/register",
    getParentRoute: () => rootRoute,
  } as never),
  VerifyEmailRoute.update({
    id: "/verify-email",
    path: "/verify-email",
    getParentRoute: () => rootRoute,
  } as never),
]);

const openSite = (path: string) => {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  render(
    <AuthProvider>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </AuthProvider>
  );

  return router;
};

const signInFirst = () => signIn(writer.email, "password123");

const signInOnThePage = (as = writer.email) => {
  const email = screen.getByPlaceholderText("me@example.com");
  fireEvent.change(email, { target: { value: as } });
  fireEvent.change(document.getElementById("password") as HTMLElement, {
    target: { value: "password123" },
  });

  const form = email.closest("form") as HTMLFormElement;
  fireEvent.click(within(form).getByRole("button", { name: "Sign in" }));
};

const titleField = () => screen.findByLabelText<HTMLInputElement>(/^title/i);
const bodyField = () =>
  screen.findByLabelText<HTMLTextAreaElement>("Guide body");

const saveDraft = () =>
  fireEvent.click(screen.getAllByRole("button", { name: /^save draft$/i })[0]);

const submitForReview = async () => {
  fireEvent.click(
    (await screen.findAllByRole("button", { name: /^submit\b/i }))[0]
  );

  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("checkbox"));
  fireEvent.click(within(dialog).getByRole("button", { name: /^submit\b/i }));
};

// Check asks for proposals, which reads by POST; a save or an upload only
// ever writes.
const writesSince = (count: number) =>
  apiRequests
    .slice(count)
    .filter(
      ({ method, path }) => method !== "GET" && path !== "/guide-proposals"
    )
    .map(({ method, path }) => `${method} ${path}`);

const writtenGuide = (): GuideContribution => ({
  type: "theoretical",
  title: "Door trip guide",
  summary: "What a reader learns.",
  body: "Words written before an account.",
  subjects: ["10000000-0000-4000-8000-000000000003"],
  newSubjects: [],
  prereqs: [],
  requests: [],
  disclaimers: [],
});

beforeEach(() => {
  localStorage.clear();
  apiRequests.length = 0;
  emailLinks.clear();
  vi.stubGlobal("fetch", fakeServers);
  // The router resets the scroll on each page; jsdom has no scrolling.
  vi.stubGlobal("scrollTo", () => {});
  // The sign-up checkbox sits in a form, where Radix measures it.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.unstubAllGlobals();
});

describe("Contribute with no session", () => {
  it("opens the guide road, and a reload brings the writing back", async () => {
    const router = openSite("/contribute");

    fireEvent.change(await titleField(), { target: { value: "Door guide" } });
    fireEvent.change(await bodyField(), {
      target: { value: "A paragraph written before any account." },
    });
    expect(router.state.location.pathname).toBe("/contribute");

    await waitFor(() =>
      expect(getStoredDraftsByType("guide")[0]?.data).toMatchObject({
        title: "Door guide",
        body: "A paragraph written before any account.",
      })
    );

    cleanup();
    openSite("/contribute");

    expect((await titleField()).value).toBe("Door guide");
    expect((await bodyField()).value).toBe(
      "A paragraph written before any account."
    );
  });

  it.each([
    "/contribute?contributionType=variant&slug=binary-search",
    "/contribute?kind=objective",
    "/contribute?contributionType=guide-request",
    "/contribute?draft=door-revision",
    "/contribute?draft=door-revision&contributionType=guide",
  ])("still asks for a session first on %s", async (path) => {
    const router = openSite(path);

    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toEqual({ redirect: path });
  });

  it("lets a signed-in writer onto those roads", async () => {
    await signInFirst();
    const router = openSite("/contribute?kind=objective");

    expect(await screen.findByText("Step 1 of 5")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/contribute");
  });
});

describe("Save Draft", () => {
  it("keeps a signed-out draft in this browser and lets no 401 reach a toast", async () => {
    openSite("/contribute");
    fireEvent.change(await titleField(), {
      target: { value: "Door saved guide" },
    });
    const before = apiRequests.length;

    saveDraft();

    expect(
      await screen.findByText("Your draft is kept in this browser.")
    ).toBeTruthy();
    expect(
      screen.getByText("Sign in to save it to your account.")
    ).toBeTruthy();
    expect(screen.queryByText("Unauthorized")).toBeNull();
    expect(screen.queryByText("Could not save draft")).toBeNull();
    expect(writesSince(before)).toEqual([]);
    await waitFor(() =>
      expect(getStoredDraftsByType("guide")[0]?.data.title).toBe(
        "Door saved guide"
      )
    );
  });

  it("offers the sign-in, with this page to come back to", async () => {
    const router = openSite("/contribute?step=guide-info");
    await titleField();

    saveDraft();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toEqual({
      redirect: "/contribute?step=guide-info",
    });
  });

  it("still saves a signed-in writer's draft to the account", async () => {
    await signInFirst();
    openSite("/contribute");
    fireEvent.change(await titleField(), {
      target: { value: "Door account guide" },
    });
    const before = apiRequests.length;

    saveDraft();

    expect(await screen.findByText("Draft saved")).toBeTruthy();
    expect(apiRequests.slice(before)).toMatchObject([
      {
        method: "POST",
        path: "/guides",
        signedIn: true,
        body: { title: "Door account guide" },
      },
    ]);
  });
});

describe("An image in the editor", () => {
  const addImage = async () =>
    fireEvent.change(await screen.findByLabelText("Add image"), {
      target: { files: [new File(["png"], "door.png", { type: "image/png" })] },
    });

  it("waits for the sign-in when there is no session", async () => {
    openSite("/contribute");
    const before = apiRequests.length;

    await addImage();

    expect(await screen.findByText("Sign in to add images.")).toBeTruthy();
    expect(
      screen.getByText("Your draft is kept in this browser.")
    ).toBeTruthy();
    expect(screen.queryByText("Unauthorized")).toBeNull();
    expect(writesSince(before)).toEqual([]);
    expect((await bodyField()).value).toBe("");
  });

  it("is uploaded with a saved draft for a signed-in writer", async () => {
    await signInFirst();
    openSite("/contribute");
    const before = apiRequests.length;

    await addImage();

    await waitFor(async () =>
      expect((await bodyField()).value).toContain("http://media.test/door.png")
    );
    expect(writesSince(before)).toEqual(["POST /guides", "POST /media/upload"]);
  });
});

describe("Submit with no session", () => {
  it("sends the writer to sign in, then back to send the same guide", async () => {
    setStoredDraft({
      localDraftId: createLocalDraftId(),
      type: "guide",
      data: writtenGuide(),
      revisionId: null,
      step: "guide-check",
      updatedAt: Date.now(),
    });
    const router = openSite("/contribute?step=guide-check");

    await submitForReview();

    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toEqual({
      redirect: "/contribute?step=guide-check",
    });
    expect(
      await screen.findByText("Sign in to submit your guide.")
    ).toBeTruthy();
    expect(screen.queryByText("Unauthorized")).toBeNull();
    expect(writesSince(0)).toEqual([]);
    expect(
      screen.getByRole("link", { name: "Create one" }).getAttribute("href")
    ).toBe("/register?redirect=%2Fcontribute%3Fstep%3Dguide-check");

    signInOnThePage();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/contribute")
    );
    expect(router.state.location.search).toEqual({ step: "guide-check" });
    expect(
      await screen.findByRole("button", { name: /Door trip guide/ })
    ).toBeTruthy();

    await submitForReview();

    expect(
      await screen.findByText("Submitted for review: Door trip guide")
    ).toBeTruthy();
    expect(
      apiRequests.filter(
        (r) => r.method === "POST" && r.path !== "/guide-proposals"
      )
    ).toMatchObject([
      {
        path: "/guides",
        signedIn: true,
        body: {
          title: "Door trip guide",
          body: "Words written before an account.",
          summary: "What a reader learns.",
        },
      },
      { path: "/guide-revisions/door-revision/submit", signedIn: true },
    ]);
  });

  it("comes back from a request card to the guide she wrote, still claiming it", async () => {
    const router = openSite(
      "/contribute?todoTitle=Loop+invariants&todoSummary=Each+pass.&todos=door-todo"
    );
    fireEvent.change(await bodyField(), {
      target: { value: "An invariant holds before each pass." },
    });
    await waitFor(() =>
      expect(getStoredDraftsByType("guide")[0]?.data.body).toBe(
        "An invariant holds before each pass."
      )
    );

    saveDraft();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toEqual({
      redirect: "/contribute?todos=door-todo",
    });

    signInOnThePage();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/contribute")
    );
    expect((await titleField()).value).toBe("Loop invariants");
    expect((await bodyField()).value).toBe(
      "An invariant holds before each pass."
    );

    saveDraft();

    expect(await screen.findByText("Draft saved")).toBeTruthy();
    expect(apiRequests.filter((r) => r.method === "POST")).toMatchObject([
      {
        path: "/guides",
        body: {
          title: "Loop invariants",
          body: "An invariant holds before each pass.",
          requestClaims: ["door-todo"],
        },
      },
    ]);
  });
});

describe("Proposals through the sign-in trip", () => {
  const backToWriting = () =>
    fireEvent.click(screen.getAllByRole("button", { name: "Back" })[0]);

  const removeAlgorithmsButton = async () => {
    const disclosure = await screen.findByText("More guide details");
    if (!disclosure.closest("details")?.open) fireEvent.click(disclosure);

    return screen.findByRole("button", { name: "Remove Algorithms" });
  };

  const submitAndSignIn = async (router: ReturnType<typeof openSite>) => {
    await submitForReview();
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    signInOnThePage();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/contribute")
    );
  };

  const proposalRequests = () =>
    apiRequests.filter(({ path }) => path === "/guide-proposals");

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("come back with the same values, still marked Suggested", async () => {
    const router = openSite("/contribute");
    fireEvent.change(await titleField(), { target: { value: "Door guide" } });
    fireEvent.change(await bodyField(), {
      target: { value: "A paragraph written before any account." },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);
    await removeAlgorithmsButton();
    expect(screen.getByText("Suggested")).toBeTruthy();

    await submitAndSignIn(router);

    expect(router.state.location.search).toEqual({ step: "guide-check" });
    expect(await removeAlgorithmsButton()).toBeTruthy();
    expect(screen.getByText("Suggested")).toBeTruthy();
    expect(screen.queryByLabelText("Summary")).toBeNull();
    await settle();
    expect(proposalRequests()).toHaveLength(1);

    backToWriting();
    const summary = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Summary",
      description: "Suggested",
    });
    expect(summary.value).toBe("A paragraph written before any account.");
  });

  it("leave the summary of the request she claimed as it came", async () => {
    const router = openSite(
      "/contribute?todoTitle=Loop+invariants&todoSummary=Each+pass.&todos=door-todo"
    );
    fireEvent.change(await bodyField(), {
      target: { value: "An invariant holds before each pass." },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);
    await removeAlgorithmsButton();

    await submitAndSignIn(router);

    expect(await removeAlgorithmsButton()).toBeTruthy();
    expect(screen.getByText("Suggested")).toBeTruthy();
    await settle();
    expect(proposalRequests()).toHaveLength(1);

    backToWriting();
    const summary =
      await screen.findByLabelText<HTMLTextAreaElement>("Summary");
    expect(summary.value).toBe("Each pass.");
    expect(screen.queryByText("Suggested")).toBeNull();
  });
});

describe("The way to sign up", () => {
  it("keeps the return address through the form and the email link", async () => {
    const router = openSite(
      "/login?redirect=%2Fcontribute%3Fstep%3Dguide-check"
    );

    fireEvent.click(await screen.findByRole("link", { name: "Create one" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/register")
    );

    fireEvent.change(screen.getByPlaceholderText("Choose a username"), {
      target: { value: "door-new" },
    });
    fireEvent.change(screen.getByPlaceholderText("me@example.com"), {
      target: { value: "door-new@example.test" },
    });
    for (const id of ["password", "confirm-password"]) {
      fireEvent.change(document.getElementById(id) as HTMLElement, {
        target: { value: "password123" },
      });
    }
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/verify-email")
    );
    expect(router.state.location.search).toEqual({
      email: "door-new@example.test",
      sent: true,
      redirect: "/contribute?step=guide-check",
    });

    const link = new URL(emailLinks.get("/auth/v1/signup") ?? "");
    expect(link.pathname).toBe("/login");
    expect(link.searchParams.get("redirect")).toBe(
      "/contribute?step=guide-check"
    );
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href")
    ).toBe("/login?redirect=%2Fcontribute%3Fstep%3Dguide-check");
  });

  it.each([
    ["%2Fcontribute%3Fstep%3Dguide-check", "/contribute?step=guide-check"],
    ["%2F%2Fevil.example", null],
  ])(
    "puts redirect=%s on the link the resend button sends",
    async (redirect, back) => {
      openSite(
        `/verify-email?email=door-new%40example.test&redirect=${redirect}`
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "Resend email" })
      );

      await waitFor(() => expect(emailLinks.has("/auth/v1/resend")).toBe(true));
      const link = new URL(emailLinks.get("/auth/v1/resend") ?? "");
      expect(link.pathname).toBe("/login");
      expect(link.searchParams.get("redirect")).toBe(back);
    }
  );

  it.each([
    ["%2Fcontribute%3Fstep%3Dguide-check", "/contribute?step=guide-check"],
    ["%2F%2Fevil.example", undefined],
  ])(
    "keeps redirect=%s when a sign-in still needs the email verified",
    async (redirect, back) => {
      const router = openSite(`/login?redirect=${redirect}`);
      await screen.findByPlaceholderText("me@example.com");

      signInOnThePage(unconfirmedEmail);

      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/verify-email")
      );
      expect(router.state.location.search).toEqual({
        email: unconfirmedEmail,
        sent: false,
        redirect: back,
      });
    }
  );
});

describe("A signed-in person on the way to sign up", () => {
  it.each([
    "/register?redirect=%2Fcontribute%3Fstep%3Dguide-check",
    "/verify-email?redirect=%2Fcontribute%3Fstep%3Dguide-check",
  ])("goes on to the return address from %s", async (path) => {
    await signInFirst();
    const router = openSite(path);

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/contribute")
    );
    expect(router.state.location.search).toEqual({ step: "guide-check" });
  });

  it.each([
    "/register?redirect=%2F%2Fevil.example",
    "/verify-email?redirect=%2F%2Fevil.example",
  ])("goes home when %s points off this site", async (path) => {
    await signInFirst();
    const router = openSite(path);

    expect(await screen.findByRole("heading", { name: "Home" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/");
    expect(router.state.location.search).toEqual({});
  });
});

describe("Signing out", () => {
  it("empties the drafts kept in this browser, which signing in kept", async () => {
    setStoredDraft({
      localDraftId: createLocalDraftId(),
      type: "guide",
      data: writtenGuide(),
      revisionId: null,
      step: "guide-check",
      updatedAt: Date.now(),
    });

    await signInFirst();
    expect(getStoredDraftsByType("guide")).toHaveLength(1);

    await signOut();
    expect(getStoredDraftsByType("guide")).toEqual([]);
  });
});

describe("Check with no session", () => {
  it("shows the proposals, and asks nothing that needs an account", async () => {
    openSite("/contribute");
    fireEvent.change(await titleField(), { target: { value: "Door guide" } });
    fireEvent.change(await bodyField(), {
      target: { value: "A paragraph written before any account." },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Next" })[0]);
    fireEvent.click(await screen.findByText("More guide details"));

    expect(
      await screen.findByRole("button", { name: "Remove Algorithms" })
    ).toBeTruthy();
    expect(
      apiRequests.filter(({ path }) => path === "/guide-proposals")
    ).toMatchObject([{ method: "POST", signedIn: false }]);
    expect(apiRequests.filter(({ path }) => path.startsWith("/me"))).toEqual(
      []
    );
  });
});

describe("Select Existing Draft", () => {
  const openDraftPicker = async () => {
    fireEvent.keyDown(
      await screen.findByRole("button", { name: "Add guide draft" }),
      { key: "Enter" }
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Select existing draft" })
    );

    return screen.findByRole("dialog");
  };

  it("offers the sign-in instead of asking for the account's drafts", async () => {
    openSite("/contribute?todoTitle=Loop+invariants&todos=door-todo");
    const dialog = await openDraftPicker();

    expect(
      within(dialog).getByText(/sign in to add the drafts saved/i)
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("link", { name: "Sign in" }).getAttribute("href")
    ).toBe("/login?redirect=%2Fcontribute%3Ftodos%3Ddoor-todo");
    expect(apiRequests.filter(({ path }) => path === "/me/drafts")).toEqual([]);
  });

  it("asks a signed-in writer's account for its drafts", async () => {
    await signInFirst();
    openSite("/contribute");
    const dialog = await openDraftPicker();

    await waitFor(() =>
      expect(
        apiRequests.filter(({ path }) => path === "/me/drafts")
      ).toMatchObject([{ method: "GET", signedIn: true }])
    );
    expect(within(dialog).queryByRole("link", { name: "Sign in" })).toBeNull();
  });
});
