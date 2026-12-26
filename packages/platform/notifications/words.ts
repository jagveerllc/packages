/** The words of both pages. Read when one is created, once the language is known. */
export const notificationWords = () => ({
  title: $localize`Notifications`,
  show: $localize`Show`,
  all: $localize`All`,
  unread: $localize`Unread`,
  isNew: $localize`New`,
  showNew: (count: number) =>
    count > 99 ? $localize`Show more than 99 new` : $localize`Show ${count}:count: new`,
  readAll: $localize`Mark all read`,
  allRead: $localize`All are marked read.`,

  loading: $localize`Loading notifications…`,
  loadFailed: $localize`Could not load your notifications.`,
  empty: $localize`Nothing here yet`,
  emptyUnread: $localize`You’re all caught up`,

  settings: $localize`Settings`,
  settingsSubtitle: $localize`Every change is saved at once.`,
  choices: $localize`In this app`,
  choicesFailed: $localize`Could not load what you hear about.`,
  saved: (choice: string, value: string) => $localize`${choice}:choice:: ${value}:value:. Saved.`,
  email: $localize`Email`,
  emailText: $localize`What you get by email, from every app, is in your account.`,
  emailLink: $localize`Choose what you get by email`,

  device: $localize`This device`,
  deviceStart: $localize`Notify me on this device`,
  deviceStop: $localize`Stop`,
  deviceStopped: $localize`This device doesn’t notify you any more.`,
  deviceFailed: $localize`Your browser could not turn this on. Please try again later.`,
  /** For each state of `PushDevice` that needs a word. */
  deviceStates: {
    none: '',
    off: $localize`Hear about it at once, also while the app is closed.`,
    on: $localize`This device notifies you, also while the app is closed.`,
    blocked: $localize`Your browser doesn’t let this site notify you. You can allow it in the browser’s settings for this site.`,
    install: $localize`An iPhone or iPad shows notifications only of apps on the home screen. Add this one, open it from there and turn this on.`,
  },
});
