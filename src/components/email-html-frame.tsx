"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildSrcDoc } from "@/lib/email-frame";

export { hasRemoteContent } from "@/lib/email-frame";

/**
 * Renders already-sanitized email HTML in a sandboxed iframe.
 * sandbox: no allow-scripts. allow-same-origin only lets *this* page measure the
 * content height (the email itself can't run code); popups let links open in a new tab.
 */
export function EmailHtmlFrame({ html, showImages }: { html: string; showImages: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(400);
  const srcDoc = useMemo(() => buildSrcDoc(html, showImages), [html, showImages]);

  const measure = useCallback(() => {
    const doc = ref.current?.contentDocument;
    if (doc?.documentElement) setHeight(Math.max(120, doc.documentElement.scrollHeight));
  }, []);

  // Re-measure when the email's layout changes (e.g. images finish loading).
  const observer = useRef<ResizeObserver | null>(null);
  const onLoad = useCallback(() => {
    measure();
    observer.current?.disconnect();
    const body = ref.current?.contentDocument?.body;
    if (body && typeof ResizeObserver !== "undefined") {
      observer.current = new ResizeObserver(measure);
      observer.current.observe(body);
    }
  }, [measure]);
  useEffect(() => () => observer.current?.disconnect(), []);

  return (
    <iframe
      ref={ref}
      title="Email content"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      onLoad={onLoad}
      style={{ height }}
      className="w-full rounded-md border border-zinc-800 bg-white"
    />
  );
}
