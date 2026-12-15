import { useMemo } from "react";
import type {
  ContributionType,
  VariantContribution,
} from "@/types/contributions";

import type { listGuides } from "@/lib/api/guides";
import type { listSubjects } from "@/lib/api/subjects";

import { StepperActionHeader } from "@/components/contribute/StepperActionHeader";
import { CustomTabs } from "@/components/Tabs";
import { Input } from "@/components/ui/input";
import { VariantDetails } from "@/components/contribute/steps/variant/VariantDetails";
import { Content } from "@/components/contribute/steps/Content";

type PropTypes = {
  Stepper: any;
  type: ContributionType | null;

  variantContData: VariantContribution;
  onVariantChange: (update: Partial<VariantContribution>) => void;

  subjects: Awaited<ReturnType<typeof listSubjects>>;
  guides: Awaited<ReturnType<typeof listGuides>>;

  body: string;
  onBodyChange: (body: string) => void;

  onUploadImage?: (file: File) => Promise<string>;

  onSaveDraft: () => void;
  submitting?: boolean;
  isDirty?: boolean;
  isSynced?: boolean;
  hideBackBtn?: boolean;

  title?: string;
};

export const VariantInfo = ({
  Stepper,
  type,
  variantContData,
  onVariantChange,
  subjects,
  guides,
  body,
  onBodyChange,
  onUploadImage,
  onSaveDraft,
  submitting,
  isDirty,
  isSynced,
  hideBackBtn,
  title = "Your explanation",
}: PropTypes) => {
  const { baseGuide } = variantContData;
  const source = useMemo(
    () => baseGuide && guides.find((guide) => guide.slug === baseGuide)?.title,
    [baseGuide, guides]
  );

  const tabs = [
    {
      id: "content",
      label: "Write",
      content: (
        <Content
          body={body}
          onBodyChange={onBodyChange}
          onUploadImage={onUploadImage}
        />
      ),
    },
    {
      id: "details",
      label: "Details",
      content: (
        <VariantDetails
          variantContData={variantContData}
          onVariantChange={onVariantChange}
          subjects={subjects}
          guides={guides}
        />
      ),
    },
  ];

  return (
    <Stepper.Content step="variant-info">
      <StepperActionHeader
        title={title}
        Stepper={Stepper}
        type={type}
        hideBackBtn={hideBackBtn}
        onSaveDraft={onSaveDraft}
        submitting={submitting}
        isDirty={isDirty}
        isSynced={isSynced}
      />

      <div className="mx-auto w-full max-w-4xl min-w-0 flex-1 space-y-flow pt-flow">
        {baseGuide && (
          <p className="wrap-anywhere text-muted-foreground">
            Another explanation of{" "}
            <strong className="text-foreground">{source ?? baseGuide}</strong>
          </p>
        )}
        <Input
          id="title"
          aria-label="Title"
          required
          maxLength={100}
          placeholder="Give your explanation a title"
          value={variantContData.title}
          onChange={(event) => onVariantChange({ title: event.target.value })}
          className="type-heading"
        />
        <CustomTabs tabs={tabs} />
      </div>
    </Stepper.Content>
  );
};
