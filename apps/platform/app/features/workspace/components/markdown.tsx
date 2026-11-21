import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";

import { cn } from "@/lib/utils";

import { CodeFence } from "./markdown-blocks";
import { externalHref, previewPath } from "./markdown-links";

/** What reply links may open; handlers are read when a link is clicked. */
const MarkdownLinkContext = createContext<{
  handlers: { current: { onOpenPreview?: (path: string) => void } };
  previewOrigin: string | undefined;
  canOpenPreview: boolean;
}>({
  handlers: { current: {} },
  previewOrigin: undefined,
  canOpenPreview: false,
});

const MARKDOWN_LINK_CLASS =
  "rounded-sm break-words text-primary underline underline-offset-2 outline-none transition-colors duration-150 ease-out hover:text-primary/80 focus-visible:ring-2 focus-visible:ring-ring/50";

/** Web links open in a new tab; the thread's preview opens in the Preview tab. */
function MarkdownLink({
  href,
  title,
  children,
}: {
  href?: string;
  title?: string;
  children?: ReactNode;
}) {
  const { handlers, previewOrigin, canOpenPreview } = useContext(MarkdownLinkContext);
  const target = externalHref(href ?? "");
  if (!target) return <span>{children}</span>;
  const path = previewPath(target, previewOrigin);
  if (path !== null && canOpenPreview)
    return (
      <button
        type="button"
        className={MARKDOWN_LINK_CLASS}
        title="Open in Preview"
        onClick={() => handlers.current.onOpenPreview?.(path)}
      >
        {children}
      </button>
    );
  return (
    <a
      href={target}
      className={MARKDOWN_LINK_CLASS}
      target="_blank"
      rel="noreferrer noopener"
      title={title}
    >
      {children}
    </a>
  );
}

/**
 * Transcript prose renderer: react-markdown with our palette via component overrides. Raw HTML in
 * agent output renders as text, never DOM.
 */
const components: Components = {
  p: ({ node: _node, ...props }) => <p className="my-2 first:mt-0 last:mb-0" {...props} />,
  code: ({ node: _node, className, ...props }) => (
    <code
      {...props}
      className={cn("rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs break-words", className)}
    />
  ),
  pre({ node }) {
    const code = node?.children[0];
    if (code?.type !== "element" || code.tagName !== "code") return null;
    const language = String(code.properties.className ?? "").match(/\blanguage-(\S+)/)?.[1];
    const source = code.children
      .map((child) => (child.type === "text" ? child.value : ""))
      .join("");
    return <CodeFence code={source.replace(/\n$/, "")} language={language ?? "plaintext"} />;
  },
  ul: ({ node: _node, ...props }) => (
    <ul className="my-2 flex list-disc flex-col gap-1 pl-5 first:mt-0 last:mb-0" {...props} />
  ),
  ol: ({ node: _node, ...props }) => (
    <ol className="my-2 flex list-decimal flex-col gap-1 pl-5 first:mt-0 last:mb-0" {...props} />
  ),
  blockquote: ({ node: _node, ...props }) => (
    <blockquote
      className="my-2 border-l-2 border-border pl-3 text-muted-foreground first:mt-0 last:mb-0"
      {...props}
    />
  ),
  h1: ({ node: _node, ...props }) => (
    <h1 className="my-3 text-base font-semibold first:mt-0 last:mb-0" {...props} />
  ),
  h2: ({ node: _node, ...props }) => (
    <h2 className="my-2.5 text-sm font-semibold first:mt-0 last:mb-0" {...props} />
  ),
  h3: ({ node: _node, ...props }) => (
    <h3 className="my-2 text-sm font-medium first:mt-0 last:mb-0" {...props} />
  ),
  h4: ({ node: _node, ...props }) => (
    <h4
      className="my-2 text-sm font-medium text-muted-foreground first:mt-0 last:mb-0"
      {...props}
    />
  ),
  hr: () => <hr className="my-3 border-border/60 first:mt-0 last:mb-0" />,
  a: ({ href, title, children }) => (
    <MarkdownLink href={href} title={title}>
      {children}
    </MarkdownLink>
  ),
};

export function MarkdownText({
  text,
  onOpenPreview,
  previewOrigin,
}: {
  text: string;
  onOpenPreview?: (path: string) => void;
  /** The thread's preview origin, so links to it open in Preview too. */
  previewOrigin?: string;
}) {
  // Handlers are read when a link is clicked, so a parent's fresh closures on every transcript
  // update do not re-render the reply.
  const handlers = useRef({ onOpenPreview });
  useLayoutEffect(() => {
    handlers.current = { onOpenPreview };
  });
  const canOpenPreview = onOpenPreview !== undefined;
  const linkSettings = useMemo(
    () => ({ handlers, previewOrigin, canOpenPreview }),
    [previewOrigin, canOpenPreview],
  );
  return (
    <MarkdownLinkContext value={linkSettings}>
      <Markdown skipHtml disallowedElements={["img"]} components={components}>
        {text}
      </Markdown>
    </MarkdownLinkContext>
  );
}
