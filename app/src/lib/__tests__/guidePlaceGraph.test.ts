import { describe, expect, it } from "vitest";

import type { GuideReference } from "@bluelearn/schemas";
import { buildGuidePlaceGraph } from "@/lib/guidePlaceGraph";

const limits: GuideReference = { slug: "limits", title: "Limits" };
const vectors: GuideReference = { slug: "vectors", title: "Vectors" };
const algebra: GuideReference = { slug: "algebra", title: "Algebra" };
const sets: GuideReference = { slug: "sets", title: "Sets" };

type Input = Parameters<typeof buildGuidePlaceGraph>[0];

// Each card as its role, title and level; each arrow by the titles at its ends.
const picture = (input: Input) => {
  const { walkthrough, roles } = buildGuidePlaceGraph(input);
  const titles = new Map(
    walkthrough.nodes.map((node) => [node.id, node.title])
  );

  return {
    cards: walkthrough.nodes.map(
      (node) => `${roles.get(node.id)} ${node.title} @${node.level}`
    ),
    arrows: walkthrough.edges.map(
      (edge) => `${titles.get(edge.from_id)} -> ${titles.get(edge.to_id)}`
    ),
  };
};

const place = (fields: Partial<Input>): Input => ({
  title: "Derivatives",
  readFirst: [],
  missing: [],
  needs: new Map(),
  ...fields,
});

describe("buildGuidePlaceGraph", () => {
  it.each<{
    name: string;
    input: Input;
    cards: Array<string>;
    arrows: Array<string>;
  }>([
    {
      name: "no guide to read first: her guide stands alone",
      input: place({}),
      cards: ["target Derivatives @2"],
      arrows: [],
    },
    {
      name: "no title yet: her guide is called Your guide",
      input: place({ title: "  ", readFirst: [limits] }),
      cards: ["readFirst Limits @1", "target Your guide @2"],
      arrows: ["Limits -> Your guide"],
    },
    {
      name: "one guide to read first",
      input: place({ readFirst: [limits] }),
      cards: ["readFirst Limits @1", "target Derivatives @2"],
      arrows: ["Limits -> Derivatives"],
    },
    {
      name: "three guides to read first, in the order she chose them",
      input: place({ readFirst: [limits, vectors, algebra] }),
      cards: [
        "readFirst Limits @1",
        "readFirst Vectors @1",
        "readFirst Algebra @1",
        "target Derivatives @2",
      ],
      arrows: [
        "Limits -> Derivatives",
        "Vectors -> Derivatives",
        "Algebra -> Derivatives",
      ],
    },
    {
      name: "a guide she chose that another choice needs stays one card with its own arrow",
      input: place({
        readFirst: [limits, algebra],
        needs: new Map([["limits", [algebra, sets]]]),
      }),
      cards: [
        "deeper Sets @0",
        "readFirst Limits @1",
        "readFirst Algebra @1",
        "target Derivatives @2",
      ],
      arrows: [
        "Sets -> Limits",
        "Limits -> Derivatives",
        "Algebra -> Derivatives",
      ],
    },
    {
      name: "a guide two choices need is one card with an arrow into each",
      input: place({
        readFirst: [limits, vectors],
        needs: new Map([
          ["limits", [algebra]],
          ["vectors", [algebra]],
        ]),
      }),
      cards: [
        "deeper Algebra @0",
        "readFirst Limits @1",
        "readFirst Vectors @1",
        "target Derivatives @2",
      ],
      arrows: [
        "Algebra -> Limits",
        "Algebra -> Vectors",
        "Limits -> Derivatives",
        "Vectors -> Derivatives",
      ],
    },
    {
      name: "a missing guide stands on the read-first level",
      input: place({
        readFirst: [limits],
        missing: [{ title: "Epsilon proofs" }],
      }),
      cards: [
        "readFirst Limits @1",
        "missing Epsilon proofs @1",
        "target Derivatives @2",
      ],
      arrows: ["Limits -> Derivatives", "Epsilon proofs -> Derivatives"],
    },
    {
      name: "a failed deeper load leaves only that guide without its level",
      input: place({
        readFirst: [limits, vectors],
        needs: new Map([["limits", [sets]]]),
      }),
      cards: [
        "deeper Sets @0",
        "readFirst Limits @1",
        "readFirst Vectors @1",
        "target Derivatives @2",
      ],
      arrows: [
        "Sets -> Limits",
        "Limits -> Derivatives",
        "Vectors -> Derivatives",
      ],
    },
  ])("$name", ({ input, cards, arrows }) => {
    expect(picture(input)).toEqual({ cards, arrows });
  });

  it("gives every card its own key, even beside slugs that read like hers or a missing guide's", () => {
    const { walkthrough } = buildGuidePlaceGraph(
      place({
        readFirst: [
          { slug: "your-guide", title: "Your Guide" },
          { slug: "missing-0", title: "Missing 0" },
        ],
        missing: [{ title: "Epsilon proofs" }, { title: "Delta proofs" }],
      })
    );
    const keys = walkthrough.nodes.map((node) => node.id);

    expect(keys).toHaveLength(5);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
