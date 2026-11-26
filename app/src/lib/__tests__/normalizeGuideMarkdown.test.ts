import { describe, expect, it } from "vitest";
import { normalizeGuideMarkdown } from "../normalizeGuideMarkdown";

describe("normalizeGuideMarkdown", () => {
  it("collapses a run of blank lines between blocks to one blank line", () => {
    expect(normalizeGuideMarkdown("A\n\n\n\nB")).toBe("A\n\nB");
    expect(normalizeGuideMarkdown("A\n\n\nB\n\n\n\n\n\n## C")).toBe(
      "A\n\nB\n\n## C"
    );
  });

  it("leaves a single blank line and a soft line break as they are", () => {
    expect(normalizeGuideMarkdown("A\n\nB")).toBe("A\n\nB");
    expect(normalizeGuideMarkdown("A\nB")).toBe("A\nB");
  });

  it("treats lines of spaces or tabs as blank", () => {
    expect(normalizeGuideMarkdown("A\n  \n\t\n\nB")).toBe("A\n\nB");
  });

  it("drops blank lines before the first block and after the last", () => {
    expect(normalizeGuideMarkdown("\n\n\nA\n\nB\n\n\n")).toBe("A\n\nB");
    expect(normalizeGuideMarkdown("\n \n")).toBe("");
  });

  it("reads Windows line endings as newlines", () => {
    expect(normalizeGuideMarkdown("A\r\n\r\n\r\n\r\nB\r\n")).toBe("A\n\nB");
  });

  it("keeps blank lines inside fenced code and math byte for byte", () => {
    const code = "```js\nconst a = 1;\n\n\n\nconst b = 2;\n```";
    const tildes = "~~~\nx\n\n\n\ny\n~~~";
    const math = "$$\na\n\n\n\nb\n$$";
    const indentedInList = "- item\n\n  ```py\n  a\n\n\n\n  b\n  ```";

    for (const block of [code, tildes, math, indentedInList]) {
      expect(normalizeGuideMarkdown(`Intro\n\n\n\n${block}\n\n\n\nEnd`)).toBe(
        `Intro\n\n${block}\n\nEnd`
      );
    }
  });

  it("collapses again once a fence has closed", () => {
    expect(
      normalizeGuideMarkdown(
        "```\ncode\n\n\n```\nA\n\n\n\nB\n\n\n\n```\nx\n```"
      )
    ).toBe("```\ncode\n\n\n```\nA\n\nB\n\n```\nx\n```");
  });

  it("does not close a fence on a shorter or deeper marker", () => {
    const shorter = "````\na\n```\n\n\n\nb\n````";
    const deeper = "```\na\n    ```\n\n\n\nb\n```";
    expect(normalizeGuideMarkdown(shorter)).toBe(shorter);
    expect(normalizeGuideMarkdown(deeper)).toBe(deeper);
  });

  it("does not open a fence on inline code or inline math", () => {
    expect(normalizeGuideMarkdown("```a``` b\n\n\n\nC")).toBe("```a``` b\n\nC");
    expect(normalizeGuideMarkdown("$$x$$\n\n\n\nC")).toBe("$$x$$\n\nC");
  });

  it("keeps the trailing lines of a fence that never closes", () => {
    const open = "```\nunclosed\n\n\n\n";
    expect(normalizeGuideMarkdown(open)).toBe(open);
  });

  it("gives the same text when applied twice", () => {
    const inputs = [
      "\n\nA\n\n\n\nB\n\n",
      "A\r\n\r\n\r\nB",
      "```\na\n\n\n\nb\n```\n\n\n\nC\n  \n\n",
      "$$\nx\n\n\n$$\n\n\n\n- a\n\n\n\n- b",
      "```\nunclosed\n\n\n",
      "",
    ];
    for (const input of inputs) {
      const once = normalizeGuideMarkdown(input);
      expect(normalizeGuideMarkdown(once)).toBe(once);
    }
  });
});
