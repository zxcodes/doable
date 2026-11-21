import { defineConfig } from "oxlint";
import {
  REACT_COMPILER_RULES,
  RECOMMENDED_RULES,
  TANSTACK_QUERY_RULES,
  TANSTACK_START_RULES,
} from "oxlint-plugin-react-doctor";

export default defineConfig({
  // Type-aware rules and TypeScript's own diagnostics run on tsrs in this one pass, at about
  // the cost of the JS plugins: `bun run check` needs no separate typecheck. Diagnostics cover
  // whole programs, so ignored generated files are still type-checked.
  options: { typeAware: true, typeCheck: true },
  categories: {
    correctness: "error",
    perf: "error",
    suspicious: "error",
  },
  rules: {
    ...RECOMMENDED_RULES,
    ...TANSTACK_START_RULES,
    ...TANSTACK_QUERY_RULES,
    ...REACT_COMPILER_RULES,
    "anti-slop/no-chained-type-assertions": "error",
    "anti-slop/no-conditional-empty-object-spread": "error",
    "anti-slop/no-known-value-widening": "error",
    "anti-slop/no-module-mocking": "error",
    "anti-slop/no-object-parameters": "error",
    "anti-slop/no-reflect-apply": "error",
    "anti-slop/no-reflect-get": "error",
    "anti-slop/no-runtime-typeof": [
      "error",
      {
        allowInTypeGuards: true,
      },
    ],
    "anti-slop/no-shape-in-symbol-names": "off",
    "anti-slop/no-unknown-parameters": "error",
    "anti-slop/no-unknown-returns": "error",
    "anti-slop/no-unknown-type-aliases": "error",
    "anti-slop/no-unsafe-dictionary-type": "error",
    "anti-slop/no-widen-then-assert": "error",
    "anti-slop/require-safety-comment-for-type-assertion": "error",
    "doable-design/no-lint-suppression": "error",
    // Ordered awaits are deliberate here: transactions share one connection and lock order,
    // and retries, migrations and streams must run one at a time.
    "eslint/no-await-in-loop": "off",
    "react-doctor/async-await-in-loop": "off",
    "oxc/no-map-spread": "off",
    // Type-aware duplicates: TypeScript checks every return against its declared type, and
    // this rule misreads exhaustive switches over unions as missing returns.
    "typescript/consistent-return": "off",
    // Assertions are governed by anti-slop/require-safety-comment-for-type-assertion: each
    // narrowing assertion carries the SAFETY reason a type guard cannot express.
    "typescript/no-unsafe-type-assertion": "off",
    "unicorn/no-array-sort": "off",
  },
  jsPlugins: [
    {
      name: "anti-slop",
      specifier: "./tools/oxlint/anti-slop/index.ts",
    },
    {
      name: "doable-design",
      specifier: "./tools/oxlint/doable-design.ts",
    },
    "@shadcn/lint",
    {
      name: "react-doctor",
      specifier: "oxlint-plugin-react-doctor",
    },
    {
      name: "react-hooks-js",
      specifier: "eslint-plugin-react-hooks",
    },
  ],
  settings: {
    "react-doctor": {
      capabilities: ["react-compiler"],
    },
  },
  overrides: [
    {
      // Start owns Fast Refresh for file routes, whose public export is Route.
      files: ["apps/platform/app/routes/**/*.tsx"],
      rules: { "react-doctor/only-export-components": "off" },
    },
    {
      files: ["apps/platform/app/**/*.{ts,tsx}"],
      rules: {
        "doable-design/classes": "error",
        "doable-design/icons": "error",
        "doable-design/copy": "error",
        "shadcn/no-raw-colors": "error",
        "shadcn/no-arbitrary-values": [
          "error",
          {
            allow: ["layout", "motion"],
          },
        ],
        "shadcn/no-inline-styles": "error",
        "shadcn/no-unknown-classes": "error",
        "shadcn/require-static-classes": "error",
        "shadcn/no-restyle": [
          "error",
          {
            allow: ["layout"],
            contracts: [
              {
                pattern:
                  "^(Button|Badge|Input|InputGroup|InputGroupInput|InputGroupButton|SelectTrigger|Textarea|TabsTrigger|Toggle|ToggleGroupItem|SidebarMenuButton|Avatar)$",
                allow: ["layout", "opacity-0", "opacity-100"],
                deny: ["h", "min-h", "max-h", "size"],
                message:
                  '"{{className}}" on <{{component}}>: controls own appearance, internal spacing, height and icon size. Choose a size/variant, not a className override. Follow DESIGN.md.',
              },
              {
                // Look A's thread primitives own their surface, type and state colors.
                pattern: "^(StatusMark|Outcome.*|Bubble|Message.*|Trace.*|Shimmer)$",
                allow: ["layout"],
                message:
                  "Thread primitives own their appearance. Only place them; follow DESIGN.md.",
              },
              {
                pattern: "^(Collapsible.*|Resizable.*|ScrollArea.*|SidebarProvider)$",
                allow: ["layout", "spacing", "typography", "color", "shape", "effects", "motion"],
              },
              {
                pattern:
                  "^(CardContent|CardTitle|DialogContent|SheetContent|SheetHeader|PopoverContent|DropdownMenuContent|Field|FieldGroup|SidebarContent|SidebarGroup|SidebarMenu|SidebarHeader|SidebarFooter|BreadcrumbList|EmptyContent|Tabs|TabsContent|MarkerContent)$",
                allow: ["layout", "gap", "gap-x", "gap-y", "p-0", "px-0", "py-0"],
              },
              {
                pattern: "^Skeleton$",
                allow: ["layout", "rounded"],
              },
              {
                pattern: "^CardHeader$",
                allow: ["layout", "gap", "border-b"],
              },
              {
                pattern: "^CardContent$",
                allow: ["layout", "gap", "gap-x", "gap-y", "p-0", "px-0", "py-0", "border-t"],
              },
              {
                pattern: "^Empty$",
                allow: ["layout", "border", "border-dashed"],
              },
              {
                pattern: "^(TableCell|SidebarGroupLabel)$",
                allow: ["layout", "truncate", "text-muted-foreground"],
              },
              {
                pattern: "^Breadcrumb.*$",
                allow: ["layout", "gap", "truncate", "text-muted-foreground"],
              },
            ],
          },
        ],
      },
    },
    {
      // UI primitives own their geometry and provide the appearance API to consumers.
      files: ["apps/platform/app/components/ui/**/*.tsx"],
      rules: {
        "shadcn/no-restyle": "off",
        "shadcn/no-arbitrary-values": "off",
        "shadcn/require-static-classes": "off",
      },
    },
    {
      // shadcn's InputGroup addon focuses its input on click, a mouse convenience; the input
      // itself owns keyboard focus.
      files: ["apps/platform/app/components/ui/input-group.tsx"],
      rules: { "react-doctor/click-events-have-key-events": "off" },
    },
    {
      // shadcn's ItemGroup is a role="list" div (upstream markup shared by every Item).
      files: ["apps/platform/app/components/ui/item.tsx"],
      rules: { "react-doctor/prefer-tag-over-role": "off" },
    },
    {
      // The brand mark cuts its d out with an SVG luminance mask, which needs literal white
      // (keep) and black (cut). They are mask geometry, never rendered colours; the visible
      // tile uses the foreground token.
      files: ["apps/platform/app/components/brand-mark.tsx"],
      rules: { "shadcn/no-raw-colors": "off" },
    },
  ],
  ignorePatterns: [
    ".amp/**",
    "**/routeTree.gen.ts",
    "**/.output/**",
    "**/dist/**",
    "tools/oxlint/anti-slop/**",
    // The separate runtime container runs its own checks.
    "runtime/**",
  ],
});
