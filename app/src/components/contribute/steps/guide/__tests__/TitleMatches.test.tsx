// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { TitleMatches as Matches } from "@bluelearn/schemas";

import {
  TitleMatches,
  toggleClaim,
} from "@/components/contribute/steps/guide/TitleMatches";

vi.hoisted(() => {
  // The real API client builds its URLs from this when the module loads.
  vi.stubEnv("VITE_API_BASE", "http://api.test");
});

vi.mock("@tanstack/react-router", () => ({
  // The href the router builds, so a link reads as the user gets it.
  Link: ({
    children,
    to,
    params,
    target,
  }: {
    children: ReactNode;
    to: string;
    params: Record<string, string>;
    target?: string;
  }) => (
    <a
      href={to.replace(/\$(\w+)/g, (_, key: string) => params[key])}
      target={target}
    >
      {children}
    </a>
  ),
  useNavigate: () => () => Promise.resolve(),
  useSearch: ({ select }: { select: (search: object) => unknown }) =>
    select({}),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
  },
}));

type Question = { title: string | null; answer: (res: Response) => void };

const questions: Array<Question> = [];

const binarySearch: Matches = {
  guides: [
    {
      slug: "binary-search",
      variant_slug: "original",
      title: "Binary Search",
      summary: "Halve the range each step.",
    },
  ],
  requests: [],
};

const loopInvariants: Matches = {
  guides: [],
  requests: [
    {
      id: "5d1c3b7e-6f0a-4c2e-9a51-3f4b2c1d0e9f",
      title: "Loop invariants",
      summary: "Reason about each iteration.",
      objective_slug: "algorithms-from-scratch",
      objective_title: "Algorithms from scratch",
    },
  ],
};

// Lets an answer travel through the client and into the line.
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

const waitOut = (ms = 400) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  questions.length = 0;
  vi.stubGlobal(
    "fetch",
    (url: string) =>
      new Promise<Response>((resolve) => {
        questions.push({
          title: new URL(url).searchParams.get("title"),
          answer: resolve,
        });
      })
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TitleMatches", () => {
  it("asks 400 ms after the last keystroke, and only from four characters", async () => {
    const { rerender } = render(<TitleMatches title=" Bin " canClaim />);
    await waitOut(1000);
    expect(questions).toHaveLength(0);

    rerender(<TitleMatches title="Bina" canClaim />);
    await waitOut(399);
    rerender(<TitleMatches title="Binar" canClaim />);
    await waitOut(399);
    expect(questions).toHaveLength(0);

    await waitOut(1);
    expect(questions.map((question) => question.title)).toEqual(["Binar"]);
  });

  it("hides an answer once the title changes, and stays empty while it waits, when it fails and when nothing matches", async () => {
    const { container, rerender } = render(
      <TitleMatches title="Binary Search" canClaim />
    );
    await waitOut();
    questions[0].answer(Response.json(binarySearch));
    await settle();
    expect(container.textContent).toContain("Binary Search");

    rerender(<TitleMatches title="Binary Search Trees" canClaim />);
    expect(container.innerHTML).toBe("");
    await waitOut();
    expect(questions).toHaveLength(2);
    expect(container.innerHTML).toBe("");

    questions[1].answer(
      Response.json({ error: "Search failed" }, { status: 500 })
    );
    await settle();
    expect(container.innerHTML).toBe("");

    rerender(<TitleMatches title="Loop invariants" canClaim />);
    await waitOut();
    questions[2].answer(Response.json({ guides: [], requests: [] }));
    await settle();
    expect(container.innerHTML).toBe("");

    rerender(<TitleMatches title="Binary Search" canClaim />);
    await waitOut();
    questions[3].answer(Response.json(binarySearch));
    await settle();
    const line = container.querySelector("[aria-live]");
    expect(line?.getAttribute("aria-live")).toBe("polite");
    expect(line?.textContent).toContain("Binary Search");
  });

  it("keeps the answer for the current title when an older one arrives late", async () => {
    const { rerender } = render(
      <TitleMatches title="Binary Search" canClaim />
    );
    await waitOut();
    rerender(<TitleMatches title="Loop invariants" canClaim />);
    await waitOut();
    expect(questions.map((question) => question.title)).toEqual([
      "Binary Search",
      "Loop invariants",
    ]);

    questions[1].answer(Response.json(loopInvariants));
    await settle();
    questions[0].answer(Response.json(binarySearch));
    await settle();

    expect(screen.getByText("Loop invariants")).toBeTruthy();
    expect(screen.queryByText("Binary Search")).toBeNull();

    rerender(<TitleMatches title="Binary Search" canClaim />);
    await waitOut();
    questions[2].answer(Response.json(binarySearch));
    await settle();

    expect(screen.getByText("Binary Search")).toBeTruthy();
    expect(screen.queryByText("Loop invariants")).toBeNull();
  });

  it("opens a guide in a new tab and its edit page in this one", async () => {
    render(<TitleMatches title="Binary Search" canClaim />);
    await waitOut();
    questions[0].answer(Response.json(binarySearch));
    await settle();

    const read = screen.getByRole("link", { name: /^Binary Search/ });
    expect(read.getAttribute("href")).toBe("/guides/binary-search");
    expect(read.getAttribute("target")).toBe("_blank");
    expect(read.textContent).toContain("(opens in a new tab)");

    const improve = screen.getByRole("link", { name: "Improve it" });
    expect(improve.getAttribute("href")).toBe(
      "/guides/binary-search/original/edit"
    );
    expect(improve.getAttribute("target")).toBeNull();
  });

  it("names a guide someone asked for, and offers to write it only before the first save", async () => {
    const { container, rerender } = render(
      <TitleMatches title="Loop invariants" canClaim />
    );
    await waitOut();
    questions[0].answer(Response.json(loopInvariants));
    await settle();

    expect(container.textContent).toMatch(/Guide someone asked for/);
    expect(container.textContent).toMatch(/for Algorithms from scratch/);
    expect(container.textContent).not.toMatch(/\btodos?\b|\bvariants?\b/i);
    const claim = screen.getByRole("button", { name: "Write it for them" });
    expect(claim.getAttribute("aria-pressed")).toBe("false");

    rerender(<TitleMatches title="Loop invariants" canClaim={false} />);
    expect(screen.getByText("Loop invariants")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("never takes the focus from the title", async () => {
    render(
      <>
        <input aria-label="Title" autoFocus />
        <TitleMatches title="Binary Search" canClaim />
      </>
    );
    const title = screen.getByLabelText("Title");
    expect(document.activeElement).toBe(title);

    await waitOut();
    questions[0].answer(Response.json(binarySearch));
    await settle();

    expect(screen.getByRole("link", { name: "Improve it" })).toBeTruthy();
    expect(document.activeElement).toBe(title);
  });
});

describe("toggleClaim", () => {
  it.each([
    [undefined, "a", "a"],
    ["a", "a", undefined],
    ["a,b", "c", "a,b,c"],
    ["a,b,c", "b", "a,c"],
  ])("turns %s with %s into %s", (todos, id, next) => {
    expect(toggleClaim(todos, id)).toBe(next);
  });
});
