import { useEffect, useState } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Check, ExternalLink } from "lucide-react";
import { TITLE_MATCH_MIN_LENGTH } from "@bluelearn/schemas";

import type { TitleMatches as Matches } from "@bluelearn/schemas";

import { Button } from "@/components/ui/button";
import { findTitleMatches } from "@/lib/api/contribute";

// Long enough for a word in progress to settle before asking.
const TITLE_MATCH_DELAY_MS = 400;

type PropTypes = {
  title: string;
  // Request claims ride on a guide's first save only.
  canClaim: boolean;
};

// The request ids a new guide claims on its first save, comma-separated as a
// request card's link writes them.
function claimedRequests(todos: string | undefined) {
  return todos ? todos.split(",") : [];
}

export function toggleClaim(todos: string | undefined, id: string) {
  const ids = claimedRequests(todos);
  const next = ids.includes(id)
    ? ids.filter((claimed) => claimed !== id)
    : [...ids, id];

  return next.length > 0 ? next.join(",") : undefined;
}

/**
 * a quiet line under the Write title: published guides and open requests
 * whose title matches the one being typed
 */
export const TitleMatches = ({ title, canClaim }: PropTypes) => {
  const text = title.trim();
  const [answer, setAnswer] = useState<{
    text: string;
    matches: Matches;
  } | null>(null);

  const navigate = useNavigate({ from: "/contribute" });
  const todos = useSearch({
    from: "/contribute",
    select: (search) => search.todos,
  });
  const claimed = claimedRequests(todos);

  useEffect(() => {
    if (text.length < TITLE_MATCH_MIN_LENGTH) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      findTitleMatches(text, { signal: controller.signal }).then(
        (matches) => {
          // the title moved on while this answer was on its way
          if (!controller.signal.aborted) setAnswer({ text, matches });
        },
        // a failed lookup only means there is nothing to say
        () => undefined
      );
    }, TITLE_MATCH_DELAY_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text]);

  const toggle = (id: string) => {
    navigate({
      search: (prev) => ({ ...prev, todos: toggleClaim(prev.todos, id) }),
      replace: true,
    });
  };

  if (answer?.text !== text) return null;

  const { guides, requests } = answer.matches;
  if (guides.length === 0 && requests.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="flex flex-col gap-1.5 text-xs text-muted-foreground"
    >
      {guides.map((guide) => (
        <p
          key={guide.slug}
          className="flex flex-wrap items-center gap-x-2 gap-y-1"
        >
          <span className="mono-micro">Already published</span>
          <Link
            to="/guides/$slug"
            params={{ slug: guide.slug }}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
          >
            {guide.title}
            <ExternalLink aria-hidden className="size-3" />
            <span className="sr-only">(opens in a new tab)</span>
          </Link>
          <Link
            to="/guides/$slug/$variantSlug/edit"
            params={{ slug: guide.slug, variantSlug: guide.variant_slug }}
            className="underline underline-offset-4 transition-colors hover:text-foreground"
          >
            Improve it
          </Link>
        </p>
      ))}

      {requests.map((request) => {
        const isClaimed = claimed.includes(request.id);

        return (
          <p
            key={request.id}
            className="flex flex-wrap items-center gap-x-2 gap-y-1"
          >
            <span className="mono-micro">Guide someone asked for</span>
            <span className="font-medium text-foreground">{request.title}</span>
            {request.objective_title && (
              <span>for {request.objective_title}</span>
            )}
            {canClaim && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                aria-pressed={isClaimed}
                onClick={() => toggle(request.id)}
                className="aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
              >
                {isClaimed && <Check aria-hidden />}
                Write it for them
              </Button>
            )}
          </p>
        );
      })}
    </div>
  );
};
