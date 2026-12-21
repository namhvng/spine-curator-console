"use client";
import { useEffect } from "react";
import { reportError } from "@/lib/api";

/** Sends uncaught browser errors to /api/errors. */
export function ErrorReporter() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      if (!e.message || e.message === "Script error.") return;
      reportError("window_error", e.message, { file: e.filename, line: e.lineno }, e.error?.stack);
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason;
      const msg = r instanceof Error ? r.message : String(r);
      if (/user rejected|user denied|rejected the request/i.test(msg)) return;
      reportError("unhandled_rejection", msg, undefined, r instanceof Error ? r.stack : undefined);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
