import type { SupabaseClient } from "@supabase/supabase-js";
import {
  TITLE_MATCH_LIMIT,
  TITLE_MATCH_MIN_LENGTH,
  type TitleMatchGuide,
  type TitleMatchRequest,
  type TitleMatches,
} from "@bluelearn/schemas";
import type { Database } from "../database.types";
import { ServiceError } from "../lib/service-error";
import type { Bindings } from "../types";
import { GUIDES_COLLECTION, searchCollections } from "./search.service";
import { listOpenTodos } from "./todo.service";

type DB = SupabaseClient<Database>;

// Words that say nothing about a topic: "How to bake bread" is about baking
// bread, and shares nothing with "Introduction to Machine Learning".
const TITLE_FILLER_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "with",
  "how",
  "what",
  "why",
  "is",
  "are",
]);

// A title's words in order, split the way the search engine splits them: on
// spaces, ignoring case and symbols.
function titleWords(title: string) {
  return title
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word !== "");
}

function topicWords(words: Array<string>) {
  return new Set(words.filter((word) => !TITLE_FILLER_WORDS.has(word)));
}

// Typing slips between two words: a letter added, dropped, changed, or two
// neighbours swapped each count as one, as the search engine counts them.
function slips(a: string, b: string) {
  const s = Array.from(a);
  const t = Array.from(b);
  const rows = [Array.from({ length: t.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= s.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= t.length; j++) {
      const change = s[i - 1] === t[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + change
      );
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1])
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[s.length][t.length];
}

// The search engine's own allowance: one slip from 4 letters, two from 7.
function allowedSlips(word: string) {
  const length = Array.from(word).length;
  if (length >= 7) return 2;
  if (length >= 4) return 1;
  return 0;
}

// Whether a typed word names an existing word. The last typed word may still
// be in progress, so from 3 letters it also names the words it begins.
function wordMatches(typed: string, existing: string, isLast: boolean) {
  if (typed === existing) return true;
  if (isLast && Array.from(typed).length >= 3 && existing.startsWith(typed))
    return true;
  return slips(typed, existing) <= allowedSlips(typed);
}

// Whether a title being typed names an existing title, decided word by word.
export function titlesMatch(typed: string, existing: string) {
  const typedInOrder = titleWords(typed);
  const lastTyped = typedInOrder.at(-1);
  const typedWords = topicWords(typedInOrder);
  const existingWords = topicWords(titleWords(existing));
  if (typedWords.size === 0 || existingWords.size === 0) return false;

  const names = (typedWord: string, existingWord: string) =>
    wordMatches(typedWord, existingWord, typedWord === lastTyped);

  // The typed title holds the whole existing one.
  if (
    [...existingWords].every((existingWord) =>
      [...typedWords].some((typedWord) => names(typedWord, existingWord))
    )
  )
    return true;

  // The existing title holds the whole typed one. One word is too early to
  // tell: "Search" would light up every search guide.
  return (
    typedWords.size >= 2 &&
    [...typedWords].every((typedWord) =>
      [...existingWords].some((existingWord) => names(typedWord, existingWord))
    )
  );
}

// The search engine is asked about guide titles alone; the rule above still
// decides, since the engine drops words it cannot place.
const GUIDE_CANDIDATES = 10;

// One search hit, inferred rather than redeclared so it cannot drift from
// what searchCollections answers.
type SearchHit = NonNullable<
  Awaited<ReturnType<typeof searchCollections>>[string]["hits"]
>[number];

// Search hits whose title matches, in search order, kept only while still
// published: the view holds published guides alone, so a stale index entry
// falls out here.
export async function publishedGuideMatches(
  supabase: DB,
  title: string,
  hits: Array<SearchHit>
): Promise<TitleMatchGuide[]> {
  const ids = hits
    .filter((hit) => titlesMatch(title, String(hit.document.title)))
    .map((hit) => String(hit.document.id));
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("published_guides")
    .select("id, base_slug, guide_slug, title, summary")
    .in("id", ids);

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load matching guides", 500);
  }

  const published = new Map((data ?? []).map((row) => [row.id, row]));
  return ids
    .flatMap((id) => {
      const row = published.get(id);
      return row
        ? [
            {
              slug: row.base_slug!,
              variant_slug: row.guide_slug!,
              title: row.title!,
              summary: row.summary,
            },
          ]
        : [];
    })
    .slice(0, TITLE_MATCH_LIMIT);
}

// Open requests whose title matches, oldest first. Requests are in no search
// index, so every open request is read and matched here; once they number in
// the thousands, this match belongs in SQL.
export async function findRequestMatches(
  supabase: DB,
  title: string
): Promise<TitleMatchRequest[]> {
  const todos = await listOpenTodos(supabase);

  return todos
    .filter((todo) => titlesMatch(title, todo.title))
    .sort(
      (a, b) =>
        a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
    )
    .slice(0, TITLE_MATCH_LIMIT)
    .map((todo) => ({
      id: todo.id,
      title: todo.title,
      summary: todo.summary,
      objective_slug: todo.objective_slug,
      objective_title: todo.objective_title,
    }));
}

export async function findTitleMatches(
  env: Bindings,
  supabase: DB,
  title: string
): Promise<TitleMatches> {
  if (title.length < TITLE_MATCH_MIN_LENGTH)
    return { guides: [], requests: [] };

  const [search, requests] = await Promise.all([
    searchCollections(
      env,
      {
        q: title,
        collections: [GUIDES_COLLECTION],
        page: 1,
        per_page: GUIDE_CANDIDATES,
      },
      { queryBy: "title" }
    ),
    findRequestMatches(supabase, title),
  ]);

  return {
    guides: await publishedGuideMatches(
      supabase,
      title,
      search[GUIDES_COLLECTION].hits ?? []
    ),
    requests,
  };
}
