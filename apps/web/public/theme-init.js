// Runs synchronously before first paint to avoid a theme flash.
// Must stay in sync with src/app/theme/theme.ts (verified by theme.test.ts).
(function () {
  var preference = "system";
  try {
    var stored = window.localStorage.getItem("workspace.theme");
    if (stored === "light" || stored === "dark" || stored === "system") preference = stored;
  } catch {
    // Storage unavailable (privacy mode, disabled cookies): use the system theme.
  }
  var dark =
    preference === "dark" ||
    (preference === "system" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  var root = document.documentElement;
  root.setAttribute("data-theme", dark ? "dark" : "light");
  root.style.colorScheme = dark ? "dark" : "light";
})();
