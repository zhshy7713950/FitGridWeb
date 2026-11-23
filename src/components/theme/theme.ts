export type Theme = "light" | "warm" | "dark";

export const themeOptions: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: "light", label: "晨雾" },
  { value: "warm", label: "暖瓷" },
  { value: "dark", label: "曜黑" },
];

export const themeStorageKey = "fitgrid-theme";
export const themeColors = {
  light: "#eaece8",
  warm: "#f2ede2",
  dark: "#0a0d10",
} as const;
const themeChangeEvent = "fitgrid-theme-change";

export function normalizeTheme(value: string | null | undefined): Theme {
  if (value === "dark") return "dark";
  if (value === "warm") return "warm";
  return "light";
}

function colorSchemeFor(theme: Theme): "light" | "dark" {
  return theme === "dark" ? "dark" : "light";
}

// Runs in <head>, before page content can paint. Only fixed application values
// are interpolated; saved values are normalized rather than inserted into HTML.
export const themeInitializationScript = `(()=>{
  let theme="light";
  try{
    const saved=localStorage.getItem("${themeStorageKey}");
    theme=saved==="dark"?"dark":saved==="warm"?"warm":"light";
  }catch{}
  const colors={light:"${themeColors.light}",warm:"${themeColors.warm}",dark:"${themeColors.dark}"};
  const scheme=theme==="dark"?"dark":"light";
  const root=document.documentElement;
  root.dataset.theme=theme;
  root.style.colorScheme=scheme;
  for(const [name,content] of [["theme-color",colors[theme]],["color-scheme",scheme]]){
    let meta=document.querySelector('meta[name="'+name+'"]');
    if(!meta){meta=document.createElement("meta");meta.name=name;document.head.appendChild(meta)}
    meta.content=content;
  }
})()`;

export function getTheme(): Theme {
  return normalizeTheme(document.documentElement.dataset.theme);
}

export function getServerTheme(): Theme {
  return "light";
}

export function applyTheme(theme: Theme): void {
  const normalized = normalizeTheme(theme);
  const scheme = colorSchemeFor(normalized);
  document.documentElement.dataset.theme = normalized;
  document.documentElement.style.colorScheme = scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColors[normalized]);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", scheme);
  window.dispatchEvent(new Event(themeChangeEvent));
}

export function setTheme(theme: Theme): void {
  const normalized = normalizeTheme(theme);
  applyTheme(normalized);
  try {
    window.localStorage.setItem(themeStorageKey, normalized);
  } catch {
    // The document remains the session's source of truth when storage is blocked.
  }
}

export function toggleTheme(): void {
  const current = getTheme();
  const next: Theme = current === "light" ? "warm" : current === "warm" ? "dark" : "light";
  setTheme(next);
}

export function subscribeToTheme(onChange: () => void): () => void {
  function onStorage(event: StorageEvent) {
    if (event.key !== themeStorageKey && event.key !== null) return;
    if (event.storageArea) {
      try {
        if (event.storageArea !== window.localStorage) return;
      } catch {
        return;
      }
    }
    applyTheme(normalizeTheme(event.newValue));
  }
  window.addEventListener(themeChangeEvent, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(themeChangeEvent, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
