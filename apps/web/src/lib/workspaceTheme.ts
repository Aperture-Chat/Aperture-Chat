/** The workspace is showing its dark theme (App puts `theme-dark` on the
 * document root). */
export function isDarkTheme(): boolean {
  return document.documentElement.classList.contains("theme-dark");
}
