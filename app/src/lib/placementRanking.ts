import type { GuideListItem } from "@bluelearn/schemas";

// Words that name no topic in any guide. Words common only in this corpus
// ("learn", "guide") are weighed down by the corpus itself (inverseFrequency).
const COMMON_WORDS: ReadonlySet<string> = new Set([
  "a",
  "about",
  "above",
  "after",
  "again",
  "all",
  "also",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "doing",
  "down",
  "during",
  "each",
  "even",
  "every",
  "few",
  "first",
  "for",
  "from",
  "further",
  "get",
  "gets",
  "go",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "hers",
  "him",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "let",
  "like",
  "make",
  "many",
  "may",
  "me",
  "more",
  "most",
  "much",
  "must",
  "my",
  "new",
  "no",
  "nor",
  "not",
  "now",
  "of",
  "off",
  "on",
  "once",
  "one",
  "only",
  "or",
  "other",
  "our",
  "out",
  "over",
  "own",
  "same",
  "she",
  "should",
  "so",
  "some",
  "such",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "to",
  "too",
  "under",
  "until",
  "up",
  "use",
  "used",
  "using",
  "very",
  "was",
  "way",
  "we",
  "well",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
]);

// Each place a word can stand, and how much one occurrence there says about
// the text. The body is read whole: a word in its last line counts the same
// as one in its first.
const DRAFT_WEIGHTS = { title: 3, summary: 2, body: 1 } as const;
const DOCUMENT_WEIGHTS = { title: 3, tags: 2, summary: 1 } as const;

// BM25 saturation: the tenth repeat of a word adds far less than the first.
const SATURATION = 1.2;
// How strongly a long summary's words are discounted against the average.
const LENGTH_DISCOUNT = 0.75;
// A word in more than half of the published guides names no topic here. The
// share means nothing in a corpus too small to judge it; below this size only
// COMMON_WORDS are left out.
const COMMON_SHARE_MIN_GUIDES = 10;

export type DraftText = { title: string; summary: string; body: string };

export type Document = {
  title: string;
  tags: ReadonlyArray<string>;
  summary: string;
};

export type Corpus = {
  size: number;
  frequency: ReadonlyMap<string, number>;
  summaryLength: number;
};

// A weighed word of the draft, with the spellings a search can match it by.
export type DraftTerm = { term: string; weight: number; forms: Array<string> };

// enough: folds English plurals only ("trees" is "tree", "class" keeps its s);
// use a real stemmer when guides in other languages are ranked.
function fold(word: string) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (
    word.length > 3 &&
    word.endsWith("s") &&
    !word.endsWith("ss") &&
    !word.endsWith("us")
  )
    return word.slice(0, -1);
  return word;
}

// The topic words of a text in order, each with the spelling it was written in.
function words(text: string) {
  const found: Array<{ term: string; form: string }> = [];

  for (const match of text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const form = match[0];
    const term = fold(form);

    if (form.length < 2 || COMMON_WORDS.has(form) || COMMON_WORDS.has(term))
      continue;

    found.push({ term, form });
  }

  return found;
}

function counts(text: string) {
  const counted = new Map<string, number>();

  for (const { term } of words(text))
    counted.set(term, (counted.get(term) ?? 0) + 1);

  return counted;
}

function saturate(frequency: number) {
  return (frequency * (SATURATION + 1)) / (frequency + SATURATION);
}

export function guideDocument(guide: GuideListItem): Document {
  return {
    title: guide.title ?? "",
    tags: guide.tags.map((tag) => tag.name),
    summary: guide.summary ?? "",
  };
}

export function corpusOf(documents: ReadonlyArray<Document>): Corpus {
  const frequency = new Map<string, number>();
  let summaryWords = 0;

  for (const document of documents) {
    const seen = new Set([
      ...counts(document.title).keys(),
      ...counts(document.tags.join(" ")).keys(),
      ...counts(document.summary).keys(),
    ]);

    for (const term of seen)
      frequency.set(term, (frequency.get(term) ?? 0) + 1);
    summaryWords += words(document.summary).length;
  }

  return {
    size: documents.length,
    frequency,
    summaryLength: documents.length ? summaryWords / documents.length : 0,
  };
}

// How much finding a word says, given how many published guides hold it.
// Zero for a word most guides hold.
export function inverseFrequency(term: string, corpus: Corpus) {
  const held = corpus.frequency.get(term) ?? 0;

  if (corpus.size >= COMMON_SHARE_MIN_GUIDES && held * 2 > corpus.size)
    return 0;

  return Math.log(1 + (corpus.size - held + 0.5) / (held + 0.5));
}

// The draft's topic words, strongest first. Empty when it holds only common
// words.
export function draftTerms(draft: DraftText, corpus: Corpus) {
  const found = new Map<string, { weighted: number; forms: Set<string> }>();

  for (const field of ["title", "summary", "body"] as const) {
    for (const { term, form } of words(draft[field])) {
      const entry = found.get(term) ?? { weighted: 0, forms: new Set() };

      entry.weighted += DRAFT_WEIGHTS[field];
      entry.forms.add(form);
      found.set(term, entry);
    }
  }

  const terms: Array<DraftTerm> = [];

  for (const [term, { weighted, forms }] of found) {
    const weight = saturate(weighted) * inverseFrequency(term, corpus);

    if (weight > 0) terms.push({ term, weight, forms: [...forms] });
  }

  return terms.sort(
    (a, b) => b.weight - a.weight || (a.term < b.term ? -1 : 1)
  );
}

// How well a published document fits the draft: BM25F over its title, tags
// and summary. Zero when it shares no topic word with the draft.
export function documentScore(
  document: Document,
  terms: ReadonlyArray<DraftTerm>,
  corpus: Corpus
) {
  const title = counts(document.title);
  const tags = counts(document.tags.join(" "));
  const summary = counts(document.summary);

  const summaryLength = words(document.summary).length;
  const average = corpus.summaryLength || summaryLength || 1;
  const discount =
    1 - LENGTH_DISCOUNT + (LENGTH_DISCOUNT * summaryLength) / average;

  let score = 0;

  for (const { term, weight } of terms) {
    const frequency =
      DOCUMENT_WEIGHTS.title * (title.get(term) ?? 0) +
      DOCUMENT_WEIGHTS.tags * (tags.get(term) ?? 0) +
      (DOCUMENT_WEIGHTS.summary * (summary.get(term) ?? 0)) / discount;

    if (frequency > 0) score += weight * saturate(frequency);
  }

  return score;
}

// The published guides that fit the draft, best first; none that share no
// topic word with it.
export function rankGuides(
  guides: ReadonlyArray<GuideListItem>,
  terms: ReadonlyArray<DraftTerm>,
  corpus: Corpus
) {
  const ranked: Array<{ slug: string; title: string; score: number }> = [];

  for (const guide of guides) {
    if (!guide.slug) continue;

    const score = documentScore(guideDocument(guide), terms, corpus);

    if (score > 0)
      ranked.push({
        slug: guide.slug,
        title: guide.title ?? guide.slug,
        score,
      });
  }

  return ranked.sort((a, b) => b.score - a.score || (a.slug < b.slug ? -1 : 1));
}

// A search filter for objectives whose title or summary holds any of the
// strongest draft words, kept inside the endpoint's length limit.
export function anyWordFilter(
  terms: ReadonlyArray<DraftTerm>,
  { maxTerms, maxLength }: { maxTerms: number; maxLength: number }
) {
  const tokens = new Set<string>();
  let filter = "";

  for (const { term, forms } of terms.slice(0, maxTerms)) {
    const next = new Set([...tokens, term, `${term}s`, ...forms]);
    const list = [...next].join(",");
    const candidate = `title:[${list}] || summary:[${list}]`;

    if (candidate.length > maxLength) continue;

    for (const token of next) tokens.add(token);
    filter = candidate;
  }

  return filter || null;
}
