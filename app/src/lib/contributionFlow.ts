// flow definitions
export const flows = {
  guide: [
    // Write keeps the old "guide-info" id, which SelectDraftModal and older
    // URLs still write.
    { id: "guide-info", title: "Write" },
    { id: "guide-check", title: "Check" },
  ],

  variant: [
    { id: "variant-info", title: "Another Take" },
    { id: "preview-variant", title: "Preview" },
  ],

  objective: [
    { id: "objective-details", title: "Objective Details" },
    { id: "objective-design", title: "Objective Design" },
    { id: "target-ordering", title: "Order Target Guides" },
    { id: "objective-ordering", title: "Order Guides" },
    { id: "preview-objective", title: "Preview" },
  ],

  "guide-request": [
    { id: "guide-request-details", title: "Guide Request Details" },
  ],
} as const;

// The page to come back to after signing in from Contribute. It leaves out the
// request seed: that would start a fresh guide over the one she wrote, which
// this browser already keeps.
export function contributeReturnAddress(pathname: string, searchStr: string) {
  const back = new URLSearchParams(searchStr);
  back.delete("todoTitle");
  back.delete("todoSummary");
  const query = back.toString();

  return query ? `${pathname}?${query}` : pathname;
}
