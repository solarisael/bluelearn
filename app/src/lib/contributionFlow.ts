// flow definitions
export const flows = {
  guide: [
    // Write keeps the old "guide-info" id, which SelectDraftModal and older
    // URLs still write.
    { id: "guide-info", title: "Write" },
    { id: "guide-details", title: "Details" },
    { id: "preview-guide", title: "Preview" },
  ],

  variant: [
    { id: "variant-info", title: "Variant Info" },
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
