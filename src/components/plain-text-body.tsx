"use client";

import { useMemo, type ReactNode } from "react";
import { collapseBlankLines, domainOf, hrefOf, trimUrl, URL_RE } from "@/lib/text";

/** Turns URLs into short "domain ↗" links. Everything else stays escaped text. */
function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const url = trimUrl(match[0]);
    const href = hrefOf(url);
    if (!href) continue;
    let start = match.index;
    let end = start + url.length;
    // html-to-text renders links as "Text [https://…]": drop the brackets around a lone URL.
    if (text[start - 1] === "[" && text[end] === "]") {
      start -= 1;
      end += 1;
    }
    if (start < last) continue;
    out.push(text.slice(last, start));
    out.push(
      <a
        key={start}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={href}
        className="whitespace-nowrap rounded bg-indigo-500/10 px-1 text-indigo-300 hover:bg-indigo-500/20 hover:text-indigo-200"
      >
        {domainOf(href)} ↗
      </a>,
    );
    last = end;
  }
  out.push(text.slice(last));
  return out;
}

export function PlainTextBody({ text }: { text: string }) {
  const content = useMemo(() => linkify(collapseBlankLines(text)), [text]);
  return (
    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-zinc-200">
      {text.trim() ? content : "(no text content)"}
    </pre>
  );
}
