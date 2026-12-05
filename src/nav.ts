// The window's pages (issue #210). Kept as its own module so the
// shell and its test share one source of truth, and so a `navigate`
// message from the main process can be validated before it's trusted.

// "permissions" (the onboarding window: models, grants, try-out) is a
// reachable view but not a sidebar item - the app navigates to it on first
// run and when a grant is missing.
export type Page = "home" | "history" | "calls" | "files" | "settings" | "permissions";

export const PAGES = ["home", "history", "calls", "files", "settings", "permissions"] as const;

export const TAB_PAGES = ["home", "history", "calls", "files", "settings"] as const;
export type TabPage = (typeof TAB_PAGES)[number];

export const DEFAULT_PAGE: Page = "home";

export function isPage(value: unknown): value is Page {
  return typeof value === "string" && (PAGES as readonly string[]).includes(value);
}

// A navigate request from main (the App menu, the tray) - fall back to
// the current page rather than throwing if it's ever something unexpected.
export function coercePage(value: unknown, fallback: Page = DEFAULT_PAGE): Page {
  return isPage(value) ? value : fallback;
}

// Settings is one page with named groups; a link from another screen can
// open it at one of them.
export const SETTINGS_GROUPS = ["dictation", "text", "sound", "history", "app"] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

export type Navigate = (page: Page, settingsGroup?: SettingsGroup) => void;
