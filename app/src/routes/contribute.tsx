import {
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";

import type { ContributionType } from "@/types/contributions";
import ContributionFlow from "@/components/contribute/ContributionFlow";
import { requireSession } from "@/lib/auth";
import { useAuth, useSuspensionStatus } from "@/lib/authContext";
import { flows } from "@/lib/contributionFlow";
import { RejectionFeedback } from "@/components/review/RejectionFeedback";
import { ErrorFallback } from "@/components/ErrorFallback";
import { AccountStatusNotice } from "@/components/AccountStatusNotice";
import { buildPageMeta } from "@/lib/seo";

export type ContributeSearch = {
  draft?: string;
  kind?: "guide" | "objective";
  contributionType?: ContributionType;
  step?: string;
  source?: string;
  edit?: string;
  todoTitle?: string;
  todoSummary?: string;
  todos?: string;
  slug?: string;
};

// The road the URL opens. Without a type, a bare draft id waits for its
// revision to say guide or variant; anything else is the guide road.
function typeFromSearch({
  contributionType,
  edit,
  kind,
  draft,
}: ContributeSearch): ContributionType | null {
  if (contributionType) return contributionType;
  if (edit || kind === "objective") return "objective";

  return draft ? null : "guide";
}

// True when the URL asks for guide or variant authoring: a todo seed, a
// resumed guide/variant draft, or any road but objectives.
// Objective drafts always ride with kind=objective (ActivityTable, ReviewSidebar),
// so a bare draft id is a guide or variant.
// Only objective work passes through.
export function requestsGuideAuthoring(search: ContributeSearch) {
  if (search.todoTitle || search.todos) return true;
  if (search.draft && search.kind !== "objective") return true;

  return typeFromSearch(search) !== "objective";
}

// A writer may start a guide before she has an account and sign in when she
// sends it. A server draft and the other roads need a session first.
function opensWithoutSession(search: ContributeSearch) {
  return !search.draft && typeFromSearch(search) === "guide";
}

export const Route = createFileRoute("/contribute")({
  head: () => ({
    // The form is client-only and can redirect to login before it loads.
    meta: import.meta.env.SSR
      ? []
      : buildPageMeta(
          "Contribute",
          "Share what you know on Bluelearn. Write a guide, offer a different explanation, or create a learning objective."
        ),
  }),
  ssr: false,
  beforeLoad: async (ctx) => {
    if (opensWithoutSession(ctx.search)) return;

    await requireSession(ctx);
  },
  validateSearch: (search: Record<string, unknown>): ContributeSearch => {
    const draft = typeof search.draft === "string" ? search.draft : undefined;
    const kind =
      search.kind === "objective" || search.kind === "guide"
        ? search.kind
        : undefined;
    const contributionType =
      search.contributionType === "guide" ||
      search.contributionType === "variant" ||
      search.contributionType === "guide-request" ||
      search.contributionType === "objective"
        ? search.contributionType
        : undefined;
    const step = typeof search.step === "string" ? search.step : undefined;
    const source =
      typeof search.source === "string" ? search.source : undefined;
    const edit = typeof search.edit === "string" ? search.edit : undefined;
    const todoTitle =
      typeof search.todoTitle === "string" ? search.todoTitle : undefined;
    const todoSummary =
      typeof search.todoSummary === "string" ? search.todoSummary : undefined;
    const todos = typeof search.todos === "string" ? search.todos : undefined;
    const slug = typeof search.slug === "string" ? search.slug : undefined;

    return {
      draft,
      kind,
      contributionType,
      step,
      source,
      edit,
      todoTitle,
      todoSummary,
      todos,
      slug,
    };
  },
  errorComponent: ErrorFallback,
  component: RouteComponent,
});

function RouteComponent() {
  const search = Route.useSearch();
  const { roles } = useAuth();
  const status = useSuspensionStatus();

  if (status === "pending") return null;
  if (status === "unavailable") {
    return <AccountStatusNotice status="unavailable" />;
  }

  if (status === "suspended") {
    const isCurator = roles.includes("curator");
    const refused = !isCurator || requestsGuideAuthoring(search);

    if (refused) {
      return <AccountStatusNotice status="suspended" />;
    }
  }

  return <ContributePage />;
}

function ContributePage() {
  const search = Route.useSearch();
  const {
    draft,
    kind,
    step,
    source,
    edit,
    todoTitle,
    todoSummary,
    todos,
    slug,
  } = search;
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const { session } = useAuth();

  const type = typeFromSearch(search);

  const handleTypeChange = (newType: ContributionType) => {
    navigate({
      search: (prev) => ({
        ...prev,
        contributionType: newType,
        // Set the initial step for the selected contribution type
        step: flows[newType][0].id,
      }),
      replace: true,
    });
  };

  const handleStepChange = (newStep: string) => {
    navigate({
      search: (prev) => ({ ...prev, step: newStep }),
      replace: true,
    });
  };

  const handlePublished = () => {
    if (type === "guide-request") {
      void router
        .invalidate()
        .then(() =>
          navigate({ to: "/todos", search: { page: 1 }, replace: true })
        );
      return;
    }

    navigate({ search: {}, replace: true });
  };

  // The way back from signing in leaves out the request seed: it would start a
  // fresh guide over the one she wrote, which this browser already keeps.
  const handleSignIn = () => {
    const { pathname, searchStr } = router.state.location;
    const back = new URLSearchParams(searchStr);
    back.delete("todoTitle");
    back.delete("todoSummary");
    const query = back.toString();

    navigate({
      to: "/login",
      search: { redirect: query ? `${pathname}?${query}` : pathname },
    });
  };

  // resumed drafts so the todo already carries claims in the database
  // params only apply to a fresh start
  const todoIds = draft || !todos ? [] : todos.split(",");

  return (
    <div className="mx-auto flex min-h-[max(calc(100vh-65px),750px)] w-full max-w-[1280px] flex-col bg-background">
      <section className="relative flex min-h-0 flex-1 gap-8 border-b px-4 pt-8">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ContributionFlow
            type={type}
            setType={handleTypeChange}
            step={step}
            onStepChange={handleStepChange}
            onPublished={handlePublished}
            draftId={draft}
            draftKind={kind}
            sourceRevisionId={source}
            editSlug={edit}
            todoTitle={draft ? undefined : todoTitle}
            todoSummary={draft ? undefined : todoSummary}
            todoIds={todoIds}
            slug={slug}
            onSignIn={session ? undefined : handleSignIn}
          />
        </div>
        {draft && <RejectionFeedback draftId={draft} />}
      </section>
    </div>
  );
}
