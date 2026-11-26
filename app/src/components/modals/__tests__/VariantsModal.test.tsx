// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { VariantsModal } from "@/components/modals/VariantsModal";

const { suspension } = vi.hoisted(() => {
  const state: { status: "active" | "suspended" } = { status: "active" };
  return { suspension: state };
});

// Keep link destinations visible without mounting the application router.
vi.mock("@tanstack/react-router", () => ({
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
  useSuspensionStatus: () => suspension.status,
}));

vi.mock("@/lib/api/guides", () => ({
  getGuideVariants: () => Promise.resolve({ variants: [] }),
}));

const showVariants = () =>
  render(<VariantsModal open onOpenChange={() => {}} slug="binary-search" />);

describe("VariantsModal with no other variants", () => {
  afterEach(() => {
    cleanup();
    suspension.status = "active";
  });

  it("opens the variant road for this guide", async () => {
    showVariants();

    const link = await screen.findByRole("link", {
      name: "Write another take",
    });
    expect(link.getAttribute("href")).toBe(
      `/contribute?${new URLSearchParams({
        contributionType: "variant",
        slug: "binary-search",
      }).toString()}`
    );
  });

  it("offers a suspended writer no way in", async () => {
    suspension.status = "suspended";
    showVariants();

    expect(await screen.findByText("No other takes yet")).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Write another take" })
    ).toBeNull();
  });
});
