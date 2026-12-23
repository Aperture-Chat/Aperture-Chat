/** Whether something `height` pixels tall should open above its button: there is
 * no room for it below, and there is above. */
export function opensUp(button: Element, height: number): boolean {
  const { top, bottom } = button.getBoundingClientRect();
  return window.innerHeight - bottom < height && top > height;
}
