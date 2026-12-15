import { createFileRoute } from "@tanstack/react-router";
import { LoginForm } from "@/components/forms/LoginForm";
import { useRedirectIfAuthed } from "@/lib/authContext";
import { buildPageMeta } from "@/lib/seo";

export const Route = createFileRoute("/login")({
  validateSearch: (
    search: Record<string, unknown>
  ): { confirmAge?: boolean; welcome?: boolean; teach?: string } => ({
    teach: typeof search.teach === "string" ? search.teach : undefined,
    confirmAge:
      search.confirmAge === true || search.confirmAge === "true"
        ? true
        : undefined,
    welcome:
      search.welcome === true || search.welcome === "true" ? true : undefined,
  }),
  head: () => ({
    meta: buildPageMeta(
      "Log In",
      "Log in to Bluelearn to continue learning and contribute to free, community-written guides."
    ),
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { confirmAge, welcome, teach } = Route.useSearch();
  const returnToGuide = teach && !confirmAge && !welcome;
  const destination = returnToGuide
    ? `/contribute?contributionType=variant&slug=${encodeURIComponent(teach)}`
    : confirmAge
      ? "/settings/account"
      : welcome
        ? "/welcome"
        : "/";

  // A fresh document keeps sign-in invalidation from cancelling the guide loader.
  useRedirectIfAuthed(destination, Boolean(returnToGuide));

  return (
    <div className="flex min-h-[calc(100svh_-_65px)] flex-col justify-center py-6 md:py-10">
      <LoginForm />
    </div>
  );
}
