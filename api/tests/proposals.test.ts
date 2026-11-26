import { describe, expect, it } from "vitest";
import {
  similarityText,
  summarize,
  voteSubjects,
} from "../src/services/proposal.service";

const A = { id: "a", name: "Alpha" };
const B = { id: "b", name: "Beta" };
const C = { id: "c", name: "Gamma" };
const D = { id: "d", name: "Delta" };

// With four neighbours the places weigh 12/12, 6/12, 4/12 and 3/12, and the
// largest vote possible is 25/12, so a score is its places' twelfths over 25.
describe("voteSubjects", () => {
  it.each([
    { name: "no neighbours", neighbours: [], expected: [] },
    {
      name: "no subject carried twice",
      neighbours: [[A], [B], [C], []],
      expected: [],
    },
    {
      name: "one subject carried twice",
      neighbours: [[A], [B], [A], []],
      expected: [{ ...A, score: 16 / 25 }],
    },
    {
      name: "a subject every neighbour carries",
      neighbours: [[A], [A], [A], [A]],
      expected: [{ ...A, score: 1 }],
    },
    {
      name: "two carriers near the top before three lower down",
      neighbours: [[A], [A, B], [B], [B]],
      expected: [
        { ...A, score: 18 / 25 },
        { ...B, score: 13 / 25 },
      ],
    },
    {
      name: "the best three of four",
      neighbours: [[A, B, C], [A, D], [B, D], [C]],
      expected: [
        { ...A, score: 18 / 25 },
        { ...B, score: 16 / 25 },
        { ...C, score: 15 / 25 },
      ],
    },
    {
      name: "a subject listed twice by one neighbour",
      neighbours: [[A, A], [A], [], []],
      expected: [{ ...A, score: 18 / 25 }],
    },
    {
      name: "equal votes",
      neighbours: [[B, A], [A, B], [], []],
      expected: [
        { ...A, score: 18 / 25 },
        { ...B, score: 18 / 25 },
      ],
    },
  ])("$name", ({ neighbours, expected }) => {
    const proposed = voteSubjects(neighbours);

    expect(proposed.map(({ id, name }) => ({ id, name }))).toEqual(
      expected.map(({ id, name }) => ({ id, name }))
    );
    proposed.forEach(({ score }, i) =>
      expect(score).toBeCloseTo(expected[i].score, 12)
    );
  });
});

const hundredWords = Array(100).fill("word").join(" ");

describe("summarize", () => {
  it.each([
    { name: "an empty body", body: "", expected: "" },
    {
      name: "a body with no paragraph",
      body: "# Title\n\n```js\nconst a = 1;\n```",
      expected: "",
    },
    {
      name: "the first paragraph only",
      body: "First one,\nover two lines.\n\nSecond one.",
      expected: "First one, over two lines.",
    },
    {
      name: "headings passed over",
      body: "# Title\n\nSub\n---\n\nText.",
      expected: "Text.",
    },
    {
      name: "code blocks passed over",
      body: "```js\nconst a = 1;\n\nlet b;\n```\n\n    indented();\n\nText.",
      expected: "Text.",
    },
    {
      name: "a code block left open",
      body: "~~~\nnever closed\n\nstill code",
      expected: "",
    },
    {
      name: "math passed over",
      body: "$$\nx^2\n$$\n\nText.",
      expected: "Text.",
    },
    {
      name: "a table passed over",
      body: "| a | b |\n|---|---|\n| 1 | 2 |\n\nText.",
      expected: "Text.",
    },
    {
      name: "prose that runs into a table",
      body: "Intro line.\n| a | b |\n|---|---|\n| 1 | 2 |",
      expected: "Intro line.",
    },
    {
      name: "images passed over",
      body: "![diagram](d.png)\n\n[![badge](b.svg)](https://ci.example)\n\nText.",
      expected: "Text.",
    },
    {
      name: "callout markers passed over",
      body: ":::note\n\nInside the note.\n\n:::",
      expected: "Inside the note.",
    },
    {
      name: "link text kept",
      body: "Read [the docs](https://example.com/a_(b)) and <https://example.com>.",
      expected: "Read the docs and https://example.com.",
    },
    {
      name: "emphasis marks gone",
      body: "**Bold**, *em*, _em_, __strong__, ~~gone~~ and ***both***.",
      expected: "Bold, em, em, strong, gone and both.",
    },
    {
      name: "inline code kept as written",
      body: "Call `snake_case(*args)` or ``**raw**``.",
      expected: "Call snake_case(*args) or **raw**.",
    },
    {
      name: "marks that are not emphasis kept",
      body: "Use snake_case, 2 * 3 * 4 and \\*stars\\*.",
      expected: "Use snake_case, 2 * 3 * 4 and *stars*.",
    },
    {
      name: "quote, list and HTML marks gone",
      body: "> Quoted <b>line</b>\n> - item one\n> - [x] item two",
      expected: "Quoted line item one item two",
    },
    {
      name: "a long paragraph cut at a word boundary",
      body: Array(120).fill("word").join(" "),
      expected: hundredWords,
    },
    {
      name: "a paragraph exactly at the limit",
      body: `${"a".repeat(496)} bcd`,
      expected: `${"a".repeat(496)} bcd`,
    },
    {
      name: "one word longer than the limit",
      body: "x".repeat(600),
      expected: "x".repeat(500),
    },
  ])("$name", ({ body, expected }) => {
    expect(summarize(body)).toBe(expected);
  });
});

describe("similarityText", () => {
  it.each([
    { name: "nothing written", title: "", body: "", expected: "" },
    {
      name: "the title alone",
      title: "  Sorting  cards ",
      body: "",
      expected: "Sorting cards",
    },
    {
      name: "headings and paragraphs, without code",
      title: "Cards",
      body: "# Order\n\n```\ncode\n```\n\nSmall **first**.",
      expected: "Cards Order Small first.",
    },
    {
      name: "the body cut after 400 characters",
      title: "Cards",
      body: `${"x".repeat(1000)}\n\nlater`,
      expected: `Cards ${"x".repeat(400)}`,
    },
  ])("$name", ({ title, body, expected }) => {
    expect(similarityText(title, body)).toBe(expected);
  });
});
