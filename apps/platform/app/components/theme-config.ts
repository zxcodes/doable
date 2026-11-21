/** Light, dark, or follow the device. */
export type ThemePreference = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

/** Palettes; each defines light and dark tokens in styles.css (`[data-theme]` blocks). */
export const colorThemes = [
  { value: "plain", label: "Plain", description: "Neutral grey with a monochrome accent." },
  { value: "graphite", label: "Graphite", description: "Neutral grey with an indigo accent." },
  { value: "ink", label: "Ink", description: "Blue-black with a monochrome accent." },
  { value: "ember", label: "Ember", description: "Warm brown with an amber accent." },
  { value: "moss", label: "Moss", description: "Green-grey with a sage accent." },
  { value: "paper", label: "Paper", description: "Cream paper with an ink-blue accent." },
  { value: "mint", label: "Mint", description: "Cool grey-black with a mint accent." },
] as const;
export type ColorTheme = (typeof colorThemes)[number]["value"];
/** Without a chosen palette, both modes use Plain. */
export const DEFAULT_COLOR_THEMES = { dark: "plain", light: "plain" } as const satisfies Record<
  ResolvedTheme,
  ColorTheme
>;

export const STORAGE_KEY = "doable-theme";
export const COLOR_THEME_STORAGE_KEY = "doable-color-theme";
export const LANDING_THEME_COLOR = "#0d0e12";
/** Server-rendered `theme-color` for the default palette; the client then reads `--theme-color`. */
export const THEME_COLORS = { light: "#efefef", dark: "#080808" } as const;

/** Runs before hydration so the stored mode and palette paint on the first frame. */
export const themeScript = `(function() {
  try {
    var root = document.documentElement;
    var stored = localStorage.getItem("${STORAGE_KEY}");
    var preference = stored === "dark" || stored === "light" || stored === "system" ? stored : "system";
    var theme = preference === "system"
      ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
      : preference;
    var palettes = ${JSON.stringify(colorThemes.map((theme) => theme.value))};
    var palette = localStorage.getItem("${COLOR_THEME_STORAGE_KEY}");
    root.setAttribute("data-theme", palettes.indexOf(palette) === -1
      ? (theme === "dark" ? "${DEFAULT_COLOR_THEMES.dark}" : "${DEFAULT_COLOR_THEMES.light}")
      : palette);
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
    root.style.colorScheme = theme;
    var landing = document.querySelector('meta[name="color-scheme"]')?.getAttribute("content") === "dark";
    var color = landing ? "${LANDING_THEME_COLOR}" : getComputedStyle(root).getPropertyValue("--theme-color").trim();
    if (color) document.querySelectorAll('meta[name="theme-color"]').forEach(function(meta) {
      meta.removeAttribute("media");
      meta.setAttribute("content", color);
    });
  } catch (error) {}
})()`;
