import { useState } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import type { ReviewSettingCaseType } from "@/lib/api/dashboard";
import { Button } from "@/components/ui/button";
import { FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { fetchReviewSettings, updateReviewSetting } from "@/lib/api/dashboard";

export const Route = createFileRoute("/dashboard/review-settings")({
  loader: ({ abortController }) =>
    fetchReviewSettings({ signal: abortController.signal }),
  component: RouteComponent,
});

const FIELDS: ReadonlyArray<{
  caseType: ReviewSettingCaseType;
  label: string;
  description: string;
}> = [
  {
    caseType: "guide_publish",
    label: "New guide",
    description: "Verifiers who review a guide sent for its first publication.",
  },
  {
    caseType: "guide_edit",
    label: "Guide edit",
    description: "Verifiers who review an edit to a published guide.",
  },
];

type SizeErrors = Partial<Record<ReviewSettingCaseType, string>>;

function RouteComponent() {
  const settings = Route.useLoaderData();
  const router = useRouter();

  const savedSize = (caseType: ReviewSettingCaseType) =>
    String(
      settings.find((row) => row.case_type === caseType)?.seat_count ?? ""
    );

  const [sizes, setSizes] = useState(() =>
    Object.fromEntries(
      FIELDS.map(({ caseType }) => [caseType, savedSize(caseType)])
    )
  );
  const [errors, setErrors] = useState<SizeErrors>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const changed = FIELDS.filter(
    ({ caseType }) => sizes[caseType] !== savedSize(caseType)
  );

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    try {
      const results = await Promise.allSettled(
        changed.map(({ caseType }) =>
          updateReviewSetting(caseType, Number(sizes[caseType]))
        )
      );

      // The API explains each refusal, so show it under the field it belongs to.
      const refused: SizeErrors = {};
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          refused[changed[index].caseType] =
            result.reason instanceof Error
              ? result.reason.message
              : "Could not save this number.";
        }
      });
      setErrors(refused);
      setSaved(Object.keys(refused).length === 0);

      if (Object.keys(refused).length < changed.length) {
        await router.invalidate();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="font-mono text-[14px] tracking-[0.08em] text-muted-foreground uppercase">
          Review Settings
        </h1>
        <p className="text-sm text-muted-foreground">
          How many verifiers sit on each review panel. The number must be odd,
          so a panel can never tie.
        </p>
      </header>

      <form className="space-y-5" noValidate onSubmit={handleSave}>
        {FIELDS.map(({ caseType, label, description }) => (
          <div key={caseType} className="space-y-2">
            <div className="space-y-1">
              <FieldLabel
                htmlFor={`seats-${caseType}`}
                className="font-mono tracking-[0.08em] uppercase"
              >
                {label}
              </FieldLabel>
              <p className="text-xs text-muted-foreground">{description}</p>
            </div>

            <Input
              id={`seats-${caseType}`}
              type="number"
              inputMode="numeric"
              min={1}
              step={2}
              className="h-10 w-24 rounded-md"
              value={sizes[caseType]}
              aria-invalid={!!errors[caseType]}
              aria-describedby={
                errors[caseType] ? `seats-${caseType}-error` : undefined
              }
              onChange={(event) => {
                setSizes({ ...sizes, [caseType]: event.target.value });
                setErrors({ ...errors, [caseType]: undefined });
                setSaved(false);
              }}
            />

            {errors[caseType] && (
              <FieldError id={`seats-${caseType}-error`}>
                {errors[caseType]}
              </FieldError>
            )}
          </div>
        ))}

        <div className="flex items-center gap-3">
          <Button
            type="submit"
            variant="default"
            size="lg"
            className="btn-pri"
            disabled={saving || changed.length === 0}
          >
            {saving ? "Saving..." : "Save"}
          </Button>
          {saved && (
            <p className="text-sm text-muted-foreground" role="status">
              Saved.
            </p>
          )}
        </div>
      </form>
    </div>
  );
}
