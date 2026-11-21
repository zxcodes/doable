import { TextWrapIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { highlight, type HighlightTokenClass } from "@tanstack/highlight";
import { useMemo, useState, type ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const BLOCK_SPACING = "my-2 first:mt-0 last:mb-0";
// Token spans for very large blocks cost more than they help; those stay plain.
const HIGHLIGHT_LIMIT = 100_000;

const SYNTAX = {
  keyword: "text-syntax-keyword",
  tag: "text-syntax-keyword",
  string: "text-syntax-string",
  inserted: "text-syntax-string",
  number: "text-syntax-number",
  literal: "text-syntax-number",
  function: "text-syntax-function",
  link: "text-syntax-function",
  command: "text-syntax-function",
  type: "text-syntax-type",
  attr: "text-syntax-type",
  property: "text-syntax-type",
  selector: "text-syntax-type",
  comment: "text-syntax-comment italic",
  meta: "text-syntax-comment",
  deleted: "text-syntax-deleted",
  heading: "font-semibold",
  "code-inline": "",
  operator: "",
  variable: "",
} satisfies Record<HighlightTokenClass, string>;

function HighlightedCode({ code, language }: { code: string; language: string }) {
  const tokens = useMemo(() => {
    if (code.length > HIGHLIGHT_LIMIT) return null;
    // A token's character offset in the source is its stable identity.
    let start = 0;
    return highlight(code, { lang: language }).tokens.map((token) => {
      const positioned = { ...token, start };
      start += token.value.length;
      return positioned;
    });
  }, [code, language]);
  if (!tokens) return code;
  return tokens.map((token) => {
    const className = token.className && SYNTAX[token.className];
    return className ? (
      <span key={token.start} className={className}>
        {token.value}
      </span>
    ) : (
      token.value
    );
  });
}

function HeaderIconButton({
  label,
  icon,
  ...props
}: Omit<ComponentProps<typeof Button>, "children"> & { label: string; icon: IconSvgElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={label} {...props}>
          <HugeiconsIcon icon={icon} strokeWidth={1.75} />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export function CodeFence({ code, language }: { code: string; language: string }) {
  const [wrap, setWrap] = useState(false);
  return (
    <CodeBlock className={BLOCK_SPACING}>
      <CodeBlockContent
        language={language}
        code={code}
        data-language={language}
        wrap={wrap}
        actions={
          <HeaderIconButton
            label={wrap ? "Don't wrap lines" : "Wrap lines"}
            icon={TextWrapIcon}
            aria-pressed={wrap}
            onClick={() => setWrap((value) => !value)}
          />
        }
      >
        <HighlightedCode code={code} language={language} />
      </CodeBlockContent>
    </CodeBlock>
  );
}
