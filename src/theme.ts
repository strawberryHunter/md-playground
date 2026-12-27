import { useCallback, useEffect, useState } from "react";
import type { Rgb } from "./render/renderer";

export type ThemeMode = "system" | "light" | "dark";

const KEY = "mdplayground:theme";

/** The saved choice; "system" when there is none or the storage cannot be read (private windows). */
export function savedTheme(storage: Pick<Storage, "getItem"> | undefined): ThemeMode {
  let value: string | null = null;
  try {
    value = storage?.getItem(KEY) ?? null;
  } catch {
    // Storage is blocked: the page works without a saved choice.
    return "system";
  }
  return value === "light" || value === "dark" ? value : "system";
}

/** Whether a choice means the dark look, given what the system prefers. */
export function isDark(mode: ThemeMode, systemDark: boolean): boolean {
  return mode === "dark" || (mode === "system" && systemDark);
}

/** Colors of the molecules. Bead families have the same ones as in Barback. */
export interface Palette {
  dark: boolean;
  background: string;
  ink: string;
  accent: string;
  frame: string;
  water: string;
  /** what turns pale moves towards this */
  pale: string;
  families: Record<string, string>;
  carbon: string;
  hydrogen: string;
  nitrogen: string;
  oxygen: string;
  sulfur: string;
  phosphorus: string;
  halogen: string;
  metal: string;
  /** along a chain, from its start to its end */
  chain: string[];
}

const LIGHT: Palette = {
  dark: false,
  background: "#f3f5f1",
  ink: "#1b211a",
  accent: "#56681c",
  frame: "#b9c2b4",
  water: "#7fb2dc",
  pale: "#dfe3da",
  families: { P: "#257de0", N: "#00b894", C: "#f2a600", X: "#6a4ce2", D: "#ee7fac", Q: "#ec4647", W: "#7fb2dc", other: "#f47230" },
  carbon: "#8b938a",
  hydrogen: "#f4f5f2",
  nitrogen: "#3f7fe0",
  oxygen: "#e8524d",
  sulfur: "#e7b416",
  phosphorus: "#f0883a",
  halogen: "#27a566",
  metal: "#8a6be0",
  chain: ["#2f7fdc", "#1fae9a", "#8dbb3c", "#f0ac1d", "#e8603c"],
};

const DARK: Palette = {
  dark: true,
  background: "#161915",
  ink: "#0a0c0a",
  accent: "#cfe57c",
  frame: "#4c5548",
  water: "#6fa6d6",
  pale: "#5a6157",
  families: { P: "#3f95f2", N: "#10bf9c", C: "#eeae22", X: "#9887ef", D: "#e9649b", Q: "#f06766", W: "#6fa6d6", other: "#f0803f" },
  carbon: "#a3aca1",
  hydrogen: "#eef1ec",
  nitrogen: "#5b97f0",
  oxygen: "#f0645f",
  sulfur: "#efc33a",
  phosphorus: "#f39a55",
  halogen: "#3dbb7a",
  metal: "#a48bf0",
  chain: ["#4a95ee", "#2fc2ac", "#9fcb4f", "#f2b636", "#ef7450"],
};

export const palette = (dark: boolean): Palette => (dark ? DARK : LIGHT);

export function rgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

export function useTheme(): { mode: ThemeMode; setMode: (mode: ThemeMode) => void; dark: boolean } {
  const [mode, setModeState] = useState<ThemeMode>(() => savedTheme(window.localStorage));
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystemDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  const dark = isDark(mode, systemDark);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(KEY, next);
    } catch (error) {
      console.warn("The theme choice could not be saved:", error);
    }
  }, []);
  return { mode, setMode, dark };
}
