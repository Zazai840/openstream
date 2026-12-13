import { createContext } from "react";

// Every word typed must appear in the setting's name, its description or its
// group's name, in any case and any order.
export function matchesSetting(query: string, ...texts: string[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = texts.join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

// SettingRow reads the typed query and its group's name from here.
export const SettingsFilter = createContext<{ query: string; group: string }>({ query: "", group: "" });
