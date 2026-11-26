import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

type PropTypes = {
  title: string;
  onTitleChange: (title: string) => void;
  autoFocus?: boolean;
};

export const GuideTitleField = ({
  title,
  onTitleChange,
  autoFocus,
}: PropTypes) => {
  return (
    <Field className="space-y-2">
      <div className="space-y-1">
        <FieldLabel
          htmlFor="title"
          required
          className="font-mono text-[14px] tracking-[0.08em] uppercase"
        >
          Title
        </FieldLabel>

        <FieldDescription className="text-xs">
          A clear, concise name for your guide.
        </FieldDescription>
      </div>

      <Input
        id="title"
        type="text"
        autoComplete="title"
        maxLength={100}
        placeholder="Choose a title. (Maximum 100 characters)."
        className="h-10 rounded-md"
        required
        autoFocus={autoFocus}
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
      />
    </Field>
  );
};
