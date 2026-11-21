import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";

const codeBlockVariants = cva(
  "group/code-block relative flex w-full min-w-0 flex-col overflow-hidden rounded-xl text-sm has-[>[data-slot=code-block-content]:focus-visible]:ring-2 has-[>[data-slot=code-block-content]:focus-visible]:ring-ring/50 data-[size=sm]:rounded-xl data-[size=sm]:text-xs",
  {
    variants: {
      variant: {
        default: "bg-muted text-foreground shadow-panel",
        destructive: "bg-destructive/5 text-destructive ring-1 ring-destructive/15",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function CodeBlock({
  className,
  variant = "default",
  size = "default",
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof codeBlockVariants> & { size?: "default" | "sm" }) {
  return (
    <div
      data-slot="code-block"
      data-variant={variant}
      data-size={size}
      className={cn(codeBlockVariants({ variant }), className)}
      {...props}
    />
  );
}

/** The language or title, block actions and Copy above a code block's content. */
function CodeBlockHeader({
  className,
  label,
  code,
  children,
  ...props
}: React.ComponentProps<"div"> & { label: React.ReactNode; code: string }) {
  return (
    <div
      data-slot="code-block-header"
      className={cn(
        "flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2 text-xs text-muted-foreground group-data-[size=sm]/code-block:px-3",
        className,
      )}
      {...props}
    >
      <span className="flex min-w-0 items-center gap-2 truncate font-mono">{label}</span>
      <div className="flex items-center gap-1">
        {children}
        <CopyButton value={code} label="Copy code" variant="ghost" size="xs" />
      </div>
    </div>
  );
}

function CodeBlockContent({
  className,
  children,
  wrap = false,
  language,
  code,
  actions,
  ...props
}: React.ComponentProps<"pre"> & {
  wrap?: boolean;
  language?: string;
  code?: string;
  /** Controls beside Copy in the header, which shows when `language` and `code` are set. */
  actions?: React.ReactNode;
}) {
  return (
    <>
      {language !== undefined && code !== undefined ? (
        <CodeBlockHeader label={language === "plaintext" ? "Plain text" : language} code={code}>
          {actions}
        </CodeBlockHeader>
      ) : null}
      <pre
        data-slot="code-block-content"
        data-wrap={wrap || undefined}
        dir="ltr"
        tabIndex={0}
        className={cn(
          "min-h-0 min-w-0 overflow-auto px-5 py-5 text-start font-mono leading-relaxed outline-none group-data-[size=sm]/code-block:px-3 group-data-[size=sm]/code-block:py-3 data-wrap:break-words data-wrap:whitespace-pre-wrap",
          className,
        )}
        {...props}
      >
        <code data-slot="code-block-code" className="block min-h-lh min-w-max in-data-wrap:min-w-0">
          {children ?? code}
        </code>
      </pre>
    </>
  );
}

export { CodeBlock, CodeBlockContent, CodeBlockHeader };
