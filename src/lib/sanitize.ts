import "server-only";
import sanitizeHtml from "sanitize-html";

/**
 * Sanitizes email HTML for display in a sandboxed iframe.
 * Removes scripts, event handlers, forms, embeds, <meta>/<link>/<base> and non-http(s) links.
 * Formatting (tables, inline styles, <style> blocks) is kept. Remote loads are additionally
 * blocked by the iframe's CSP until the user clicks "Show images" (see email-html-frame.tsx).
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    "img",
    "style",
    "center",
    "font",
    "big",
    "del",
    "ins",
    "strike",
  ],
  // <style> is safe here: no scripts can run in the frame (sandbox + CSP script-src 'none').
  allowVulnerableTags: true,
  allowedAttributes: {
    "*": ["style", "class", "align", "valign", "width", "height", "bgcolor", "border", "dir", "lang", "title"],
    a: ["href", "name", "target", "rel"],
    img: ["src", "alt", "width", "height"],
    font: ["face", "size", "color"],
    table: ["cellpadding", "cellspacing", "background"],
    td: ["colspan", "rowspan", "nowrap", "background"],
    th: ["colspan", "rowspan", "nowrap", "background"],
    col: ["span"],
    colgroup: ["span"],
  },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedSchemesByTag: { img: ["http", "https", "data", "cid"] },
  allowProtocolRelative: false,
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer" },
    }),
  },
};

export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, OPTIONS).trim();
}
