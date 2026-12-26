/** Whether `import()` couldn't get a file, in the words of Chrome, Firefox and Safari. */
export function isMissingFile(error: unknown): boolean {
  return (
    error instanceof Error &&
    /dynamically imported module|importing a module script failed/i.test(error.message)
  );
}

/** Asks `new-version.js` to open the address with what the server has now. False when that was tried often enough. */
export function loadNewVersion(url: string): boolean {
  return !dispatchEvent(new CustomEvent('app-file-missing', { detail: url, cancelable: true }));
}
