/** The palette's own words. Read when it is created, once the language is known. */
export const paletteWords = () => ({
  title: $localize`Search and commands`,
  placeholder: $localize`Search or run a command`,
  results: $localize`Results`,
  searching: $localize`Searching…`,
  noResults: $localize`No results.`,
  nothing: (query: string) => $localize`Nothing matches “${query}:query:”.`,
  incomplete: $localize`Some results couldn't be loaded.`,
  count: (count: number) =>
    count === 1 ? $localize`1 result.` : $localize`${count}:count: results.`,
  pages: $localize`Go to`,
  workspaces: $localize`Workspaces`,
  settings: $localize`Settings`,
  switchTo: (workspace: string) => $localize`Switch to ${workspace}:workspace:`,
  personal: $localize`Personal workspace`,
  team: $localize`Team`,
  help: $localize`Help`,
  shortcuts: $localize`Keyboard shortcuts`,
  close: $localize`Close`,
  toMove: $localize`to move`,
  toOpen: $localize`to open`,
  forShortcuts: $localize`for keyboard shortcuts`,
});
