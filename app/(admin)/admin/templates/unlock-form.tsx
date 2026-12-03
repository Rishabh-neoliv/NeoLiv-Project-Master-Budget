"use client";
// The lock in front of Master templates: a master admin re-enters their own password, then the page opens for 15
// minutes (lib/server/master.ts). "Lock now" closes it straight away.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function UnlockForm({ email, minutes }: { email: string; minutes: number }) {
  const router = useRouter();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/admin/templates/unlock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { setError(out.error || "Couldn't unlock."); return; }
      setPw("");
      router.refresh();
    } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="grid max-w-md gap-4 rounded-xl border border-line bg-sheet p-6">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-amber-soft text-amber"><LockKeyhole className="size-5" aria-hidden /></span>
        <div className="grid gap-1">
          <h2 className="font-semibold">Master templates are locked</h2>
          <p className="text-sm text-soft">They hold the master rates. Enter the password you sign in with to open them for {minutes} minutes.</p>
        </div>
      </div>
      {/* the email is there for password managers; it can't be changed */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <div className="grid gap-1.5">
        <Label htmlFor="master-pw">Your password</Label>
        <Input id="master-pw" type="password" autoComplete="current-password" required autoFocus value={pw} onChange={(e) => setPw(e.target.value)} className="bg-sheet" aria-invalid={!!error} aria-describedby={error ? "master-pw-error" : undefined} />
        {error && <p id="master-pw-error" className="text-sm text-bad">{error}</p>}
      </div>
      <Button type="submit" disabled={busy || !pw} className="w-fit">{busy ? "Checking…" : "Unlock"}</Button>
    </form>
  );
}

export function LockNow({ until }: { until: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <span className="flex items-center gap-2 text-sm text-soft">
      Unlocked until {until}
      <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
        setBusy(true);
        await fetch("/api/admin/templates/unlock", { method: "DELETE" }).catch(() => null);
        toast.success("Master templates locked.");
        router.refresh();
      }}><LockKeyhole className="size-3.5" aria-hidden />Lock now</Button>
    </span>
  );
}
