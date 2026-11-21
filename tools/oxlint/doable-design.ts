import { defineRule, eslintCompatPlugin, type ESTree } from "@oxlint/plugins";

function isStringLiteral(node: ESTree.Node): node is ESTree.StringLiteral {
  return node.type === "Literal" && typeof node.value === "string";
}

function classSite(node: ESTree.Node): boolean {
  let parent = node.parent;
  while (parent) {
    if (parent.type === "JSXAttribute") return parent.name.name === "className";
    if (parent.type === "CallExpression" && parent.callee.type === "Identifier") {
      if (parent.callee.name === "cva") return true;
    }
    if (parent.type === "JSXElement" || parent.type === "Program") return false;
    parent = parent.parent;
  }
  return false;
}

const classes = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Enforce Doable geometry, surface and ownership rules." },
    messages: {
      noticeAction:
        "Notice actions use Button variant=link and size=sm or inline; dismiss icons use ghost icon buttons. Follow DESIGN.md.",
      notice:
        "Notices are compact, unboxed rows. Do not add a colored fill, enclosing border, radius or shadow. Use the shared Alert and AlertAction. Follow DESIGN.md.",
      gap: "Use flex/grid gap instead of {{value}}. Follow DESIGN.md.",
      theme:
        "Themes share geometry and semantic colors. Move {{value}} into a theme token or primitive.",
      ancestor: "Do not restyle descendant controls with {{value}}. Use their size/variant API.",
      edge: "Panel/floating shadows already supply their hairline. Remove the additional border/ring.",
    },
  },
  createOnce(context) {
    return {
      JSXOpeningElement(node) {
        if (
          context.filename.includes("/components/ui/") ||
          node.name.type !== "JSXIdentifier" ||
          node.name.name !== "Button"
        )
          return;
        let parent = node.parent.parent;
        while (parent) {
          if (
            parent.type === "JSXElement" &&
            parent.openingElement.name.type === "JSXIdentifier" &&
            parent.openingElement.name.name === "Alert"
          ) {
            const variant = node.attributes.find(
              (attribute) => attribute.type === "JSXAttribute" && attribute.name.name === "variant",
            );
            const size = node.attributes.find(
              (attribute) => attribute.type === "JSXAttribute" && attribute.name.name === "size",
            );
            const variantValue =
              variant?.type === "JSXAttribute" && variant.value?.type === "Literal"
                ? variant.value.value
                : null;
            const sizeValue =
              size?.type === "JSXAttribute" && size.value?.type === "Literal"
                ? size.value.value
                : null;
            const valid =
              (variantValue === "link" && (sizeValue === "sm" || sizeValue === "inline")) ||
              (variantValue === "ghost" && (sizeValue === "icon-sm" || sizeValue === "icon-xs"));
            if (!valid) context.report({ node, messageId: "noticeAction" });
            return;
          }
          parent = parent.parent;
        }
      },
      Literal(node) {
        if (!isStringLiteral(node) || !classSite(node)) return;
        const tokens = node.value.split(/\s+/u);
        const primitive = context.filename.includes("/components/ui/");
        for (const value of tokens) {
          const indicator = value.includes("before:") || value.includes("after:");
          if (
            !indicator &&
            ((!primitive &&
              /(?:^|:)(?:bg|border(?:-[trblsexy])?)-(?:warning|danger|destructive|info|success)(?:\/\d+)?$/u.test(
                value,
              )) ||
              (context.filename.endsWith("/components/ui/alert.tsx") &&
                /(?:^|:)(?:bg-|border(?:-|$)|rounded(?:-|$)|shadow(?:-|$))/u.test(value)))
          )
            context.report({ node, messageId: "notice" });
          if (/(?:^|:)space-[xy]-/u.test(value)) {
            context.report({ node, messageId: "gap", data: { value } });
          }
          if (
            /(?:^|:)dark:/u.test(value) &&
            (!primitive ||
              /:(?:!?)(?:size-|[wh]-|min-[wh]-|max-[wh]-|p[xytrblse]?-|m[xytrblse]?-|gap-|rounded|hidden$|block$|flex$|grid$)/u.test(
                value,
              ))
          ) {
            context.report({ node, messageId: "theme", data: { value } });
          }
          if (
            !primitive &&
            /(?:\[[^\]]*(?:button|input|textarea|select|data-slot|svg)[^\]]*\]:|(?:^|:)\*{1,2}:)/u.test(
              value,
            ) &&
            /:(?:!?)(?:p[xytrblse]?-|gap-|size-|[wh]-|text-|font-|bg-|rounded|border|shadow|ring)/u.test(
              value,
            )
          ) {
            context.report({ node, messageId: "ancestor", data: { value } });
          }
        }
        if (
          tokens.some((value) => /(?:^|:)shadow-(?:panel|float)$/u.test(value)) &&
          tokens.some((value) =>
            /^(?:(?:sm|md|lg|xl):)?(?:border(?:-[0-9]+)?|ring(?:-[0-9]+)?)$/u.test(value),
          )
        ) {
          context.report({ node, messageId: "edge" });
        }
      },
    };
  },
});

const icons = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Keep Hugeicons strokes consistent and control icon sizes primitive-owned.",
    },
    messages: {
      stroke: "Hugeicons require strokeWidth={1.75}. Follow DESIGN.md.",
      size: "This control owns its icon size. Remove the icon size prop/class and use the control's size API.",
    },
  },
  createOnce(context) {
    const names = new Set<string>();
    return {
      Program() {
        names.clear();
      },
      ImportDeclaration(node) {
        if (node.source.value !== "@hugeicons/react") return;
        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            specifier.imported.name === "HugeiconsIcon"
          )
            names.add(specifier.local.name);
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !names.has(node.name.name)) return;
        const stroke = node.attributes.find(
          (attribute) => attribute.type === "JSXAttribute" && attribute.name.name === "strokeWidth",
        );
        if (
          stroke?.type !== "JSXAttribute" ||
          stroke.value?.type !== "JSXExpressionContainer" ||
          stroke.value.expression.type !== "Literal" ||
          stroke.value.expression.value !== 1.75
        )
          context.report({ node, messageId: "stroke" });
        if (context.filename.includes("/components/ui/")) return;
        let parent = node.parent.parent;
        while (parent) {
          if (parent.type === "JSXElement") {
            const name = parent.openingElement.name;
            if (
              name.type === "JSXIdentifier" &&
              /^(?:Button|InputGroupButton|SidebarMenuButton|TabsTrigger|ToggleGroupItem|Badge)$/u.test(
                name.name,
              )
            ) {
              for (const attribute of node.attributes) {
                if (attribute.type !== "JSXAttribute") continue;
                if (
                  attribute.name.name === "size" ||
                  attribute.name.name === "width" ||
                  attribute.name.name === "height"
                ) {
                  context.report({ node: attribute, messageId: "size" });
                }
                if (attribute.name.name === "className") {
                  const text = context.sourceCode.getText(attribute);
                  if (
                    /(?:^|[\s"'`])(?:[\w-]+:)*(?:size|w|h|min-w|min-h|max-w|max-h)-/u.test(text)
                  ) {
                    context.report({ node: attribute, messageId: "size" });
                  }
                }
              }
              break;
            }
          }
          parent = parent.parent;
        }
      },
    };
  },
});

const copy = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Keep authored labels free of decorative progress ellipses." },
    messages: {
      ellipsis:
        "Use a short stable label without decorative ellipses. Show active work with Spinner.",
    },
  },
  createOnce(context) {
    return {
      JSXText(node) {
        if (/(?:\S\s*(?:…|\.{3}))/u.test(node.value)) {
          context.report({ node, messageId: "ellipsis" });
        }
      },
      Literal(node) {
        if (!isStringLiteral(node) || !/(?:…|\.{3})$/u.test(node.value)) return;
        const parent = node.parent;
        const attribute = parent.type === "JSXExpressionContainer" ? parent.parent : parent;
        if (
          attribute.type === "JSXAttribute" &&
          attribute.name.type === "JSXIdentifier" &&
          ["placeholder", "aria-label", "title", "label"].includes(attribute.name.name)
        )
          context.report({ node, messageId: "ellipsis" });
      },
    };
  },
});

const noLintSuppression = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Fix the code instead of suppressing lint diagnostics." },
    messages: {
      suppression:
        "Lint suppressions are not allowed. Fix the code, or change the rule in oxlint.config.ts if it is wrong for this codebase.",
    },
  },
  createOnce(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (/^\s*(?:oxlint|eslint)-(?:disable|enable)/u.test(comment.value))
            context.report({ loc: comment.loc, messageId: "suppression" });
        }
      },
    };
  },
});

export default eslintCompatPlugin({
  meta: { name: "doable-design" },
  rules: { classes, icons, copy, "no-lint-suppression": noLintSuppression },
});
