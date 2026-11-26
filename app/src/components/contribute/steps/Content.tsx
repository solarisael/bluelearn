import { Suspense, lazy, useEffect, useRef, useState } from "react";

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
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // The editor loads lazily, so its writing surface appears a few renders later.
  useEffect(() => {
    const container = containerRef.current;

    if (!focusOnOpen || !container) {
      return;
    }

    const focusSurface = () => {
      const surface = container.querySelector<HTMLElement>(
        '[contenteditable="true"]'
      );
      surface?.focus();
      return !!surface;
    };

    if (focusSurface()) {
      return;
    }

    const observer = new MutationObserver(() => {
      if (focusSurface()) {
        observer.disconnect();
      }
    });
    observer.observe(container, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [focusOnOpen]);

  return (
    <div ref={containerRef}>
      {mounted ? (
        <Suspense fallback={<EditorFallback />}>
          <Editor
            value={body}
            onChange={onBodyChange}
            onUploadImage={onUploadImage}
          />
        </Suspense>
      ) : (
        <EditorFallback />
      )}
    </div>
  );
};

const EditorFallback = () => {
  return (
    <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
      Loading Editor...
    </div>
  );
};
