// Хранилище темы вне UI-слоя: компоненты не читают localStorage напрямую.

export type Theme = "light" | "dark";

export function loadStoredTheme(): Theme | null {
  try {
    const stored = localStorage.getItem("theme");
    return stored === "dark" || stored === "light" ? stored : null;
  } catch {
    return null;
  }
}

export function storeTheme(theme: Theme): void {
  try {
    localStorage.setItem("theme", theme);
  } catch {
    // Без доступа к хранилищу тема остаётся в состоянии компонента.
  }
}
