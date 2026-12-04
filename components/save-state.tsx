"use client";
// Where an autosave stands (components/use-autosave.ts), in place of the old Save buttons.
import { Check, CircleAlert, LoaderCircle } from "lucide-react";
import type { SaveState as State } from "@/components/use-autosave";

export function SaveState({ state, error }: { state: State; error: string | null }) {
  if (state === "error") return <span role="status" className="inline-flex items-center gap-1.5 text-sm text-bad" title={error ?? undefined}><CircleAlert className="size-4 shrink-0" aria-hidden />Not saved: {error}</span>;
  if (state === "saved") return <span role="status" className="inline-flex items-center gap-1.5 text-sm text-soft"><Check className="size-4 shrink-0 text-good" aria-hidden />All changes saved</span>;
  return <span role="status" className="inline-flex items-center gap-1.5 text-sm text-soft"><LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />Saving…</span>;
}
