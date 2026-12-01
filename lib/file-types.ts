// Which files a project's Files tab takes (security review, 2026-12-01): office documents, drawings, images, archives.
// Anything else (web pages, scripts, programs) is refused, and the contents must match the name: a file called
// "report.pdf" has to start like a PDF. Downloads always save as a file (lib/server/download.ts), never open in the app.
// Shared by the browser (file picker, early message) and the server (the real check).

/** Extension → how the file's first bytes start (null: plain text, checked for web-page content instead). */
const KINDS: Record<string, number[][] | null> = {
  pdf: [[0x25, 0x50, 0x44, 0x46]], // %PDF
  xlsx: [[0x50, 0x4b]], xlsm: [[0x50, 0x4b]], docx: [[0x50, 0x4b]], pptx: [[0x50, 0x4b]], zip: [[0x50, 0x4b]], kmz: [[0x50, 0x4b]], // zip-based
  xls: [[0xd0, 0xcf, 0x11, 0xe0]], doc: [[0xd0, 0xcf, 0x11, 0xe0]], ppt: [[0xd0, 0xcf, 0x11, 0xe0]], // old Office
  png: [[0x89, 0x50, 0x4e, 0x47]], jpg: [[0xff, 0xd8, 0xff]], jpeg: [[0xff, 0xd8, 0xff]], webp: [[0x52, 0x49, 0x46, 0x46]],
  dwg: [[0x41, 0x43, 0x31, 0x30]], // AC10..
  csv: null, txt: null, dxf: null, kml: null,
};

export const ALLOWED_EXTENSIONS = Object.keys(KINDS);
/** For <input type="file" accept=…>. */
export const FILE_ACCEPT = ALLOWED_EXTENSIONS.map((e) => "." + e).join(",");
export const ALLOWED_TEXT = "PDF, Excel, Word, PowerPoint, CSV, text, images (PNG, JPG, WebP), drawings (DWG, DXF, KML/KMZ) and ZIP";

export const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");
export const allowedName = (name: string) => extOf(name) in KINDS;

/** Null when the contents fit the name; otherwise why the file is refused. */
export function contentProblem(name: string, bytes: Uint8Array): string | null {
  const ext = extOf(name);
  if (!(ext in KINDS)) return `“${name}” isn't a file type the Files tab takes (${ALLOWED_TEXT}).`;
  const starts = KINDS[ext];
  if (starts === null) {
    const head = new TextDecoder().decode(bytes.slice(0, 2048)).toLowerCase();
    return /<\s*(html|script|iframe|svg|object|embed)\b/.test(head) ? `“${name}” contains web-page code, so it was refused.` : null;
  }
  if (!bytes.length) return `“${name}” is empty.`;
  return starts.some((s) => s.every((b, i) => bytes[i] === b)) ? null : `“${name}” doesn't look like a real .${ext} file, so it was refused.`;
}
