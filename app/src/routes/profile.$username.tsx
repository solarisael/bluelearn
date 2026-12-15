import {
  Link,
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { profileActivitySearchSchema } from "@bluelearn/schemas";
import { ArrowUpRight } from "lucide-react";
import type {
  ProfileActivityItem,
  ProfileActivitySearch,
} from "@bluelearn/schemas";
import { useAuth } from "@/lib/authContext";
import { getAvatarUrl, getInitials } from "@/lib/profile";
import { cn } from "@/lib/utils";
import { getProfilePage } from "@/lib/api/identity";
import { ActivityTable } from "@/components/tables/ActivityTable";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ProfileTabs } from "@/components/ProfileTabs";

export const Route = createFileRoute("/profile/$username")({
  ssr: false,
  validateSearch: profileActivitySearchSchema,
  loader: ({ params, abortController }) =>
    getProfilePage(params.username, { signal: abortController.signal }),
  component: ProfilePage,
  pendingComponent: () => <ProfileMessage>Loading profile...</ProfileMessage>,
  errorComponent: ({ error }) => (
    // TODO: improve error component - add greyscale mascot with "X" eyes
    <ProfileMessage tone="error">{error.message}</ProfileMessage>
  ),
});

function ProfileMessage({
  children,
  tone = "muted",
}: {
  children: React.ReactNode;
  tone?: "muted" | "error";
}) {
  return (
    <p
      className={cn(
        "bg-background py-10 text-sm",
        tone === "error" ? "text-red-600" : "text-muted-foreground"
      )}
    >
      {children}
    </p>
  );
}

function ProfilePage() {
  const { profile, roles, stats, activity, is_owner, followed_subjects } =
    Route.useLoaderData();
  const { session, user } = useAuth();
  const { username } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();

  const setFilters = (next: Partial<ProfileActivitySearch>) =>
    navigate({
      to: "/profile/$username",
      params: { username },
      search: (prev) => ({ ...prev, ...next, page: undefined }),
      replace: true,
    });

  // Hide review stat for non-verifiers.
  const isVerifier = roles.includes("verifier");
  const statsRows = [
    { label: "Upvotes", value: stats.upvotes },
    { label: "Downvotes", value: stats.downvotes },
    { label: "Contributions", value: stats.contributions },
    ...(isVerifier ? [{ label: "Reviews", value: stats.reviews }] : []),
  ];

  const initials = getInitials(profile.display_name || profile.username);

  return (
    <section className="border-b bg-background py-4">
      <ProfileTabs username={profile.username} />
      <header className="flex flex-col gap-item py-item lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-flow">
            <Avatar className="size-16 shrink-0 bg-muted sm:size-24">
              <AvatarImage
                src={getAvatarUrl(profile.id)}
                alt={profile.display_name ?? profile.username}
              />
              <AvatarFallback className="type-heading bg-muted">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <h1 className="wrap-anywhere">
                {profile.display_name ?? profile.username}
              </h1>
              <p className="text-sm wrap-anywhere text-muted-foreground">
                @{profile.username}
              </p>
            </div>
          </div>

          {roles.length > 0 && (
            <ul className="mt-flow flex flex-wrap items-center gap-lead">
              {roles.map((role) => (
                <li key={role}>
                  <Badge
                    variant="outline"
                    className="mono-micro rounded-full border border-badge-border bg-badge tracking-[0.08em] text-badge-foreground"
                  >
                    {role}
                  </Badge>
                </li>
              ))}
            </ul>
          )}

          {profile.bio && (
            <p className="mt-flow max-w-prose text-sm leading-relaxed wrap-anywhere text-muted-foreground">
              {profile.bio}
            </p>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-flow sm:flex sm:flex-wrap sm:gap-item lg:shrink-0">
          {statsRows.map((stat) => (
            <div key={stat.label} className="flex flex-col gap-lead">
              <dt className="type-label text-muted-foreground">{stat.label}</dt>
              <dd className="type-heading tabular-nums">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </header>

      <Separator className="mb-item bg-border" />

      <RecentWork activity={activity} />

      {is_owner && user?.id === profile.id && (
        <section aria-labelledby="followed-subjects-heading" className="mb-8">
          <h2 id="followed-subjects-heading" className="mb-flow">
            Followed Subjects
          </h2>
          {followed_subjects?.length ? (
            <ul className="flex flex-wrap gap-3">
              {followed_subjects.map((subject) => (
                <li key={subject.slug} className="max-w-full min-w-0">
                  <Link
                    to="/subjects/$slug"
                    params={{ slug: subject.slug }}
                    className="text-sm break-words underline underline-offset-4 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {subject.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              You aren't following any subjects yet.
            </p>
          )}
        </section>
      )}

      <ActivityTable
        key={profile.id}
        canDeleteDrafts={session?.user.id === profile.id}
        onDeleted={() => router.invalidate()}
        activity={activity}
        search={search}
        setFilters={setFilters}
        onPageChange={(next) =>
          navigate({
            to: "/profile/$username",
            params: { username },
            search: (prev) => ({
              ...prev,
              page: next === 1 ? undefined : next,
            }),
            replace: true,
          })
        }
      />
    </section>
  );
}

function RecentWork({
  activity,
}: {
  activity: ReadonlyArray<ProfileActivityItem>;
}) {
  const items: Array<{
    kind: "Guide" | "Learning path";
    slug: string;
    title: string;
  }> = [];
  let hasGuide = false;
  let hasPath = false;

  for (const row of activity) {
    if (row.status !== "published" || !row.is_current_author) continue;

    if (!hasGuide && row.content_kind === "guide" && row.base_slug?.trim()) {
      items.push({ kind: "Guide", slug: row.base_slug, title: row.title });
      hasGuide = true;
    } else if (
      !hasPath &&
      row.content_kind === "objective" &&
      row.target_slug?.trim()
    ) {
      items.push({
        kind: "Learning path",
        slug: row.target_slug,
        title: row.title,
      });
      hasPath = true;
    }

    if (hasGuide && hasPath) break;
  }

  if (items.length === 0) return null;

  return (
    <section aria-labelledby="recent-work-heading" className="mb-group">
      <h2 id="recent-work-heading" className="mb-flow">
        Recent work
      </h2>
      <ul className="grid grid-cols-1 gap-flow sm:grid-cols-2">
        {items.map(({ kind, slug, title }) => (
          <li key={kind} className="min-w-0">
            <Link
              to={kind === "Guide" ? "/guides/$slug" : "/objectives/$slug"}
              params={{ slug }}
              preload={false}
              className="surface flex h-full min-w-0 items-start justify-between bg-card p-flow hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-col gap-lead">
                <span className="type-label text-primary">{kind}</span>
                <span className="type-subheading wrap-anywhere">{title}</span>
              </span>
              <ArrowUpRight
                aria-hidden="true"
                className="size-4 shrink-0 text-primary"
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
