const COLOR_SCHEME_STORAGE_KEY = "color-scheme";

/**
 * Resolved visual color scheme active on the page.
 */
export type ResolvedColorScheme = "light" | "dark";

/**
 * Returns the current OS preferred color scheme.
 *
 * @returns dark when OS prefers dark mode, otherwise light
 */
export function getSystemColorScheme(): ResolvedColorScheme {
  if (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

/**
 * Reads any persisted explicit user color-scheme override.
 *
 * @returns stored light or dark override, or null when following system default
 */
export function readStoredColorScheme(): ResolvedColorScheme | null {
  try {
    const value = window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    if (value === "light" || value === "dark") {
      return value;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolves the effective color scheme from stored override or system preference.
 *
 * @returns active resolved color scheme
 */
export function getResolvedColorScheme(): ResolvedColorScheme {
  return readStoredColorScheme() ?? getSystemColorScheme();
}

/**
 * Applies the resolved color scheme to the document meta tag and DaisyUI data-theme attribute.
 *
 * @param override explicit user override or null to follow system preference
 * @returns effective resolved color scheme after applying
 */
export function applyColorSchemeToDocument(
  override: ResolvedColorScheme | null,
): ResolvedColorScheme {
  const resolved = override ?? getSystemColorScheme();
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta !== null) {
    meta.setAttribute("content", override ?? "light dark");
  }
  document.documentElement.setAttribute(
    "data-theme",
    resolved === "dark" ? "rg-dark" : "rg-light",
  );
  return resolved;
}

/**
 * Toggles the rendered color scheme following two-state system-aware persistence.
 *
 * @returns newly active resolved color scheme
 */
export function toggleColorScheme(): ResolvedColorScheme {
  const current = getResolvedColorScheme();
  const target: ResolvedColorScheme = current === "dark" ? "light" : "dark";
  const systemScheme = getSystemColorScheme();
  try {
    if (target === systemScheme) {
      window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
      return applyColorSchemeToDocument(null);
    }
    window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, target);
    return applyColorSchemeToDocument(target);
  } catch {
    return applyColorSchemeToDocument(target);
  }
}

/**
 * Subscribes to OS color-scheme changes and cross-tab storage overrides.
 *
 * @param onSchemeChange callback invoked with the newly resolved scheme
 * @returns unsubscribe cleanup function
 */
export function subscribeColorSchemeChanges(
  onSchemeChange: (scheme: ResolvedColorScheme) => void,
): () => void {
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handleMediaChange = (): void => {
    onSchemeChange(applyColorSchemeToDocument(readStoredColorScheme()));
  };
  const handleStorage = (event: StorageEvent): void => {
    if (event.key === COLOR_SCHEME_STORAGE_KEY || event.key === null) {
      onSchemeChange(applyColorSchemeToDocument(readStoredColorScheme()));
    }
  };
  mediaQuery.addEventListener("change", handleMediaChange);
  window.addEventListener("storage", handleStorage);
  return (): void => {
    mediaQuery.removeEventListener("change", handleMediaChange);
    window.removeEventListener("storage", handleStorage);
  };
}
