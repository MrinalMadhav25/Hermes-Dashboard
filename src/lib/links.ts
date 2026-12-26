import { Parser } from "htmlparser2";
import { trimUrl, URL_RE } from "./text";

/**
 * Extracts useful links ({text, url}) from an email for the agent API:
 * anchor text + href from the HTML part (or URLs from plain text as a fallback),
 * with tracking params stripped, duplicates removed, and unsubscribe/footer/social links dropped.
 */

export type EmailLink = { text: string; url: string };

const MAX_LINKS = 100;
const MAX_TEXT = 200;

const INVISIBLE_RE =
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u206a-\u206f\u3164\ufeff\uffa0]/g;

function cleanLinkText(text: string): string {
  const t = text.replace(INVISIBLE_RE, "").replace(/\s+/g, " ").trim();
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1)}…` : t;
}

// ---------------------------------------------------------------------------
// URL cleanup
// ---------------------------------------------------------------------------

const TRACKING_PARAMS = new Set(
  [
    // LinkedIn
    "trackingid", "refid", "trk", "trkemail", "lipi", "midtoken", "midsig", "eid", "otptoken", "loid",
    // ad / click ids
    "fbclid", "gclid", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "igshid", "twclid", "ttclid", "li_fat_id",
    // email platforms (Mailchimp, HubSpot, Marketo, Klaviyo, Braze, SendGrid, Salesforce, Oracle)
    "mc_cid", "mc_eid", "_hsenc", "_hsmi", "__hstc", "__hssc", "__hsfp", "hsctatracking", "mkt_tok",
    "_kx", "_ke", "ck_subscriber_id", "vero_id", "vero_conv", "sc_cid", "et_rid", "et_cid", "elqtrackid", "elqtrack",
    // generic referral / email-source markers
    "ref_src", "ref_url", "ref_ctx_id", "email_source", "emailsource", "email_id", "cmpid", "campaign_id",
  ].map((p) => p.toLowerCase()),
);

function isTrackingParam(name: string): boolean {
  const n = name.toLowerCase();
  return n.startsWith("utm_") || n.startsWith("pk_") || n.startsWith("mtm_") || TRACKING_PARAMS.has(n);
}

/** Absolute http(s) URL with tracking params removed, or null if not a web link. */
export function cleanUrl(href: string): string | null {
  let u: URL;
  try {
    u = new URL(href.trim().replace(/^www\./i, "https://www."));
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  for (const key of [...u.searchParams.keys()]) if (isTrackingParam(key)) u.searchParams.delete(key);
  return u.toString();
}

// ---------------------------------------------------------------------------
// Filtering
// ---------------------------------------------------------------------------

const SOCIAL_HOSTS = [
  "facebook.com", "fb.com", "twitter.com", "x.com", "instagram.com", "youtube.com", "youtu.be",
  "tiktok.com", "pinterest.com", "threads.net", "t.me", "whatsapp.com", "snapchat.com", "medium.com",
  "apps.apple.com", "itunes.apple.com", "play.google.com",
];

const FOOTER_URL_RE =
  /unsubscribe|opt-?out|optout|\/psettings\/|email-?pref|notification-?settings|subscription-?center|manage-?(preferences|subscriptions)|\/legal\b|\/privacy|\/terms\b|\/cookie|\/accessibility|\/user-agreement|\/help\/|webview|view-?in-?browser|view-?online|\/survey\b/i;

const FOOTER_TEXT_RE =
  /^(unsubscribe.*|.*\bunsubscribe\b.*|opt[ -]?out|manage (your )?(email |notification )?(preferences|settings|subscriptions)|update (your )?preferences|email (preferences|settings)|notification settings|privacy( policy| statement| notice)?|terms( of (service|use))?|terms (&|and) conditions|user agreement|cookie( policy)?|copyright( policy)?|accessibility|legal|help( center)?|help & support|support|contact( us)?|about( us)?|view (this email )?(in (your )?browser|online)|web version|forward( to a friend)?|download( the)? app|get the app|learn why we included this.*|report (this|spam).*|feedback)$/i;

// Most marketing mail wraps every link in a click-tracking redirect (tr.naukri.com, click.discord.com…),
// so the URL says nothing about the destination; these text rules catch footer links regardless.
const SOCIAL_TEXT_RE =
  /^(follow us on )?(facebook|x|twitter|instagram|youtube|twitch|tiktok|pinterest|linkedin|threads|whatsapp|telegram|discord|reddit|snapchat|medium|github)( (icon|logo|page))?$/i;
const HANDLE_RE = /^@[\w.]+$/;
const FOOTER_PHRASE_RE =
  /\b(app store|google play|play store)\b|^download (the |our )?\w*( app)?$|^report (a problem|abuse|spam|this)|security advice|^(customer |learner )?(help|support)( center| centre| team)?\.?$|contact (our )?support|feedback (site|form)|^give (us )?feedback|join (our )?(channel|community)( icon)?$/i;

function hostMatches(host: string, domains: string[]) {
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

function isUnwanted(link: EmailLink): boolean {
  const u = new URL(link.url);
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  if (hostMatches(host, SOCIAL_HOSTS)) return true;
  // LinkedIn company/school pages are footer "follow us" links; job links (/jobs/, /comm/jobs/) are kept.
  if (hostMatches(host, ["linkedin.com"]) && /^\/(comm\/)?(company|showcase|school)\//i.test(u.pathname)) return true;
  if (FOOTER_URL_RE.test(u.pathname + u.search)) return true;
  // Text-less links (logos, spacer images) tell the agent nothing.
  if (!link.text) return true;
  const text = link.text.replace(/[.!»›>]+$/, "").trim();
  if ([FOOTER_TEXT_RE, SOCIAL_TEXT_RE, HANDLE_RE, FOOTER_PHRASE_RE].some((re) => re.test(text))) return true;
  return false;
}

/** Dedupes by URL (keeping the first non-empty text), filters footer/social links, caps the list. */
function finalize(raw: { text: string; href: string }[]): EmailLink[] {
  const byUrl = new Map<string, EmailLink>();
  for (const r of raw) {
    const url = cleanUrl(r.href);
    if (!url) continue;
    const text = cleanLinkText(r.text);
    const existing = byUrl.get(url);
    if (existing) {
      if (!existing.text && text) existing.text = text;
      continue;
    }
    byUrl.set(url, { text, url });
  }
  return [...byUrl.values()].filter((l) => !isUnwanted(l)).slice(0, MAX_LINKS);
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

/** Anchors from HTML. Image-only anchors use the image's alt text (or the anchor's title/aria-label). */
export function extractLinksFromHtml(html: string): EmailLink[] {
  const raw: { text: string; href: string }[] = [];
  let current: { href: string; text: string; fallback: string } | null = null;
  let skipDepth = 0; // inside <style>/<script>

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (name === "style" || name === "script") skipDepth++;
        if (name === "a" && attribs.href) {
          if (current) raw.push({ href: current.href, text: current.text || current.fallback });
          current = { href: attribs.href, text: "", fallback: attribs["aria-label"] || attribs.title || "" };
        } else if (name === "img" && current && !current.fallback) {
          current.fallback = attribs.alt || attribs.title || "";
        } else if (name === "br" && current) {
          current.text += " ";
        }
      },
      ontext(text) {
        if (current && skipDepth === 0) current.text += text;
      },
      onclosetag(name) {
        if (name === "style" || name === "script") skipDepth = Math.max(0, skipDepth - 1);
        if (name === "a" && current) {
          raw.push({ href: current.href, text: current.text.trim() ? current.text : current.fallback });
          current = null;
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  return finalize(raw);
}

/** Fallback for plain-text mail: each URL, with the rest of its line as the text. */
export function extractLinksFromText(text: string): EmailLink[] {
  const raw: { text: string; href: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const urls = [...line.matchAll(URL_RE)].map((m) => trimUrl(m[0]));
    if (urls.length === 0) continue;
    let label = line;
    for (const u of urls) label = label.replace(u, " ");
    label = label
      .replace(/[[\]<>()]/g, " ")
      .replace(/^[\s:;,.|–—-]+|[\s:;,.|–—-]+$/g, "");
    for (const u of urls) raw.push({ href: u, text: label });
  }
  return finalize(raw);
}

/** Links from the HTML part when there is one, otherwise from the plain-text body. */
export function extractLinks(html: string | null, plainText: string): EmailLink[] {
  return html ? extractLinksFromHtml(html) : extractLinksFromText(plainText);
}
