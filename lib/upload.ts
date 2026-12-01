// Browser side of an upload: send the file to the one-time link the app's API handed out (lib/server/storage.ts).
// A plain PUT, so it doesn't depend on which storage service is behind the link (Supabase today, Azure later).
export interface UploadLink { path: string; url: string; headers: Record<string, string> }

export async function uploadToLink(link: UploadLink, file: Blob) {
  const res = await fetch(link.url, { method: "PUT", headers: link.headers, body: file });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text;
    try { const j = JSON.parse(text); message = j.message || j.error || text; } catch { /* plain text */ }
    throw new Error(`The upload didn't go through (${res.status})${message ? `: ${message}` : ""}.`);
  }
}
