import type { GuideReference, Walkthrough } from "@bluelearn/schemas";

// deeper: a guide one of her choices needs itself, drawn dimmed.
// missing: a guide she asked for that does not exist yet.
export type GuidePlaceRole = "deeper" | "readFirst" | "missing" | "target";

// Her guide and the missing guides have no slug yet. A slug never holds an
// underscore, so these keys cannot meet the slug of a chosen guide.
export const TARGET_KEY = "your_guide";
const missingKey = (index: number) => `missing_${index}`;

type GuidePlaceInput = {
  title: string;
  readFirst: Array<GuideReference>;
  missing: Array<{ title: string }>;
  // What each chosen guide needs itself, by its slug. A guide still loading,
  // or whose load failed, has no entry and stands without that level.
  needs: ReadonlyMap<string, Array<GuideReference>>;
};

// The shape the shared walkthrough renderer draws, keyed by slug like it.
export function buildGuidePlaceGraph({
  title,
  readFirst,
  missing,
  needs,
}: GuidePlaceInput) {
  const nodes: Walkthrough["nodes"] = [];
  const edges: Walkthrough["edges"] = [];
  const roles = new Map<string, GuidePlaceRole>();

  const addCard = (
    key: string,
    cardTitle: string,
    level: number,
    role: GuidePlaceRole
  ) => {
    roles.set(key, role);
    nodes.push({
      id: key,
      slug: key,
      title: cardTitle,
      summary: null,
      level,
      duration_minutes: 0,
      tags: [],
    });
  };

  const chosen = new Set(readFirst.map((guide) => guide.slug));
  for (const guide of readFirst) {
    for (const need of needs.get(guide.slug) ?? []) {
      // A guide she chose herself keeps its one card and its own arrow into
      // her guide. The renderer drops an arrow that a longer path already
      // implies, so a link between two of her choices would erase that one.
      if (chosen.has(need.slug)) continue;

      if (!roles.has(need.slug)) addCard(need.slug, need.title, 0, "deeper");
      edges.push({ from_id: need.slug, to_id: guide.slug });
    }
  }

  for (const guide of readFirst) {
    addCard(guide.slug, guide.title, 1, "readFirst");
    edges.push({ from_id: guide.slug, to_id: TARGET_KEY });
  }

  missing.forEach((guide, index) => {
    addCard(missingKey(index), guide.title, 1, "missing");
    edges.push({ from_id: missingKey(index), to_id: TARGET_KEY });
  });

  addCard(TARGET_KEY, title.trim() || "Your guide", 2, "target");

  return { walkthrough: { nodes, edges }, roles };
}
