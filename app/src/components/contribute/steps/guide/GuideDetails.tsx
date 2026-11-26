import { X } from "lucide-react";
import { useState } from "react";
import type {
  ContributionType,
  GuideContribution,
} from "@/types/contributions";
import type { FieldSources, RequiredGuideField } from "@/lib/guideCheck";

import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Separator } from "@/components/ui/separator";
import { DisclaimersField } from "@/components/contribute/DisclaimersField";
import { ReadFirstField } from "@/components/contribute/steps/guide/ReadFirstField";
import { GuidePlaceMap } from "@/components/graph/GuidePlaceMap";
import { cn } from "@/lib/utils";

type SubjectOption = {
  id: string;
  name: string;
};

type GuideOption = {
  slug: string | null;
  title: string | null;
  summary: string | null;
};

/**
 * A guide being edited inside the contribution flow.
 *
 * localDraftId identifies the guide locally in this browser.
 * revisionId identifies its server-side revision, if one exists.
 */
export type GuideWithId = GuideContribution & {
  localDraftId: string;
  revisionId: string | null;
};

type PropTypes = {
  type: ContributionType | null;

  /**
   * Currently active guide.
   */
  guideContData: GuideContribution;

  /**
   * Updates the currently active guide.
   * The identity fields are deliberately not exposed as editable fields.
   */
  onGuideChange: (update: Partial<GuideContribution>) => void;
  subjects: Array<SubjectOption>;
  guides: Array<GuideOption>;

  onSaveDraft: () => void;

  /**
   * Prerequisites and TODO prerequisites belong to the guide base
   * They are only editable while creating/editing the base guide
   */
  showBaseFields?: boolean;

  // Fields a send stopped on; each is marked until it is filled.
  invalidFields?: ReadonlySet<RequiredGuideField>;

  // Fields that still hold the site's proposal.
  sources?: FieldSources;
};

const SuggestedBadge = ({ id }: { id?: string }) => (
  <Badge
    id={id}
    className="mono-micro rounded-full border border-badge-border bg-badge tracking-[0.08em] text-badge-foreground"
  >
    Suggested
  </Badge>
);

export const GuideDetails = ({
  guideContData,
  onGuideChange,
  subjects,
  guides,
  showBaseFields = true,
  invalidFields,
  sources,
}: PropTypes) => {
  const [newSubject, setNewSubject] = useState<{
    name: string;
    summary: string;
  }>({ name: "", summary: "" });

  const subjectsInvalid = invalidFields?.has("subjects");
  const summaryInvalid = invalidFields?.has("summary");
  const summarySuggested = sources?.summary === "proposal";

  return (
    <div>
      <FieldGroup>
        <div className="py-2">
          <div className="py-2">
            <div className="flex items-center gap-2">
              <h2 className="flex font-mono text-[14px] tracking-[0.08em] text-muted-foreground uppercase">
                Subjects
                <span className="ml-1 self-start text-[0.9em] leading-none text-destructive">
                  *
                </span>
              </h2>

              {sources?.subjects === "proposal" && <SuggestedBadge />}
            </div>

            <p className="py-1 text-xs text-muted-foreground">
              Subjects group guides by topic, so readers can find this one.
              Choose at least one.
            </p>
            <Separator />
          </div>

          <Field className="py-2">
            <div className="space-y-1">
              <FieldLabel className="font-mono tracking-[0.08em] uppercase">
                Existing Subjects
              </FieldLabel>

              <FieldDescription className="text-xs">
                Select from existing subjects.
              </FieldDescription>
            </div>

            <Combobox
              multiple
              invalid={subjectsInvalid}
              items={subjects.map((subject) => ({
                value: subject.id,
                label: subject.name,
              }))}
              value={guideContData.subjects}
              onValueChange={(ids) => onGuideChange({ subjects: ids })}
            />

            {subjectsInvalid && (
              <FieldError id="subjects-error">
                Add at least one subject.
              </FieldError>
            )}
          </Field>

          <Field className="py-2">
            <div className="space-y-1">
              <FieldLabel className="font-mono tracking-[0.08em] uppercase">
                New Subjects
              </FieldLabel>

              <FieldDescription className="text-xs">
                Create a subject if it doesn't exist yet.
              </FieldDescription>
            </div>

            <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <Input
                id="new-subject-name"
                type="text"
                maxLength={50}
                placeholder="Enter subject name."
                className="h-10 rounded-md"
                value={newSubject.name}
                onChange={(e) =>
                  setNewSubject((prev) => ({
                    ...prev,
                    name: e.target.value,
                  }))
                }
              />

              <Input
                id="new-subject-summary"
                type="text"
                maxLength={500}
                placeholder="Enter summary of new subject."
                className="h-10 rounded-md"
                value={newSubject.summary}
                onChange={(e) =>
                  setNewSubject((prev) => ({
                    ...prev,
                    summary: e.target.value,
                  }))
                }
              />

              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="btn-sec h-10 w-full rounded-md sm:w-24"
                onClick={() => {
                  if (
                    newSubject.name.trim() !== "" &&
                    newSubject.summary.trim() !== ""
                  ) {
                    onGuideChange({
                      newSubjects: [
                        ...guideContData.newSubjects,
                        {
                          name: newSubject.name,
                          summary: newSubject.summary,
                        },
                      ],
                    });

                    setNewSubject({ name: "", summary: "" });
                  }
                }}
              >
                Add Subject
              </Button>
            </div>
          </Field>

          {guideContData.newSubjects.length > 0 && (
            <div className="flex flex-wrap gap-2 px-1">
              {guideContData.newSubjects.map((subject, index) => (
                <Badge
                  key={`${subject.name}-${index}`}
                  variant="outline"
                  className="gap-1.5"
                >
                  {subject.summary
                    ? `${subject.name} - ${subject.summary}`
                    : subject.name}

                  <button
                    type="button"
                    aria-label={`Remove ${subject.name}`}
                    title={`Remove ${subject.name}`}
                    className="rounded-full bg-transparent p-1.5 text-muted-foreground filter transition duration-150 outline-none hover:scale-105 hover:bg-muted/10 hover:text-foreground hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                    onClick={() =>
                      onGuideChange({
                        newSubjects: guideContData.newSubjects.filter(
                          (_, i) => i !== index
                        ),
                      })
                    }
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </div>

        <Field className="space-y-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FieldLabel
                htmlFor="summary"
                required
                className="font-mono text-[14px] tracking-[0.08em] uppercase"
              >
                Summary
              </FieldLabel>

              {summarySuggested && <SuggestedBadge id="summary-suggested" />}
            </div>

            <FieldDescription className="text-xs">
              Briefly describe what the reader will learn from this guide.
            </FieldDescription>
          </div>

          <textarea
            id="summary"
            className="h-32 w-full min-w-0 resize-none rounded-md border border-input bg-input/20 p-2 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 md:text-xs/relaxed dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
            rows={4}
            placeholder="Write a summary for your guide."
            required
            aria-invalid={summaryInvalid || undefined}
            aria-describedby={
              summaryInvalid
                ? "summary-error"
                : summarySuggested
                  ? "summary-suggested"
                  : undefined
            }
            value={guideContData.summary}
            onChange={(e) => onGuideChange({ summary: e.target.value })}
          />

          {summaryInvalid && (
            <FieldError id="summary-error">Add a summary.</FieldError>
          )}
        </Field>

        {showBaseFields && (
          <>
            <ReadFirstField
              prereqs={guideContData.prereqs}
              requests={guideContData.requests}
              onChange={onGuideChange}
              guides={guides}
            />

            <GuidePlaceMap
              title={guideContData.title}
              readFirst={guideContData.prereqs.map((slug) => ({
                slug,
                title:
                  guides.find((guide) => guide.slug === slug)?.title ?? slug,
              }))}
              missing={guideContData.requests}
              onRemove={(slug) =>
                onGuideChange({
                  prereqs: guideContData.prereqs.filter(
                    (prereq) => prereq !== slug
                  ),
                })
              }
            />

            <div className="space-y-1">
              <FieldLabel
                required
                className="font-mono text-[14px] tracking-[0.08em] uppercase"
              >
                Type
              </FieldLabel>

              <FieldDescription className="text-xs">
                Choose whether this guide explains a concept or teaches a
                process for accomplishing a goal.
              </FieldDescription>
            </div>

            <Field className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <button
                type="button"
                className={cn(
                  "mono-micro rounded-full border border-badge-border p-3 tracking-[0.08em] text-badge-foreground sm:p-4",
                  guideContData.type === "theoretical" && "bg-badge"
                )}
                onClick={() => onGuideChange({ type: "theoretical" })}
              >
                Theoretical
              </button>

              <button
                type="button"
                className={cn(
                  "mono-micro rounded-full border border-badge-border p-3 tracking-[0.08em] text-badge-foreground sm:p-4",
                  guideContData.type === "practical" && "bg-badge"
                )}
                onClick={() => onGuideChange({ type: "practical" })}
              >
                Practical
              </button>
            </Field>
          </>
        )}

        <DisclaimersField
          value={guideContData.disclaimers}
          onChange={(disclaimers) => onGuideChange({ disclaimers })}
        />
      </FieldGroup>
    </div>
  );
};
