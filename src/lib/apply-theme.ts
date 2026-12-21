/**
 * Switches the document between light and dark in a single frame. Every control
 * fades its colors at its own speed, so letting them run on a theme switch
 * makes the window change in patches.
 */
export function applyTheme(theme: "light" | "dark"): void {
  const root = document.documentElement;
  root.dataset.themeSwitching = "";
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  // Settles the new colors while transitions are still off.
  void getComputedStyle(root).color;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => delete root.dataset.themeSwitching);
  });
}
