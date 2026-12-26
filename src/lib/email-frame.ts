/**
 * Pure helpers for the sandboxed email iframe (no imports; testable outside Next).
 */

/** True if the HTML would load anything remote (images, CSS backgrounds). */
export function hasRemoteContent(html: string): boolean {
  return (
    /<img\b[^>]*\bsrc\s*=\s*["']?\s*https?:/i.test(html) ||
    /url\(\s*["']?\s*https?:/i.test(html) ||
    /\bbackground\s*=\s*["']?\s*https?:/i.test(html)
  );
}

export function buildSrcDoc(html: string, showImages: boolean): string {
  // The frame's own CSP: no scripts, no forms, and no network loads at all
  // until the user opts into remote images (which also blocks tracking pixels).
  const csp = [
    "default-src 'none'",
    "script-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src data:${showImages ? " https: http:" : ""}`,
    `font-src data:${showImages ? " https:" : ""}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<base target="_blank">
<style>
  html, body { margin: 0; padding: 0; background: #fff; color: #111; }
  body { padding: 16px; font: 14px/1.5 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; }
</style></head><body>${html}</body></html>`;
}
