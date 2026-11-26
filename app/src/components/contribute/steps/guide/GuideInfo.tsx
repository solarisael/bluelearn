import { useEffect, useRef, useState } from "react";

import type {
  ContributionType,
  GuideContribution,
} from "@/types/contributions";
import type { FieldSources, RequiredGuideField } from "@/lib/guideCheck";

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

type GuideOption = {
  slug: string | null;
  title: string | null;
  summary: string | null;
};

/**
 * a guide currently being edited inside the local multi-guide contribution session
 * each guide has its own localDraftId - EACH guide is an independent draft in the db
 */
export type GuideWithId = GuideContribution & {
  localDraftId: string;
  revisionId: string | null;
  sources?: FieldSources;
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
  guideOptions: Array<GuideOption>;

  activeGuideId: string;

  onSelectGuide: (id: string) => void;
  onAddGuide: () => void;
  onDeleteGuide: (id: string) => void;

  body: string;
  onBodyChange: (body: string) => void;

  onUploadImage?: (file: File) => Promise<string>;

  onSaveDraft: () => void;
  onPublish: () => void;
  // False when the active guide misses a field; its marks then show.
  canPublish: () => boolean;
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

  return null;
};

/**
 * the two steps of the guide road: Write (title and body), then Check (every
 * other field, and the send). The guide rail stays beside both.
 */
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
  canPublish,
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
          canPublish={() => {
            if (canPublish()) return true;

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

            <GuideDetails
              type={type}
              guideContData={guideContData}
              onGuideChange={onGuideChange}
              subjects={subjects}
              guides={guideOptions}
              onSaveDraft={onSaveDraft}
              invalidFields={invalidFields}
              sources={guideContData.sources}
            />
          </div>
        </div>
      </Stepper.Content>
    </>
  );
};
