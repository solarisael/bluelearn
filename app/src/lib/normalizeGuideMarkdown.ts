type Fence = { marker: string; size: number; indent: number };

// An opening fence may sit behind list markers and quote markers; a closing
// fence may only sit behind spaces and quote markers, at most three columns
// deeper than its opening fence.
const FENCE_OPEN =
  /^((?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*)(`{3,}|~{3,}|\${2,})(.*)$/;
const FENCE_CLOSE = /^([ \t>]*)(`{3,}|~{3,}|\${2,})[ \t]*$/;
const BLANK_LINE = /^[ \t]*$/;

function openFence(line: string): Fence | null {
  const match = FENCE_OPEN.exec(line);
  if (!match) return null;

  const [, prefix, run, info] = match;
  const marker = run[0];
  // A backtick fence cannot carry a backtick in its info string, and a math
  // fence cannot carry a dollar: such lines are inline code and inline math.
  if ((marker === "`" || marker === "$") && info.includes(marker)) {
    return null;
  }

  return { marker, size: run.length, indent: prefix.length };
}

function closesFence(line: string, fence: Fence): boolean {
  const match = FENCE_CLOSE.exec(line);
  return (
    match !== null &&
    match[2][0] === fence.marker &&
    match[2].length >= fence.size &&
    match[1].length <= fence.indent + 3
  );
}

/**
 * Gives guide Markdown its one stored shape: blocks separated by exactly one
 * blank line, and no blank line before the first block or after the last.
 * Lines inside fenced code and math blocks are kept byte for byte.
 */
export function normalizeGuideMarkdown(markdown: string): string {
  const lines: Array<string> = [];
  let fence: Fence | null = null;
  let blankPending = false;

  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    if (fence) {
      lines.push(line);
      if (closesFence(line, fence)) fence = null;
    } else if (BLANK_LINE.test(line)) {
      blankPending = lines.length > 0;
    } else {
      if (blankPending) lines.push("");
      blankPending = false;
      lines.push(line);
      fence = openFence(line);
    }
  }

  return lines.join("\n");
}
