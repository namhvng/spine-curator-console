"use client";
import { useEffect } from "react";
import { reportError } from "@/lib/api";

export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportError("render_error", error.message, { digest: error.digest }, error.stack), [error]);
  return (
    <section className="page wrap">
      <div className="card">
        <div className="empty">
          <b>Something went wrong on this page.</b>
          It has been reported.{" "}
          <button className="sbtn" onClick={reset}>Try again</button>
        </div>
      </div>
    </section>
  );
}
