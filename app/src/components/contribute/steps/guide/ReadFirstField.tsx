import { X } from "lucide-react";
import { useState } from "react";
import { normalizeTodoTitle, requestSchema } from "@bluelearn/schemas";
import type { GuideContribution } from "@/types/contributions";

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

type GuideOption = {
  slug: string | null;
  title: string | null;
  summary: string | null;
};

type PropTypes = {
  prereqs: GuideContribution["prereqs"];
  requests: GuideContribution["requests"];
  onChange: (
    update: Pick<Partial<GuideContribution>, "prereqs" | "requests">
  ) => void;
  guides: Array<GuideOption>;
};

/**
 * the guides a reader should read before this one: published guides, and
 * missing guides that become requests when this guide is sent
 */
export const ReadFirstField = ({
  prereqs,
  requests,
  onChange,
  guides,
}: PropTypes) => {
  const [request, setRequest] = useState<{
    title: string;
    summary: string;
  }>({ title: "", summary: "" });

  const [requestError, setRequestError] = useState<{
    field: "title" | "summary";
    message: string;
  } | null>(null);

  return (
    <div className="py-2">
      <div className="py-2">
        <h2 className="font-mono text-[14px] tracking-[0.08em] text-muted-foreground uppercase">
          Read first
        </h2>

        <p className="py-1 text-xs text-muted-foreground">
          Guides a reader should read and understand before this one.
        </p>

        <Separator />
      </div>

      <Field className="py-2">
        <div className="space-y-1">
          <FieldLabel className="font-mono tracking-[0.08em] uppercase">
            Existing Guides
          </FieldLabel>

          <FieldDescription className="text-xs">
            Select from existing guides.
          </FieldDescription>
        </div>

        <Combobox
          multiple
          items={guides
            .filter(
              (guide): guide is GuideOption & { slug: string } => !!guide.slug
            )
            .map((guide) => ({
              value: guide.slug,
              label: guide.title ?? guide.slug,
              description: guide.summary ?? undefined,
            }))}
          value={prereqs}
          onValueChange={(ids) => onChange({ prereqs: ids })}
        />
      </Field>

      <Field className="py-2">
        <div className="space-y-1">
          <FieldLabel className="font-mono tracking-[0.08em] uppercase">
            Missing Guides
          </FieldLabel>

          <FieldDescription className="text-xs">
            Name a guide that doesn't exist yet. Sending this guide asks someone
            to write it.
          </FieldDescription>
        </div>

        <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <Input
            id="requests"
            type="text"
            maxLength={50}
            placeholder="Enter the title of the missing guide."
            className={cn(
              "h-10",
              requestError && "outline-2 outline-offset-2 outline-destructive"
            )}
            value={request.title}
            onChange={(e) => {
              setRequestError(null);

              setRequest((prev) => ({
                ...prev,
                title: e.target.value,
              }));
            }}
            aria-invalid={!!requestError}
            aria-describedby={requestError ? "request-error" : undefined}
          />

          <Input
            id="request-summary"
            type="text"
            maxLength={500}
            placeholder="Enter a summary of the missing guide."
            className={cn(
              "h-10",
              requestError && "outline-2 outline-offset-2 outline-destructive"
            )}
            value={request.summary}
            onChange={(e) => {
              setRequestError(null);

              setRequest((prev) => ({
                ...prev,
                summary: e.target.value,
              }));
            }}
            aria-invalid={!!requestError}
            aria-describedby={requestError ? "request-error" : undefined}
          />

          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="btn-sec h-10 w-full rounded-md sm:w-24"
            onClick={() => {
              const result = requestSchema.safeParse(request);
              if (!result.success) {
                const issue = result.error.issues[0];

                const field = issue.path[0] === "summary" ? "summary" : "title";

                setRequestError({ field, message: issue.message });
                return;
              }

              const normalizedTitle = normalizeTodoTitle(result.data.title);

              const alreadyExists = requests.some(
                (todo) => normalizeTodoTitle(todo.title) === normalizedTitle
              );

              if (alreadyExists) {
                setRequestError({
                  field: "title",
                  message: "A missing guide with this title is already listed.",
                });

                return;
              }

              onChange({ requests: [...requests, result.data] });

              setRequest({ title: "", summary: "" });

              setRequestError(null);
            }}
          >
            Add Guide
          </Button>
        </div>

        <FieldError id="request-error">
          {requestError ? requestError.message : null}
        </FieldError>
      </Field>

      {requests.length > 0 && (
        <div className="flex flex-col gap-2 px-1">
          {requests.map((todo, index) => (
            <div
              key={`${todo.title}-${index}`}
              className="flex h-auto w-full items-start justify-between gap-1.5 rounded-md border border-input/20 px-3 py-1.5 text-left break-words whitespace-normal"
            >
              <span className="min-w-0 flex-1 pr-2">
                <div className="break-words">
                  <div>
                    <span className="font-semibold">{todo.title}</span>
                  </div>

                  {todo.summary && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      {todo.summary}
                    </div>
                  )}
                </div>
              </span>

              <button
                type="button"
                aria-label={`Remove ${todo.title}`}
                className="flex-shrink-0 rounded-full bg-transparent p-1.5 text-muted-foreground filter transition duration-150 outline-none hover:scale-105 hover:bg-muted/10 hover:text-foreground hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                onClick={() =>
                  onChange({
                    requests: requests.filter((_, i) => i !== index),
                  })
                }
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
