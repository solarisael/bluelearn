import { Suspense, lazy, useEffect, useState } from "react";

const Editor = lazy(() => import("../editor/Editor"));

type PropTypes = {
  body: string;
  onBodyChange: (body: string) => void;
  onUploadImage?: (file: File) => Promise<string>;
  autoFocus?: boolean;
};

export const Content = ({
  body,
  onBodyChange,
  onUploadImage,
  autoFocus,
}: PropTypes) => {
  const [mounted, setMounted] = useState(false);
  // Only the first render decides, so typing elsewhere never pulls the cursor in.
  const [focusOnOpen] = useState(autoFocus);

  useEffect(() => {
    setMounted(true);
  }, []);

  return mounted ? (
    <Suspense fallback={<EditorFallback />}>
      <Editor
        value={body}
        onChange={onBodyChange}
        onUploadImage={onUploadImage}
        autoFocus={focusOnOpen}
      />
    </Suspense>
  ) : (
    <EditorFallback />
  );
};

const EditorFallback = () => {
  return (
    <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
      Loading Editor...
    </div>
  );
};
