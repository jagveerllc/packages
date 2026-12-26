import { formatDate } from '@jagveerllc/platform/i18n';

/** The share dialog's own words. Read when it is created, once the language is known. */
export const sharingWords = () => ({
  title: (item: string) => $localize`Share “${item}:item:”`,
  loading: $localize`Loading who has access…`,
  loadFailed: $localize`Could not load who has access.`,
  readOnly: $localize`Only people who can edit this can change who has access.`,
  done: $localize`Done`,

  people: $localize`People with access`,
  find: $localize`Name or email`,
  findHint: $localize`At least 3 characters. Use the exact email for someone outside the workspace.`,
  candidates: $localize`People and groups`,
  searching: $localize`Searching…`,
  foundCount: (count: number) =>
    count === 1 ? $localize`1 found.` : $localize`${count}:count: found.`,
  nobodyFound: $localize`Nobody found. For someone outside the workspace, type their exact email.`,
  findFailed: $localize`Could not search just now. Try again in a moment.`,
  newLevel: $localize`Access for the person you add`,
  levelOf: (name: string) => $localize`Access for ${name}:name:`,
  nobody: $localize`Not shared with anyone yet.`,
  shared: (name: string) => $localize`Shared with ${name}:name:.`,
  passOn: (name: string) => $localize`Send this link to ${name}:name:. It is shown only once.`,
  passOnLink: $localize`Invitation link`,
  remove: $localize`Remove`,
  removeEntry: (name: string) => $localize`Remove ${name}:name:`,
  removeTitle: (name: string) => $localize`Remove ${name}:name:?`,
  removeMessage: $localize`They lose access at once.`,
  removed: (name: string) => $localize`${name}:name: no longer has access.`,
  levelChanged: (name: string, level: string) => $localize`${name}:name:: ${level}:level:.`,

  audience: $localize`Who can open it`,
  audienceChanged: (audience: string) => $localize`${audience}:audience: can open it now.`,

  link: $localize`Link`,
  linkHelp: $localize`Signed-in people who have the link get access.`,
  linkOff: $localize`Off. Turned on, signed-in people who have the link get access.`,
  linkAddress: $localize`Address of the link`,
  linkOn: $localize`Turn on link`,
  linkLevel: $localize`Access with the link`,
  linkEnds: $localize`When the link ends`,
  linkLost: $localize`This link can’t be shown again. It still works. Make a new one to get a link you can copy.`,
  linkOpened: (count: number) =>
    count === 1 ? $localize`1 person opened it` : $localize`${count}:count: people opened it`,
  linkChanged: $localize`The link is changed.`,
  linkTurnedOn: $localize`The link is on.`,
  renew: $localize`Make a new link`,
  renewTitle: $localize`Make a new link?`,
  renewMessage: $localize`The current link stops working, and people who opened it lose the access it gave them.`,
  renewed: $localize`A new link is ready. The old one no longer works.`,
  turnOff: $localize`Turn off link`,
  turnOffTitle: $localize`Turn off the link?`,
  turnOffMessage: $localize`It stops working, and people who opened it lose the access it gave them.`,
  turnedOff: $localize`The link is off.`,

  never: $localize`Never ends`,
  inDays: (days: number) =>
    days === 1 ? $localize`Ends in 1 day` : $localize`Ends in ${days}:days: days`,
  onDate: $localize`Ends on a date…`,
  date: $localize`Last day of the link`,
  setDate: $localize`Set`,
  ends: (at: string) =>
    new Date(at) <= new Date()
      ? $localize`Ended`
      : $localize`Ends ${formatDate(at, 'dateTime')}:date:`,
});
