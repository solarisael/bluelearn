import { createFileRoute } from "@tanstack/react-router";
import { RegisterForm } from "@/components/forms/RegisterForm";
import { validateRedirectSearch } from "@/lib/auth";
import { useRedirectIfAuthed } from "@/lib/authContext";
import { buildPageMeta } from "@/lib/seo";

export const Route = createFileRoute("/register")({
  head: () => ({
    meta: buildPageMeta(
      "Register",
      "Create a free Bluelearn account to learn, write guides, and help make knowledge accessible to everyone."
    ),
  }),
  validateSearch: validateRedirectSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { redirect } = Route.useSearch();
  useRedirectIfAuthed(redirect);

  return (
    <div className="flex min-h-[calc(100svh_-_70px)] flex-col items-center justify-center gap-6 bg-background p-6 md:p-10">
      <div className="flex w-full max-w-[1280px] flex-col gap-6">
        <RegisterForm redirect={redirect} />
      </div>
    </div>
  );
}
