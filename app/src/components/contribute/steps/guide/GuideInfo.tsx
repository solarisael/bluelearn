import { useEffect, useRef, useState } from "react";

import { GuidePlacement } from "./GuidePlacement";
import { GuideSummary } from "./GuideSummary";
import type { GuideListItem } from "@bluelearn/schemas";
import type { ContributionType } from "@/types/contributions";
import type { CheckedGuide, RequiredGuideField } from "@/lib/guideCheck";

import { StepperActionHeader } from "@/components/contribute/StepperActionHeader";
import { Content } from "@/components/contribute/steps/Content";
import { GuideDetails } from "@/components/contribute/steps/guide/GuideDetails";
import { GuideTitleField } from "@/components/contribute/steps/guide/GuideTitleField";
import { TitleMatches } from "@/components/contribute/steps/guide/TitleMatches";
import { EditorSidebar } from "@/components/sidebar/EditorSidebar";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";

type SubjectOption = {
  id: string;
  name: string;
};

/**
 * a guide currently being edited inside the local multi-guide contribution session
 * each guide has its own localDraftId - EACH guide is an independent draft in the db
 */
export type GuideWithId = CheckedGuide & {
  localDraftId: string;
  revisionId: string | null;
};

type PropTypes = {
  Stepper: any;
  type: ContributionType | null;

  // Currently active guide.
  guideContData: GuideWithId;

  // Update only the currently active guide.
  onGuideChange: (update: Partial<GuideWithId>) => void;
  guides: Array<GuideWithId>;

  subjects: Array<SubjectOption>;
  guideOptions: Array<GuideListItem>;

  activeGuideId: string;

  onSelectGuide: (id: string) => void;
  onAddGuide: () => void;
  onDeleteGuide: (id: string) => void;

  body: string;
  onBodyChange: (body: string) => void;

  onUploadImage?: (file: File) => Promise<string>;

  onSaveDraft: () => void;
  onPublish: () => void;
  checkAndMarkFields: () => boolean;
  invalidFields?: ReadonlySet<RequiredGuideField>;
  onBackToWrite: () => void;
  submitting?: boolean;
  isDirty?: boolean;
  isSynced?: boolean;
};

const missingWriting = (invalidFields?: ReadonlySet<RequiredGuideField>) => {
  const title = invalidFields?.has("title");
  const body = invalidFields?.has("body");

  if (title && body) return "This guide has no title or text yet.";
  if (title) return "This guide has no title yet.";
  if (body) return "This guide has no text yet.";
  if (invalidFields?.has("summary")) return "This guide has no summary yet.";

  return null;
};

export const GuideInfo = ({
  Stepper,
  type,
  guideContData,
  onGuideChange,
  guides,
  subjects,
  guideOptions,
  activeGuideId,
  onSelectGuide,
  onAddGuide,
  onDeleteGuide,
  body,
  onBodyChange,
  onUploadImage,
  onSaveDraft,
  onPublish,
  checkAndMarkFields,
  invalidFields,
  onBackToWrite,
  submitting,
  isDirty,
  isSynced,
}: PropTypes) => {
  const checkRef = useRef<HTMLDivElement>(null);
  const backToWriteRef = useRef<HTMLButtonElement>(null);
  const [stoppedSends, setStoppedSends] = useState(0);

  // A stopped send takes the cursor to the first field it stopped on.
  useEffect(() => {
    if (stoppedSends === 0) return;

    const field = checkRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]'
    );
    (field ?? backToWriteRef.current)?.focus();
  }, [stoppedSends]);

  const rail = (
    <EditorSidebar
      guides={guides}
      activeGuideId={activeGuideId}
      onSelectGuide={onSelectGuide}
      onAddGuide={onAddGuide}
      onDeleteGuide={onDeleteGuide}
    />
  );

  const titled = guideContData.title.trim() !== "";
  const writingMissing = missingWriting(invalidFields);

  return (
    <>
      <Stepper.Content step="guide-info">
        <StepperActionHeader
          title="Write"
          Stepper={Stepper}
          type={type}
          hideBackBtn
          onSaveDraft={onSaveDraft}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
        />

        <div className="flex min-h-0 flex-1">
          {rail}

          {/* keyed so each guide opens with its own body and cursor */}
          <div
            key={activeGuideId}
            className="flex min-h-[calc(100vh-65px)] min-w-0 flex-1 flex-col gap-5 pt-4 text-xs/relaxed md:border-l md:pl-5"
          >
            <GuideTitleField
              title={guideContData.title}
              onTitleChange={(value) => onGuideChange({ title: value })}
              autoFocus={!titled}
            />

            <TitleMatches
              title={guideContData.title}
              canClaim={guideContData.revisionId === null}
            />

            <details
              open={Boolean(
                guideContData.summary || invalidFields?.has("summary")
              )}
            >
              <summary className="cursor-pointer text-sm text-muted-foreground">
                {guideContData.summary ? "Guide summary" : "Add a summary"}
              </summary>
              <GuideSummary
                value={guideContData.summary}
                onChange={(summary) => onGuideChange({ summary })}
                invalid={invalidFields?.has("summary")}
                suggested={guideContData.sources?.summary === "proposal"}
              />
            </details>

            <Content
              body={body}
              onBodyChange={onBodyChange}
              onUploadImage={onUploadImage}
              autoFocus={titled}
            />
          </div>
        </div>
      </Stepper.Content>

      <Stepper.Content step="guide-check">
        <StepperActionHeader
          title="Check"
          Stepper={Stepper}
          type={type}
          guideCount={guides.length}
          onSaveDraft={onSaveDraft}
          onPublish={onPublish}
          checkAndMarkFields={() => {
            if (checkAndMarkFields()) return true;

            setStoppedSends((count) => count + 1);
            return false;
          }}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
        />

        <div className="flex min-h-0 flex-1">
          {rail}

          <div
            ref={checkRef}
            className="min-h-[calc(100vh-65px)] min-w-0 flex-1 pt-4 text-xs/relaxed md:border-l md:pl-5"
          >
            {writingMissing && (
              <FieldError className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-4">
                {writingMissing}
                <Button
                  ref={backToWriteRef}
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={onBackToWrite}
                >
                  Back to Write
                </Button>
              </FieldError>
            )}

            <GuidePlacement
              key={activeGuideId}
              guide={guideContData}
              corpus={guideOptions}
              onChange={(objectivePlacement) =>
                onGuideChange({ objectivePlacement })
              }
              onPrereqsChange={(prereqs) => onGuideChange({ prereqs })}
            />
            <details
              className="mt-6"
              open={invalidFields?.has("subjects") || undefined}
            >
              <summary className="cursor-pointer text-sm text-muted-foreground">
                More guide details
              </summary>
              <GuideDetails
                type={type}
                guideContData={guideContData}
                onGuideChange={onGuideChange}
                subjects={subjects}
                guides={guideOptions}
                onSaveDraft={onSaveDraft}
                invalidFields={invalidFields}
                sources={guideContData.sources}
                showSummary={false}
              />
            </details>
          </div>
        </div>
      </Stepper.Content>
    </>
  );
};
