"use client";

import { Notice } from "@/ui/primitives";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="page">
      <Notice tone="danger" title="Something went wrong" role="alert">
        <p>The page could not be loaded. No changes were made.</p>
        {error.digest && <p className="faint">Reference: {error.digest}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-secondary btn-small" onClick={reset}>
            Try again
          </button>
        </div>
      </Notice>
    </main>
  );
}
