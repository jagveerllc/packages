/**
 * Puts text on the clipboard. False when the browser won't: the page isn't on https, or the person didn't allow it. Then
 * show the text for copying by hand. `<app-copy-field>` does all of this.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
