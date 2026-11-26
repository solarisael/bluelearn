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

// A title's topic words, split the way the search engine splits them: on
// spaces, ignoring case and symbols.
function titleWords(title: string) {
  return new Set(
    title
      .toLowerCase()
      .split(/\s+/)
      .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
      .filter((word) => word !== "" && !TITLE_FILLER_WORDS.has(word))
  );
}

// Whether a title being typed names an existing title. `matched` lists the
// words of the existing title that the typed one matched: the search engine
// reports them with its typo tolerance; without it, they are the words both
// titles share.
export function titlesMatch(
  typed: string,
  existing: string,
  matched?: ReadonlyArray<string>
) {
  const typedWords = titleWords(typed);
  const existingWords = titleWords(existing);
  if (typedWords.size === 0 || existingWords.size === 0) return false;

  const found = matched
    ? titleWords(matched.join(" "))
    : new Set([...typedWords].filter((word) => existingWords.has(word)));

  // The typed title holds the whole existing one.
  if ([...existingWords].every((word) => found.has(word))) return true;

  // The existing title holds the whole typed one. The engine names the
  // existing title's words, not the typed ones, so the count stands in. One
  // word is too early to tell: "Search" would light up every search guide.
  return typedWords.size >= 2 && found.size >= typedWords.size;
}

// The search engine matches words in a guide's title, subjects and summary,
// so a guide that matched outside its title still takes a candidate slot.
const GUIDE_CANDIDATES = 10;

type SearchHit = { document: Record<string, unknown>; highlights?: unknown };

function titleMatchedWords(hit: SearchHit) {
  const highlights = hit.highlights as
    | Array<{ field?: string; matched_tokens?: Array<string> }>
    | undefined;
  return highlights?.find((h) => h.field === "title")?.matched_tokens ?? [];
}

// Search hits whose title matches, in search order, kept only while still
// published: the view holds published guides alone, so a stale index entry
// falls out here.
export async function publishedGuideMatches(
  supabase: DB,
  title: string,
  hits: Array<SearchHit>
): Promise<TitleMatchGuide[]> {
  const ids = hits
    .filter((hit) =>
      titlesMatch(title, String(hit.document.title), titleMatchedWords(hit))
    )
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
    searchCollections(env, {
      q: title,
      collections: [GUIDES_COLLECTION],
      page: 1,
      per_page: GUIDE_CANDIDATES,
    }),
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
