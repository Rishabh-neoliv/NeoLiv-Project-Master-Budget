// The one door to file storage (Azure move, stage 1, 2026-12-01: docs/Azure move plan.md). Every upload, download,
// delete and listing of the three private stores goes through here, so moving from Supabase Storage to Azure Blob
// Storage means changing this file only:
//   files      documents uploaded to a project's Files tab
//   templates  master template workbooks (real rates: only the app's server reads them)
//   versions   the frozen revision workbooks (R0, R1, …)
// Today: Supabase Storage with the secret key. Callers must have checked the person first.
// Browser uploads use a one-time upload link: a web address plus the headers to send the file with (a plain PUT, see
// lib/upload.ts). Azure Blob Storage works the same way (a SAS link and an "x-ms-blob-type" header).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { HttpError } from "./http-error";

export type Store = "files" | "templates" | "versions";

/** Where and how the browser sends one file. */
export interface UploadLink { path: string; url: string; headers: Record<string, string> }

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const XLSX_TYPE = XLSX;

const bucket = (store: Store) => createAdminClient().storage.from(store);

/** A missing file becomes a 404 with `notThere`; anything else a 500. */
function storageError(error: unknown, notThere = "This file is no longer available."): HttpError {
  const e = error as { message?: string; statusCode?: string; status?: number; code?: string } | null;
  const gone = !!e && (e.statusCode === "404" || e.status === 404 || e.code === "NoSuchKey" || /not\s*found|no such|does not exist/i.test(e.message ?? ""));
  return new HttpError(gone ? 404 : 500, gone ? notThere : e?.message || "Couldn't reach file storage.");
}

/** A one-time link for the browser to upload one new file to `path` (it can't overwrite an existing file). */
export async function uploadLink(store: Store, path: string, contentType?: string): Promise<UploadLink> {
  const { data, error } = await bucket(store).createSignedUploadUrl(path);
  if (error || !data) throw new HttpError(500, "Couldn't prepare the upload: " + (error?.message ?? "unknown error"));
  return { path: data.path, url: data.signedUrl, headers: { "content-type": contentType || "application/octet-stream", "x-upsert": "false" } };
}

/** Store bytes from the server. `overwrite` replaces a file already at `path`. */
export async function putFile(store: Store, path: string, bytes: Uint8Array | Blob, contentType: string, overwrite = false) {
  const { error } = await bucket(store).upload(path, bytes, { contentType, upsert: overwrite });
  if (error) throw new HttpError(500, "Couldn't store the file: " + error.message);
}

/** A stored file's bytes and type. Missing: 404 with `notThere`. */
export async function getFile(store: Store, path: string, notThere?: string): Promise<{ bytes: Uint8Array; type: string }> {
  const { data, error } = await bucket(store).download(path);
  if (error || !data) throw storageError(error, notThere);
  return { bytes: new Uint8Array(await data.arrayBuffer()), type: data.type };
}

/** Delete files (paths that aren't there are ignored). */
export async function removeFiles(store: Store, paths: string[]) {
  const list = paths.filter(Boolean);
  if (!list.length) return;
  const { error } = await bucket(store).remove(list);
  if (error) throw new HttpError(500, "Couldn't delete the file: " + error.message);
}

/** The files directly inside `folder`, with when each was stored. */
export async function listFiles(store: Store, folder: string, limit = 100): Promise<{ path: string; createdAt: string | null }[]> {
  const { data, error } = await bucket(store).list(folder, { limit });
  if (error) throw new HttpError(500, "Couldn't list stored files: " + error.message);
  return (data ?? []).filter((o) => o.id).map((o) => ({ path: `${folder}/${o.name}`, createdAt: o.created_at ?? null }));
}
