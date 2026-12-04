/* One theme for the shell, standalone pages, canvas drawings and price charts. */
(() => {
  const key = "market-lab-theme";
  let current = "dark";
  try {
    const saved = localStorage.getItem(key);
    if (saved === "light" || saved === "dark") current = saved;
  } catch (_) { /* The toggle still works when browser storage is unavailable. */ }

  const palette = {};
  const buttons = new Set();
  function updateButton(button) {
    button.textContent = current === "dark" ? "Light mode" : "Dark mode";
    button.setAttribute("aria-pressed", String(current === "dark"));
  }
  function bindToggle(button) {
    buttons.add(button);
    button.onclick = () => set(current === "dark" ? "light" : "dark");
    updateButton(button);
  }
  function apply(theme) {
    current = theme;
    document.documentElement.dataset.theme = theme;
    const style = getComputedStyle(document.documentElement);
    for (const name of ["bg", "surface", "soft", "line", "ink", "ink2", "muted",
      "up", "down", "up-bg", "down-bg", "up-line", "down-line", "blue",
      "blue-bg", "blue-line", "gold", "gold-bg", "gold-line"]) {
      palette[name] = style.getPropertyValue("--theme-" + name).trim();
    }
    buttons.forEach(updateButton);
  }
  function set(theme, save = true) {
    if (theme !== "dark" && theme !== "light") return;
    apply(theme);
    if (save) {
      try { localStorage.setItem(key, theme); } catch (_) {}
    }
    window.dispatchEvent(new Event("themechange"));
  }
  window.MarketTheme = {
    bindToggle,
    isDark: () => current === "dark",
    color: (name, light) => palette[name] || light,
    chartOptions: () => ({
      layout: {background: {color: palette.surface || "#fff"}, textColor: palette.muted || "#6b7487"},
      grid: {vertLines: {color: palette.soft || "#f1f3f6"}, horzLines: {color: palette.soft || "#f1f3f6"}},
      timeScale: {borderColor: palette.line || "#e1e5ec"},
      rightPriceScale: {borderColor: palette.line || "#e1e5ec"},
    }),
  };
  // Runs in the head to restore the saved theme before the first paint.
  apply(current);
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".theme-toggle").forEach(bindToggle);
  });
  window.addEventListener("storage", event => {
    if (event.key === key) set(event.newValue || "dark", false);
  });
})();
