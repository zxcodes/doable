import { BrandMark } from "@/components/brand-mark";

/**
 * Inset art panel beside the sign-in form: the brand mark and what Doable is, grouped in the
 * centre. Hidden below `lg`.
 */
export function LoginBranding() {
  return (
    <aside
      data-slot="auth-branding"
      className="relative isolate hidden min-h-0 min-w-0 flex-col items-center justify-center overflow-hidden rounded-2xl bg-panel p-14 text-center text-foreground shadow-panel lg:flex"
      aria-label="About Doable"
    >
      <div className="flex max-w-md flex-col items-center gap-10">
        <BrandMark className="size-36" />
        <div className="flex flex-col items-center gap-3">
          <p className="text-3xl leading-tight font-medium tracking-tight text-balance">
            Chat with a coding agent about your app.
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Each app gets its own sandbox, preview and workbench.
          </p>
        </div>
      </div>
    </aside>
  );
}
