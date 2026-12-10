import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";

export function GuideSummary({
  value,
  onChange,
  invalid,
  suggested,
}: {
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  suggested?: boolean;
}) {
  const id = useId();
  return (
    <Field>
      <div className="flex items-center gap-2">
        <FieldLabel htmlFor={id}>Summary</FieldLabel>
        {suggested && <Badge id={`${id}-suggested`}>Suggested</Badge>}
      </div>
      <textarea
        id={id}
        className="w-full resize-y rounded-md border border-input bg-input/20 p-2 text-sm"
        rows={2}
        placeholder="Write a summary for your guide."
        value={value}
        aria-invalid={invalid || undefined}
        aria-describedby={
          invalid ? `${id}-error` : suggested ? `${id}-suggested` : undefined
        }
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid && <FieldError id={`${id}-error`}>Add a summary.</FieldError>}
    </Field>
  );
}
