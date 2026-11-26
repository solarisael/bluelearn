import type { SupabaseClient } from "@supabase/supabase-js";
import {
  guideSummarySchema,
  MAX_PROPOSED_SUBJECTS,
  type GuideListItem,
  type GuideProposals,
  type GuideProposalsInput,
  type ProposedSubject,
} from "@bluelearn/schemas";
import type { Database } from "../database.types";
import type { Bindings } from "../types";
import { findSimilarGuides, SIMILAR_GUIDES } from "./search.service";

type DB = SupabaseClient<Database>;
type Subject = { id: string; name: string };

const MIN_CARRIERS = 2;
// A weaker guess is worse than none: the writer learns to ignore the row.
const MIN_SCORE = 0.25;
// How much of the body joins the title in the text compared against the
// published guides.
const SIMILARITY_BODY_CHARS = 400;
const SUMMARY_LIMIT = guideSummarySchema.maxLength ?? Infinity;

// Each similar guide votes for the subjects it carries, weighted 1 / (place
// + 1). Only subjects carried by two guides or more are proposed. A score is
// the vote divided by the largest vote possible: the one a subject carried by
// every guide asked for would get. Fewer guides found mean less certainty, so
// they do not shrink the divisor.
const LARGEST_VOTE = Array.from(
  { length: SIMILAR_GUIDES },
  (_, place) => 1 / (place + 1)
).reduce((sum, weight) => sum + weight, 0);

export function voteSubjects(neighbours: Subject[][]): ProposedSubject[] {
  const votes = new Map<string, Subject & { raw: number; carriers: number }>();
  neighbours.forEach((subjects, place) => {
    const weight = 1 / (place + 1);
    for (const subject of new Map(subjects.map((s) => [s.id, s])).values()) {
      const vote = votes.get(subject.id) ?? { ...subject, raw: 0, carriers: 0 };
      vote.raw += weight;
      vote.carriers += 1;
      votes.set(subject.id, vote);
    }
  });
  return [...votes.values()]
    .filter((vote) => vote.carriers >= MIN_CARRIERS)
    .map(({ id, name, raw }) => ({ id, name, score: raw / LARGEST_VOTE }))
    .filter((subject) => subject.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, MAX_PROPOSED_SUBJECTS);
}

// Markdown is read line by line, with only as much of CommonMark/GFM as it
// takes to tell prose from headings, code, math, tables and callout markers.
type Block = { kind: "heading" | "paragraph" | "other"; lines: string[] };

const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,}|\${2,}(?=[^$]*$))/;
const ATX_HEADING = /^ {0,3}#{1,6}(?=\s|$)/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)\s*$/;
const THEMATIC_BREAK = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const CALLOUT_MARKER = /^ {0,3}:{2,}/;
const INDENTED_CODE = /^(?: {4}|\t)/;
// One row of dashes and colons per cell, split by pipes. Every whitespace run
// has one place to go, so a long one cannot be tried in every split.
const TABLE_DELIMITER = /^ {0,3}\|?\s*:?-+:?(?:\s*\|\s*:?-+:?)*\s*(?:\|\s*)?$/;
// Controls and direction overrides would reach the summary unseen. Whitespace
// controls stay; they become spaces below. The two private-use characters are
// the placeholders plainText parks text behind.
const HIDDEN_CHARS = /(?!\s)\p{Cc}|[\u202A-\u202E\u2066-\u2069\uE000\uE001]/gu;

function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [];
  let lines: string[] = [];
  let fence = "";
  const end = (kind: Block["kind"] = "paragraph") => {
    if (lines.length > 0) blocks.push({ kind, lines });
    lines = [];
  };
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (fence) {
      // Closed by a line of the fence's own mark, at least as long.
      if (trimmed.startsWith(fence) && !trimmed.replaceAll(fence[0], ""))
        fence = "";
      continue;
    }
    const opening = FENCE.exec(line);
    if (opening) {
      end();
      fence = opening[1];
    } else if (!trimmed || THEMATIC_BREAK.test(line)) {
      // "---" under prose lines makes them a heading; alone it is a break.
      if (lines.length === 0 || !SETEXT_UNDERLINE.test(line)) end();
      else end("heading");
    } else if (ATX_HEADING.test(line)) {
      end();
      lines.push(line.replace(/^\s*#+/, "").replace(/\s#+\s*$/, ""));
      end("heading");
    } else if (lines.length > 0 && SETEXT_UNDERLINE.test(line)) {
      end("heading");
    } else if (CALLOUT_MARKER.test(line)) {
      end();
    } else {
      lines.push(line);
    }
  }
  end();
  return blocks.map(markIndentedCodeAndTables);
}

// An indented block is code. A table may follow prose lines directly; its
// header row (the line above the delimiter row) ends the prose.
function markIndentedCodeAndTables(block: Block): Block {
  if (block.kind !== "paragraph") return block;
  if (INDENTED_CODE.test(block.lines[0])) return { ...block, kind: "other" };
  const delimiter = block.lines.findIndex(
    (line, i) =>
      i > 0 &&
      line.includes("|") &&
      block.lines[i - 1].includes("|") &&
      TABLE_DELIMITER.test(line)
  );
  if (delimiter === -1) return block;
  const prose = block.lines.slice(0, delimiter - 1);
  return prose.length > 0
    ? { kind: "paragraph", lines: prose }
    : { ...block, kind: "other" };
}

// Every pattern below stops at its own opening character, so a body of any
// shape is read in linear time.
function plainText(lines: string[]): string {
  // Code, escaped marks and bare links are parked behind private-use
  // placeholders, so the rules after them cannot touch their text.
  const kept: string[] = [];
  const keep = (text: string) => `\uE000${kept.push(text) - 1}\uE001`;
  let text = lines
    .map((line) =>
      line
        .replace(HIDDEN_CHARS, "")
        .replace(/^\s*(?:>\s?)+/, "")
        .replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, "")
        .replace(/\\$/, "")
    )
    .join(" ")
    .replace(/(?<!`)(`+)(?!`)([^`]+)\1(?!`)/g, (_, _fence, code: string) =>
      keep(code.trim())
    )
    .replace(/\\([!-/:-@[-`{-~])/g, (_, char: string) => keep(char))
    .replace(/!\[[^[\]]*\](?:\((?:[^()]|\([^()]*\))*\)|\[[^[\]]*\])?/g, "")
    .replace(/<((?:https?|mailto):[^<>\s]+)>/g, (_, url: string) => keep(url))
    .replace(/\[([^[\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^[\]]*\])/g, "$1")
    .replace(/<!--[^<>]*-->|<\/?[A-Za-z][^<>]*>/g, "");
  // Twice, so one mark nested in another goes too.
  for (let pass = 0; pass < 2; pass++) {
    text = text
      .replace(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*/g, "$1")
      .replace(/(?<!\w)__([^_\s](?:[^_]*[^_\s])?)__(?!\w)/g, "$1")
      .replace(/\*([^*\s](?:[^*]*[^*\s])?)\*/g, "$1")
      .replace(/(?<!\w)_([^_\s](?:[^_]*[^_\s])?)_(?!\w)/g, "$1")
      .replace(/~~([^~\s](?:[^~]*[^~\s])?)~~/g, "$1");
  }
  return text
    .replace(/\uE000(\d+)\uE001/g, (_, i: string) => kept[Number(i)])
    .replace(/\s+/g, " ")
    .trim();
}

// The first paragraph of the body as plain text, cut at a word boundary to
// fit a guide summary. Headings, code, math, tables, image-only paragraphs and
// callout markers are passed over.
export function summarize(body: string): string {
  for (const block of blocksOf(body)) {
    if (block.kind !== "paragraph") continue;
    const text = plainText(block.lines);
    if (!text) continue;
    if (text.length <= SUMMARY_LIMIT) return text;
    const space = text.lastIndexOf(" ", SUMMARY_LIMIT);
    return text.slice(0, space > 0 ? space : SUMMARY_LIMIT);
  }
  return "";
}

// The text compared against the published guides: the title, then the first
// characters of the body's headings and paragraphs as plain text.
export function similarityText(title: string, body: string): string {
  let prose = "";
  for (const block of blocksOf(body)) {
    if (prose.length >= SIMILARITY_BODY_CHARS) break;
    if (block.kind !== "other")
      prose = `${prose} ${plainText(block.lines)}`.trim();
  }
  return `${title} ${prose.slice(0, SIMILARITY_BODY_CHARS)}`
    .replace(/\s+/g, " ")
    .trim();
}

function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error
    ? `${error.message} (${error.cause.message})`
    : error.message;
}

// Asks for similar guides with the hybrid query, then with keywords only.
// Each fall is logged with its reason; null when both fail.
async function askHybridThenKeyword(env: Bindings, text: string) {
  try {
    const guides = await findSimilarGuides(env, text, "hybrid");
    return { engine: "hybrid" as const, guides };
  } catch (error) {
    console.error(
      `Guide proposals: hybrid search failed, asking with keywords only: ${reasonOf(error)}`
    );
  }
  try {
    const guides = await findSimilarGuides(env, text, "keyword");
    return { engine: "keyword" as const, guides };
  } catch (error) {
    console.error(
      `Guide proposals: keyword search failed too, proposing no subjects: ${reasonOf(error)}`
    );
    return null;
  }
}

// The index keeps a guide's subjects by slug and name; their ids come from
// the database, which also drops every subject that is not published.
async function voteOnPublishedSubjects(supabase: DB, guides: GuideListItem[]) {
  const slugs = [...new Set(guides.flatMap((g) => g.tags.map((t) => t.slug)))];
  if (slugs.length === 0) return [];

  const { data, error } = await supabase
    .from("subjects")
    .select("id, slug, name")
    .in("slug", slugs)
    .eq("status", "published");
  if (error) {
    console.error(
      `Guide proposals: subject lookup failed, proposing no subjects: ${error.message}`
    );
    return [];
  }
  const bySlug = new Map(data.map(({ slug, ...subject }) => [slug, subject]));
  return voteSubjects(
    guides.map((guide) => guide.tags.flatMap((t) => bySlug.get(t.slug) ?? []))
  );
}

// Subjects and a summary for a guide in progress. Never fails on the search
// engine: a fall shrinks the answer instead (see askHybridThenKeyword).
export async function proposeGuideDetails(
  env: Bindings,
  supabase: DB,
  { title, body }: GuideProposalsInput
): Promise<GuideProposals> {
  const summary = summarize(body);
  const text = similarityText(title, body);
  const found = text ? await askHybridThenKeyword(env, text) : null;
  if (!found) return { subjects: [], summary, engine: "none" };

  const subjects = await voteOnPublishedSubjects(supabase, found.guides);
  return { subjects, summary, engine: found.engine };
}
