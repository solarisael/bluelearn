// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ReaderGuide } from "@/components/GuideReader";
import { GuideReader } from "@/components/GuideReader";

afterEach(cleanup);

function renderBody(body: string): HTMLElement {
  const guide: ReaderGuide = {
    slug: "line-breaks",
    variant_slug: null,
    title: "Line breaks",
    author: "writer",
    summary: null,
    body,
    duration_minutes: 5,
    created_at: "2026-01-01T00:00:00Z",
    prerequisites: [],
    requests: [],
    disclaimers: [],
    tags: [],
  };
  const { container } = render(<GuideReader guide={guide} />);
  return container.querySelector("article") as HTMLElement;
}

describe("GuideReader body", () => {
  it("shows a soft line break as a line break, in a paragraph and in a list item", () => {
    const article = renderBody("Line one\nline two\n\n* Item one\n  item two");

    for (const block of [
      article.querySelector("p"),
      article.querySelector("li"),
    ]) {
      expect(block?.querySelectorAll("br")).toHaveLength(1);
    }
    expect(article.querySelector("p")?.textContent).toBe("Line one\nline two");
  });

  it("keeps a blank line as a paragraph break, with no line break", () => {
    const article = renderBody("Line one\n\nline two");

    expect(
      [...article.querySelectorAll("p")].map((p) => p.textContent)
    ).toEqual(["Line one", "line two"]);
    expect(article.querySelectorAll("br")).toHaveLength(0);
  });

  it("adds no line break between nested blocks or inside a code block", () => {
    const article = renderBody(
      "* One\n  * Inner\n\n* Loose\n\n```js\nconst a = 1;\nconst b = 2;\n```"
    );

    expect(article.querySelectorAll("br")).toHaveLength(0);
    expect(article.querySelector("pre code")?.textContent).toBe(
      "const a = 1;\nconst b = 2;"
    );
  });
});
