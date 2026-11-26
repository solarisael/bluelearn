// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactNode } from "react";
import { ApiError } from "@/lib/api/apiHelpers";
import {
  DashboardSidebar,
  DashboardTabs,
} from "@/components/sidebar/DashboardSidebar";
import { Route } from "@/routes/dashboard/review-settings";

const { updateReviewSetting, auth } = vi.hoisted(() => ({
  updateReviewSetting: vi.fn(),
  auth: { roles: [] as Array<string> },
}));

const stored: Record<string, number> = {};

// Keep loader data stable across renders, as the router does. The two sizes
// differ, so a field showing or saving the other row's size is caught.
const settings = [
  {
    case_type: "guide_publish",
    seat_count: 3,
    updated_at: "2026-11-26T00:00:00Z",
    updated_by: null,
  },
  {
    case_type: "guide_edit",
    seat_count: 5,
    updated_at: "2026-11-26T00:00:00Z",
    updated_by: null,
  },
];

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useLoaderData: () => settings,
  }),
  useRouter: () => ({ invalidate: () => Promise.resolve() }),
  useRouterState: () => "/dashboard/members",
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("@/lib/api/dashboard", () => ({
  fetchReviewSettings: vi.fn(),
  updateReviewSetting,
}));

vi.mock("@/lib/authContext", () => ({ useAuth: () => auth }));

const ReviewSettingsPage = Route.options.component as ComponentType;

const setSize = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("review settings page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const row of settings) stored[row.case_type] = row.seat_count;
    updateReviewSetting.mockImplementation(
      (caseType: string, seatCount: number) => {
        stored[caseType] = seatCount;
        return Promise.resolve();
      }
    );
  });

  afterEach(() => {
    cleanup();
  });

  it("shows each field its own row's size", () => {
    render(<ReviewSettingsPage />);

    expect(screen.getByLabelText<HTMLInputElement>("New guide").value).toBe(
      "3"
    );
    expect(screen.getByLabelText<HTMLInputElement>("Guide edit").value).toBe(
      "5"
    );
  });

  it.each([
    ["New guide", { guide_publish: 7, guide_edit: 5 }],
    ["Guide edit", { guide_publish: 3, guide_edit: 7 }],
  ])(
    "saves %s to its own row and leaves the other",
    async (label, expected) => {
      render(<ReviewSettingsPage />);

      setSize(label, "7");
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await screen.findByRole("status");
      expect(stored).toEqual(expected);
    }
  );

  it("shows the API's refusal under the field it refused", async () => {
    updateReviewSetting.mockRejectedValueOnce(
      new ApiError("Seat count must be an odd number of at least 1.", 400)
    );
    render(<ReviewSettingsPage />);

    setSize("New guide", "2");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Seat count must be an odd number of at least 1."
    );
    expect(
      screen.getByLabelText("New guide").getAttribute("aria-invalid")
    ).toBe("true");
    expect(
      screen.getByLabelText("Guide edit").getAttribute("aria-invalid")
    ).toBe("false");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("confirms an accepted size and shows no refusal", async () => {
    render(<ReviewSettingsPage />);

    setSize("Guide edit", "3");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByRole("status")).textContent).toBe("Saved.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers no save while the sizes are unchanged", async () => {
    render(<ReviewSettingsPage />);
    const save = screen.getByRole<HTMLButtonElement>("button", {
      name: "Save",
    });

    expect(save.disabled).toBe(true);
    setSize("New guide", "5");
    await waitFor(() => expect(save.disabled).toBe(false));
  });
});

describe("review settings tab", () => {
  afterEach(() => {
    cleanup();
  });

  it.each([
    ["an admin", ["admin"], 2],
    ["a lead verifier", ["lead-verifier"], 0],
    ["a verifier", ["verifier"], 0],
    ["a member with no role", [], 0],
  ])(
    "is offered to %s in the sidebar and the mobile tabs",
    (_who, roles, offered) => {
      auth.roles = roles;
      render(
        <>
          <DashboardSidebar />
          <DashboardTabs />
        </>
      );

      expect(
        screen.queryAllByRole("link", { name: "Review Settings" })
      ).toHaveLength(offered);
    }
  );
});
