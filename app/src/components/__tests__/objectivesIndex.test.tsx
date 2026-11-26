// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactNode } from "react";
import { Route } from "@/routes/objectives.index";

const { authState } = vi.hoisted(() => ({
  authState: { roles: [] as Array<string> },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useLoaderData: () => ({ objectives: [], total: 0 }),
    useSearch: () => ({ page: 1 }),
  }),
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    to,
    search,
  }: {
    children: ReactNode;
    to: string;
    search?: Record<string, string>;
  }) => (
    <a href={search ? `${to}?${new URLSearchParams(search).toString()}` : to}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/authContext", () => ({
  useAuth: () => ({ roles: authState.roles }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/routes/objectives/$slug/index", () => ({
  Route: { to: "/objectives/$slug" },
}));

const ObjectivesIndex = Route.options.component as ComponentType;

describe("objectives index", () => {
  afterEach(() => {
    cleanup();
    authState.roles = [];
  });

  it("gives a curator the door to a new objective", () => {
    authState.roles = ["curator"];
    render(<ObjectivesIndex />);

    expect(
      screen
        .getByRole("link", { name: "Create Objective" })
        .getAttribute("href")
    ).toBe("/contribute?contributionType=objective");
  });

  it("shows that door to nobody else", () => {
    authState.roles = ["verifier"];
    render(<ObjectivesIndex />);

    expect(screen.getByRole("heading", { name: "Objectives" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Create Objective" })).toBeNull();
  });
});
