"use client";
import { useEffect } from "react";
import { reportError } from "@/lib/api";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportError("fatal_error", error.message, { digest: error.digest }, error.stack), [error]);
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: 40 }}>
        <h2>Spine hit an error</h2>
        <p>It has been reported.</p>
        <button onClick={reset}>Try again</button>
      </body>
    </html>
  );
}
