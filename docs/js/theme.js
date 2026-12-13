// Light/dark theme: reading resolved CSS custom properties, and the
// sun/moon switch that overrides the OS-level preference via [data-theme].

const root = document.documentElement;

export function cssVar(name) {
  return getComputedStyle(root).getPropertyValue(name).trim();
}

export function isDarkMode() {
  const attr = root.getAttribute("data-theme");
  if (attr) return attr === "dark";
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

// `onToggle` is called after the theme attribute flips, so the caller can
// redraw anything that reads cssVar()/isDarkMode() (the canvas doesn't
// repaint on its own — colors are only sampled when draw() runs).
export function initTheme(onToggle) {
  const btn = document.getElementById("themeToggle");
  const sync = () => btn.setAttribute("aria-checked", String(isDarkMode()));
  sync();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", sync);
  btn.addEventListener("click", () => {
    root.setAttribute("data-theme", isDarkMode() ? "light" : "dark");
    sync();
    onToggle();
  });
}
