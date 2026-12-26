/** The assistant's own words. Read when it is created, once the language is known. */
export const assistantWords = () => ({
  conversation: $localize`Conversation`,
  suggestions: $localize`Suggestions`,
  message: $localize`Your message`,
  hint: $localize`Enter sends it. Shift and Enter starts a new line.`,
  left: (count: number) =>
    count === 1 ? $localize`1 character left` : $localize`${count}:count: characters left`,
  send: $localize`Send`,
  stop: $localize`Stop`,
  restart: $localize`New conversation`,
  retry: $localize`Try again`,

  steps: (count: number) => (count === 1 ? $localize`1 step` : $localize`${count}:count: steps`),
  step: {
    running: $localize`Under way:`,
    done: $localize`Done:`,
    failed: $localize`Not finished:`,
  },
  working: $localize`Working…`,
  ready: $localize`The answer is ready.`,
  stopped: $localize`Stopped.`,
  failed: $localize`The answer couldn’t be finished.`,
  sources: $localize`Sources`,
  unverified: $localize`Quote not found`,
});

/** The words of the list of saved conversations. */
export const conversationWords = () => ({
  title: $localize`Your conversations`,
  start: $localize`New conversation`,
  loading: $localize`Loading your conversations…`,
  empty: $localize`The conversations you start are saved here.`,
  older: $localize`Show older ones`,
  remove: (title: string) => $localize`Delete “${title}:title:”`,
  removeTitle: $localize`Delete this conversation?`,
  removeText: (title: string) =>
    $localize`“${title}:title:” will be deleted. What you approved in it stays as it is.`,
  removeConfirm: $localize`Delete conversation`,
  removed: $localize`Conversation deleted.`,
});
