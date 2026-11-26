import type {
  ContributionType,
  GuideContribution,
} from "@/types/contributions";

import { StepperActionHeader } from "@/components/contribute/StepperActionHeader";
import { Content } from "@/components/contribute/steps/Content";
import { GuideDetails } from "@/components/contribute/steps/guide/GuideDetails";
import { GuideTitleField } from "@/components/contribute/steps/guide/GuideTitleField";
import { TitleMatches } from "@/components/contribute/steps/guide/TitleMatches";
import { EditorSidebar } from "@/components/sidebar/EditorSidebar";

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
  submitting?: boolean;
  isDirty?: boolean;
  isSynced?: boolean;
};

/**
 * the two steps that fill in the active guide: Write (title and body), then
 * Details (every other field). The guide rail stays beside both.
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
  submitting,
  isDirty,
  isSynced,
}: PropTypes) => {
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
              onTitleChange={(title) => onGuideChange({ title })}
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

      <Stepper.Content step="guide-details">
        <StepperActionHeader
          title="Details"
          Stepper={Stepper}
          type={type}
          onSaveDraft={onSaveDraft}
          submitting={submitting}
          isDirty={isDirty}
          isSynced={isSynced}
        />

        <div className="flex min-h-0 flex-1">
          {rail}

          <div className="min-h-[calc(100vh-65px)] min-w-0 flex-1 pt-4 text-xs/relaxed md:border-l md:pl-5">
            <GuideDetails
              type={type}
              guideContData={guideContData}
              onGuideChange={onGuideChange}
              subjects={subjects}
              guides={guideOptions}
              onSaveDraft={onSaveDraft}
            />
          </div>
        </div>
      </Stepper.Content>
    </>
  );
};
