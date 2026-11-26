// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactNode } from "react";
import { Route as GuideRoute } from "@/routes/guides/$slug/index";
import { Route as VariantRoute } from "@/routes/guides/$slug/$variantSlug/index";

type Status = "active" | "suspended";

const { routeState, authState } = vi.hoisted(() => {
  // The real API client builds its URLs from this when the module loads.
  vi.stubEnv("VITE_API_BASE", "http://api.test");

  const route: { params: Record<string, string>; loaderData: unknown } = {
    params: {},
    loaderData: null,
  };
  const auth: { status: Status } = { status: "active" };

  return { routeState: route, authState: auth };
});

const fillPath = (to: string, values: Record<string, string> = {}) =>
  to.replace(/\$(\w+)/g, (_, key: string) => values[key]);

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createFileRoute: (path: string) => (options: object) => ({
    options,
    to: path,
    useParams: () => routeState.params,
    useLoaderData: () => routeState.loaderData,
    useSearch: () => ({}),
  }),
  useLocation: () => undefined,
  Link: ({
    children,
    to,
    params,
    search: _search,
    hash: _hash,
    state: _state,
    ...rest
  }: {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
    search?: unknown;
    hash?: unknown;
    state?: unknown;
  }) => (
    <a href={fillPath(to, params)} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/authContext", () => ({
  useSuspensionStatus: () => authState.status,
}));

// Votes, the sidebar and the guide body are not part of the door.
vi.mock("@/lib/useVote", () => ({
  useVote: () => ({
    vote: null,
    tally: { up: 0, down: 0 },
    submitting: false,
    upvote: () => {},
    downvote: () => {},
    removeVote: () => {},
  }),
}));
vi.mock("@/components/sidebar/GuideSidebar", () => ({
  GuideSidebar: () => null,
}));
vi.mock("@/components/GuideReader", () => ({
  GuideReader: () => null,
}));

type Page = {
  page: string;
  route: typeof GuideRoute | typeof VariantRoute;
  params: Record<string, string>;
  loaderData: (isOfficial: boolean) => unknown;
};

const pages: Array<Page> = [
  {
    page: "guide page",
    route: GuideRoute,
    params: { slug: "binary-search" },
    loaderData: (isOfficial: boolean) => ({
      guide: {
        variant_id: "variant-1",
        variant_slug: "community-take",
        is_official: isOfficial,
        title: "Binary search",
        knowledge_type: "theoretical",
        prerequisites: [],
        requests: [],
        follow_ups: [],
      },
      sequence: null,
    }),
  },
  {
    page: "variant page",
    route: VariantRoute,
    params: { slug: "binary-search", variantSlug: "community-take" },
    loaderData: (isOfficial: boolean) => ({
      variant: {
        id: "variant-1",
        slug: "community-take",
        is_official: isOfficial,
        author: null,
        knowledge_type: "theoretical",
        duration_minutes: 5,
        tags: [],
        disclaimers: [],
        votes: { up: 0, down: 0 },
      },
      current: {
        title: "Binary search",
        summary: "Find a value in sorted data.",
        body: "",
        created_at: "2026-09-16T00:00:00Z",
      },
    }),
  },
];

beforeEach(() => {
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
  vi.unstubAllGlobals();
  authState.status = "active";
});

describe.each(pages)("The $page", ({ route, params, loaderData }) => {
  const renderPage = (status: Status, isOfficial = false) => {
    authState.status = status;
    routeState.params = params;
    routeState.loaderData = loaderData(isOfficial);

    const Page = route.options.component as ComponentType;
    render(<Page />);
  };

  const improveDoor = () =>
    screen.queryByRole("link", { name: "Improve this guide" });

  const openMenu = (trigger: HTMLElement) => {
    fireEvent.keyDown(trigger, { key: "Enter" });
    return screen.getByRole("menu");
  };

  // "hidden" in any form, or a display that changes at a screen size
  const screenSizeDisplay =
    /^(?:[^:]+:)*hidden$|^(?:[^:]+:)+(?:block|inline|inline-block|flex|inline-flex|grid|inline-grid|contents|table)$/;

  it("offers 'Improve this guide' without a menu, leading to the edit page", () => {
    renderPage("active");

    expect(improveDoor()?.getAttribute("href")).toBe(
      "/guides/binary-search/community-take/edit"
    );
  });

  it("shows the door as an outline button at every screen size", () => {
    renderPage("active");

    const classes = improveDoor()!.className.split(/\s+/);
    expect(classes).toContain("btn-outline");
    expect(classes.filter((name) => screenSizeDisplay.test(name))).toEqual([]);
  });

  it("offers no door to a suspended reader", () => {
    renderPage("suspended");

    expect(improveDoor()).toBeNull();
  });

  it("keeps Write Another Take in every options menu and drops the edit item", () => {
    renderPage("active");

    const triggers = screen.getAllByRole("button", { name: "Guide options" });
    expect(triggers).toHaveLength(2);

    for (const trigger of triggers) {
      const menu = openMenu(trigger);
      expect(menu.textContent).toContain("Write Another Take");
      expect(menu.textContent).not.toMatch(/Edit (Guide|Variant|this take)/);
      fireEvent.keyDown(menu, { key: "Escape" });
    }
  });

  it("renders no wide options menu on an official guide, where nothing is left in it", () => {
    renderPage("active", true);

    const triggers = screen.getAllByRole("button", { name: "Guide options" });
    expect(triggers).toHaveLength(1);

    const menu = openMenu(triggers[0]);
    expect(menu.textContent).not.toContain("Write Another Take");
    expect(menu.textContent).not.toMatch(/Edit (Guide|Variant|this take)/);
    expect(improveDoor()).not.toBeNull();
  });
});
