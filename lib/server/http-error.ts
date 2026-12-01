// An error with the HTTP status the API should answer with. Its own file so the storage door (storage.ts) can use it
// without importing data.ts (which uses storage.ts). Most code imports it from data.ts, which re-exports it.
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
