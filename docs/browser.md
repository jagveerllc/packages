# The browser guide

How an app's web page uses `@jagveerllc/platform`, an Angular 22 library with one entry point per area. Angular, the router,
forms, `@angular/localize`, RxJS and `oidc-client-ts` are peers, and `marked` for an app that shows Markdown: install the
versions in this repository's `package-lock.json`.
[Design](design.md) has the styles.

## Start

`index.html` has `<app-root></app-root>`, and `main.ts` nothing but this:

```ts
import { startApp } from '@jagveerllc/platform/start';

void startApp<Settings>(() => ({ routes, pages, workspaces: WorkspaceService }));
```

It reads `/api/config`, applies the instance's region and colours, and provides the router, the API client, sign-in,
workspaces, page titles, the confirmation outlet, toasts and announcements. `Settings` is the type of the app's own
`settings` in that answer. Inject it all as `PLATFORM_CONFIG`, or name it with its type once:
`export const APP_CONFIG = platformConfigToken<Settings>()`. `pages` says which pages an instance may open first
(`destinations`) and which feature turns off which page (`features`). `providers` is for what only this app has.

## Sign-in

`/auth` signs people in at Accounts and keeps the session in the browser's `localStorage`, so that it holds in every tab and after a
restart. Any script that runs on the page could read it. Two rules keep others' scripts out, and every app follows both:

- The Content-Security-Policy allows no script from elsewhere, no inline one and no `eval`. Never add `'unsafe-inline'` to `script-src`.
- Nothing that people, sources or tools wrote is shown as HTML, except through [`/markdown`](#markdown) or HTML that the server made.

An access token works for five minutes. A refresh token works once: when somebody uses a copy, Keycloak ends the session. Signing out
removes both, which is what people do on a computer they share.

## Google Analytics

For events that only the page can observe, such as playback starting, use `BrowserActions` from
`@jagveerllc/platform/measurement`. Register a fixed name with [`MapBrowserActions`](server.md#google-analytics)
and call `this.browserActions.count('music_played')` when playback starts. Inject the service with
`private readonly browserActions = inject(BrowserActions)`. If the server already counts an action, skip the browser call.

The browser sends the action to the app's own API after checking sign-in and consent. The API decides whether to
forward it. Keep Google's tag and the Measurement Protocol secret out of the app's pages. The
[website consent flow](../shared/products/docs/shared-settings.md#connect-the-website) runs on the operator's site.

## When a new version comes

While an update runs, the page can come from the new version and one of its files from the old one. A tab that stays open asks for
files that no longer exist. Both load the page again, from the version that is there by then:

- `new-version.js` does it for what `index.html` loads. It comes first there, and the app serves it from its own root:

  ```html
  <base href="/" />
  <script src="new-version.js"></script>
  ```

  ```json
  "assets": [
    { "glob": "new-version.js", "input": "node_modules/@jagveerllc/platform/start", "output": "/" }
  ]
  ```

- `startApp` does it for a page whose file is gone, and opens the page the person asked for. Offline the app stays as it is, and
  says that the page couldn't be loaded. An app that loads something later, such as a diagram, says itself when that fails.

A tab loads itself again at most five times, over three quarters of a minute. After that the page says so and has a button.
`UnsavedChanges` asks before what isn't saved is lost, as for any other way out.

When the session ends while a page is open, a message says so and the page stays, with what the person was writing. Sending it fails
with a link that opens the sign-in in a new tab, and once the same person is signed in there this page works again.

The server's half is `docker/nginx/snippets/app-files.conf`, a [shared file](../shared/README.md): a browser keeps the files with a
hash in their name for a year, and never the answer that one is missing.

## Routes

```ts
export const routes: Routes = [
  ...signInRoutes('Documents that keep themselves up to date'),
  {
    path: '',
    component: MainLayout,
    canActivateChild: [authGuard],
    children: [
      { path: '', pathMatch: 'full', component: WorkspaceHomePage, canActivate: [workspaceHomeGuard] },
      settingsPages([{ path: 'connect', title: 'Connect an assistant', component: ConnectAssistantPage }]),
      {
        path: 'w/:slug',
        component: WorkspaceShell,
        canActivate: [workspaceGuard],
        children: [{ path: 'documents', title: 'Documents', component: DocumentsPage }, workspaceSettingsPages()],
      },
    ],
  },
];
```

- `signInRoutes` from `/shell` adds `/signin` and `/auth/callback`. The guards wait for the session and bring people back where they
  wanted to go, such as an invitation, also when the account has to be made first.
- `WorkspaceHomePage` opens the workspace used last. It also explains a new account that isn't ready, an instance that
  doesn't let the person in, and a failed load.
- `workspaceGuard` leads from a former address of a workspace to the same page at the present one. A tab that is open while the handle
  changes goes on working.
- `settingsPages` and `workspaceSettingsPages` are the [settings](#settings).
- `WorkspaceShell` says so when the plan doesn't include the app. Its pages are built anew when the workspace changes. A
  route with `data: { layout: 'full' }` gets the whole window, without the footer: an editor, a map.
- Every route has a `title`. A page that is named after its content calls `inject(PageTitle).set(name)`.

## The frame

```html
<app-shell [nav]="nav()" [userMenu]="menu">
  <app-palette-button appbarTools />
  <app-command-palette [nav]="nav()" [source]="search" />
</app-shell>
```

`AppShell` is the app bar, the menu on small screens, the workspace switcher, the user menu, the skip link,
`<main>` with the page, and the footer. The app's layout component has only the lists, and `appbarTools` for buttons of
its own. An element with `pageNotice` stands above every page, such as a line that says why someone can't write.
Anything else inside the element stays between the page and the footer while pages change. An item's `key` is the name
that `Navigation:Order` and `Navigation:Hidden` use. `[quiet]="true"` takes the bar and footer out of reach while
something covers them. By itself, the user menu has "Settings" and one link to Accounts, where people find billing, usage and the
rest. `menu` is for what only this app adds, and never for a setting or another page of Accounts.

## Search and commands

`<app-command-palette>` from `/palette` is one box on Ctrl+K (⌘K on a Mac). On its own it finds the pages of the bar, by their
`keywords` too, the pages of the settings, and the other workspaces. "?" shows the keyboard shortcuts. The app adds its content and what it can do:

```ts
readonly search: PaletteSource<{ stories: Hit[]; people: Profile[] }> = {
  find: (query) => ({ stories: this.stories.search(query), people: this.people.search(query) }),
  groups: (query, found) => [
    { name: 'Stories', items: (found?.stories ?? []).map((hit) => ({ key: hit.id, label: hit.title, link: ['/stories', hit.id] })) },
    { name: 'Actions', items: rankBy(this.actions(), (action) => action.label, query) },
  ],
};
```

- `find` asks the server once typing pauses, and an answer that comes too late is never shown. A request that fails is missing in
  `found`, and the box says that some results couldn't be loaded. The app catches nothing: it only passes `inlineErrors()`.
- `groups` may read signals. For an empty box, `query` is `''`: show what was opened last.
- `rankBy` sorts what the page already has: every word has to be in it, and a name that starts with the text comes first.
- `inject(Palette).open(text)` opens it from anywhere. The app's own shortcuts go after `paletteShortcuts()` in `[shortcuts]`.
- A shortcut of a single key is read with `inject(SingleKeys).pressed(event)`: the key, or null in a text field, over a dialog,
  or when the person turned such keys off. The switch is in the settings and in the list of shortcuts, for "?" and all of the app's own.
- A key that an editor has taken (`preventDefault`) doesn't open it.

## Workspaces

`Workspaces` has the list, the current one, and what its role and plan allow: `canEdit`, `canManage`, `isOwner`,
`hasFeature('ai')`, `limit('projects')`, `accountUrl('billing')`. An app with questions of its own extends it. The server
decides again.

Show what a plan allows with `<app-limit-meter>`, and `<app-limit-notice>` where people add something. The notice shows
itself when little is left.

## Requests

`HttpClient` sends the person's token to this origin's `/api` and nowhere else, tries a failed read twice more, ends a
session that is over, and shows a toast for a failure, with the account center's page for a plan problem.

- A page that shows the failure itself passes `inlineErrors()` as the request's context.
- `errorMessage(error)` is the sentence, `problemCode(error)` the code, and `isNotFound(error)` is true only for a 404.
- `<app-load-error>` with a retry is for everything that couldn't load. The empty state is only for an empty answer.
- `UPLOAD_HTTP` is the client for an upload that shows its progress.
- `pagedList({ fetch, noun })` with `<app-load-more>` reads `{ items, nextCursor }`.
- `EventStreams` reads an answer that [arrives bit by bit](server.md#an-answer-that-arrives-bit-by-bit):

  ```ts
  type Reply = { event: 'step'; data: Step } | { event: 'answer'; data: Answer };
  this.request = inject(EventStreams)
    .send<Reply>('/api/ask', { question })
    .subscribe({ next: (reply) => …, error: (error) => this.fail(errorMessage(error)) });
  ```

  Unsubscribing stops the server. `follow(url)` is for something that goes on without the page, such as a job: after a cut it
  reads on, without repeating anything. It completes after the last event, and fails the same way whether it was refused or went
  wrong halfway.

## Telling, asking and keeping

| For | Use |
| --- | --- |
| Something that happened | `ToastService`; with a way back, `toasts.undo(message, undo)` |
| Something only visible on screen | `Announcer.announce(text)` |
| "Are you sure?" | `ConfirmService.ask(...)`, or `<app-confirm-dialog>` with an `error` for an action that can fail |
| Unsaved work | `trackUnsavedChanges(...)` in the page and `unsavedChangesGuard` on the route. Signing out asks too |
| Text someone hasn't sent | `DeviceDrafts`: kept on the device for seven days, erased when they sign out |
| Copying and sharing | `<app-copy-field>`, with `secret` for what is shown once; `copyText(text)` for a button without a field; `<app-share-button>`, or `LinkSharing.share(...)` from a button of your own |
| A dialog | `<app-dialog heading="New project" (closed)="…">` with `dialog-body` and `dialog-footer` inside. It has the focus, Escape, the button and the click outside. `appDialogFocus` is for a panel of another form |
| Menus and tabs | `appMenuKeys`, `appTabList` with `appTab` |
| Moving something with a script | `scrollBehavior()` for `scrollIntoView`, `reducedMotion()` for the rest |
| Dates and numbers | `regionDate`, `regionNumber`, `relativeTime`, `relativeDate`, or `formatDate` and the like |
| The AI model | `<app-model-select>`, and `AiModelChoice.requested()` in the request |

## Charts

`<app-column-chart>` from `/charts` draws columns over days or any other list, with a readout for the pointer and the
arrow keys, and every number in a table. `values` has one number for each series. Several series make a stack.

```html
<app-column-chart label="Plays per day, UTC" [series]="[{ name: 'plays' }, { name: 'players', aside: true }]" [columns]="days()" />
```

`aside` is for a number that isn't part of the height. `color` keeps a series' colour whatever else is in the chart, and
`format` writes the values: it gets the step between two lines as well when it writes the axis.

## An assistant

`<app-assistant>` from `/assistant` is a conversation with the app's AI: the questions, what the AI did, its answers with their
sources, and the box to ask in with the choice of model. It fills the height it is given, so the same one works in a side
panel, a drawer or a page with `data: { layout: 'full' }`.

```html
<app-assistant
  [turns]="chat.turns()"
  [maxLength]="8000"
  [suggestions]="['When do we ship?']"
  (ask)="chat.ask($event)"
  (stop)="chat.stop()"
  (retry)="chat.retry($event)"
  (restart)="chat.restart()"
>
  <p assistantIntro>Ask about anything you can open.</p>
  <ng-template [appTurnDetails]="chat.turns()" let-turn let-last="last">
    @if (turn.change; as change) { <app-change [change]="change" [open]="last" /> }
  </ng-template>
</app-assistant>
```

- The app's store has the turns and talks to the server. A turn is an `AssistantTurn`, extended with the app's own fields:
  change its `answer`, `steps` and `state` while the answer comes in. The view follows the end until the person scrolls up.
- What the AI proposes goes into `appTurnDetails`, with the button that approves exactly what is shown.
- A link in an answer is text unless the turn's `allowedLinks` has its address: list what the person gave or the AI read. Otherwise
  text that the AI read somewhere could make it write a link that carries away what it read elsewhere.
- `assistantContext` goes above the box (what the question is about), `assistantTools` next to the model (what to search).
- `[canAsk]="false"` leaves out the box, for someone who may only read. Say why above it.
- `[(draft)]` is what is in the box. Keep it in the store when closing the panel shouldn't lose it.

`<app-conversations>` lists the conversations that the server keeps for the person, the one used last first, with a button for a
new one. Put it beside the panel, or in its place on a small screen.

```html
<app-conversations
  [list]="chat.saved"
  [active]="chat.id()"
  [remove]="chat.remove"
  (started)="chat.restart()"
  (opened)="chat.open($event)"
  (removed)="$event === chat.id() && chat.restart()"
/>
```

- `list` is a [`pagedList`](#requests) of conversations with `id`, `title` and `updatedAt`. The component loads it when it appears.
  After an answer the store calls `saved.load({ keep: true })`.
- `[remove]` deletes one on the server: `(id) => firstValueFrom(http.delete(…, inlineErrors()))`, because the question shows the
  error. Without it, there is no button.

## Markdown

`<app-markdown [text]="simulation.readme" />` from `/markdown` shows Markdown that a person or a model wrote, with tables and
tick boxes. It makes no HTML from it: tags show as text, only web and mail addresses become links, in a new tab, and an
image is a link to itself, so a reader's address never reaches another site. It takes the size and colour of the text around it.
`[headingLevel]` is the level of a `#` heading, one below the heading above it.

## Pages every app has

- `notFoundRoute()` from `/shell` is the last child of the frame's route.
- `<app-api-keys-page [permissions]="permissions()" example="/api/workspaces/{slug}/products" feature="agents" />` from `/accounts`
  is what the [settings page](#settings) `settings/api-keys` shows. The server's side is [`AddApiKeys`](server.md#people-workspaces-and-plans).
  `permissions` are its scopes in its order, each with a `label` and `description`, and `disabled` where the person's role doesn't
  allow it. Every key has the first one. `example` is a GET request that works with any key, for the command it shows. `feature` is what the
  plan has to include. What stands inside the element is above the list. `<app-api-keys [source]>` is the list alone, for an app whose
  keys aren't a workspace's.
- `ConnectPage` explains how to connect an assistant, at `connect` among the settings. The app passes its four sentences.
- `<app-report-button heading="Report this post" kind="post" [itemId]="post().id" />` from `/accounts` reports something others
  published. Don't offer it on the person's own work, which Accounts refuses. Show it to a visitor too: they can sign in, or
  send a copyright notice, which needs no account. The notice goes to the instance's `support` link. When that is an email
  address, the email has the page's address, `kind` and `itemId`, for a moderator to report it. Otherwise the dialog links to that
  page. `label` is for a button that is too small for the heading. Where a menu item opens it, use `<app-report-dialog>` itself.
- `<app-hidden-notice>Nobody else sees this post.</app-hidden-notice>` from `/accounts` tells someone that a moderator hid what
  they made, and leads to the decision, where they can appeal.

## Settings

Every app has the same settings: "Settings" in the user menu opens `/settings`, with all of a person's pages and the workspace's on the
left. The app lists its own, and the frame, the menu, the links to the account center and the entries in the search box follow.

```ts
settingsPages([
  { path: 'settings/reading', title: 'Reading', component: ReadingSettings },
  { path: 'settings/notifications', title: 'Notifications', component: NotificationSettings },
  { path: 'settings/api-keys', title: 'API keys', component: ApiKeysPage },
  { path: 'connect', title: 'Connect an assistant', component: ConnectAssistantPage },
]),

// Among the children of 'w/:slug'
workspaceSettingsPages([{ path: 'settings/export', title: 'Export', component: ExportPage, data: { needs: 'Admin' } }]),
```

- `/settings` is there without being listed. It has the theme, the language, the shortcuts and the AI model, each where the app has it.
  `/w/:slug/settings` has the workspace's details, which are changed in Accounts.
- A page is a normal one: `<div class="page">` with a `.page-header`, then a `.card` for each group. `data.label` is a shorter name for the
  menu, or null for a page that only another one leads to, and `data.needs` the least role: without it the page isn't listed and can't be opened.
  `data: { kind: 'Team' }` keeps a page out of Personal workspaces, and the command palette finds it by its
  address and `data.keywords` too.
- `filesPage($localize`Both count the pictures of stories.`)`, among the workspace's, is `/w/:slug/settings/files`: what the workspace's files take
  of the plan's storage and [downloads](server.md#how-much-may-be-downloaded).
- An app whose pages are all in this frame, such as the account center, arranges them: `data: { group: 'Shop' }` puts a page under a heading
  of its own, `place: 'first'` or `'last'` says where it is among the others, and `shown: () => inject(Sales).open()` leaves it out while
  the answer is no. `settingsPages([…], { label: 'All pages', workspaceFirst: true })` names the navigation and puts the workspace's pages
  above the person's. Then the person's menu has no link to the settings, because every page shows them. An app with a few settings
  needs none of these.
- In an app that visitors use, a page for signed-in people has `canActivate: [authGuard]`. The others keep their choices in the browser.
- What belongs to one thing, such as a project or a document, has its settings there and not here.

**What a person chooses** is a `Preference` from `/preferences`: a name, what holds until they decide, and how to read what was kept.
There is no "Save": it is stored at once, with their account, and is the same on every device.

```ts
export const SPEED = oneOf('stories.speed', [0.75, 1, 1.5, 2], 1);
export const FEED_SOUND = onOff('feed.sound', true);
export const HIDDEN_KINDS = someOf('explore.hiddenKinds', KINDS);     // Several of a list, none at first

readonly speed = inject(Preferences).value(SPEED);                     // A signal, for whatever follows the choice
```

```html
<app-setting-select label="Speed" hint="How fast a story is read aloud." [options]="speeds" [preference]="SPEED" />
<app-setting-switch label="Sound in the feed" [preference]="FEED_SOUND" />
```

- `inject(Preferences).set(SPEED, 1.5)` is for a control elsewhere, such as a player's own button. It answers false when saving failed: the
  old value is back then, and a toast has said why.
- The server needs [`MapSettings()`](server.md#what-a-person-chose), and nothing for a new setting.
- A visitor's choices stay in the browser. When they sign in, what the account doesn't have yet goes there. Signing out removes them.
- A row of another kind is an element with `setting` that has the label and a `setting-control`. `[value]` and `(chosen)` or `(changed)` are for a
  value that isn't a preference, such as one that others see.
- `localStorage` is only for what belongs to the device itself, such as how wide a panel is, or a line that was closed.

## Notifications

`/notifications` has the page with what happened that is about the person, and the number in the bar.

```ts
{
  path: 'notifications',
  title: 'Notifications',
  component: NotificationsPage,
  data: {
    subtitle: 'Mentions, replies and new followers.',
    filters: [{ id: 'mentions', label: 'Mentions and replies', kinds: ['mention', 'reply'] }],
  },
}

// Among the pages of settingsPages. `choices` is for an app that lists its own.
{ path: 'settings/notifications', title: 'Notifications', component: NotificationSettings, data: { choices: true } }

export class MainLayout {                           // The frame counts, and gives the number to the page's entry.
  readonly notifications = inject(Notifications);
  readonly nav = computed<NavItem[]>(() => [
    { label: 'Notifications', link: '/notifications', badge: this.notifications.count() },
  ]);

  constructor() {
    this.notifications.watch();
  }
}
```

The number is what is new since the person last opened the page. An entry stays marked until they open it or mark all read. The
app keeps the entries, who gets one, and when each person last looked. Its server writes the sentences, so that an email or a post
to a channel can say the same, and answers for the signed-in person:

| Request | Answer |
| --- | --- |
| `GET /api/notifications?cursor=&unread=true&kind=mention,reply` | `{ items, nextCursor }` of [`NotificationItem`](server.md#formats), the newest first. Without `unread` and `kind`: all |
| `GET /api/notifications/count` | `{ count }`: unread and newer than the last `seen`. 100 is enough, the bar shows 99+ |
| `POST /api/notifications/seen` | 204. The page is open |
| `POST /api/notifications/read` with `{ ids }` | 204. Without `ids`: all of them |
| `GET /api/notifications/choices` | `{ items }` of `NotificationChoice`. Only for `choices: true` |
| `PUT /api/notifications/choices/{id}` with `{ value }` | 204 |

`choices` is what the app itself lists. Email is chosen in the account center, and the settings link to it. Several people who did the
same are one entry, with the last of them in `by`.

With [push](server.md#on-a-phone-or-computer) the settings have "Notify me on this device". On an iPhone or iPad that works only for an
app on the home screen, and the page says so. The app serves the script that shows the entries, from its own root:

```json
"assets": [
  { "glob": "push-worker.js", "input": "node_modules/@jagveerllc/platform/push", "output": "/" }
]
```

Its Content-Security-Policy needs `worker-src 'self'`.

## On the home screen

Every app can be put on the home screen of a phone or tablet, where it opens full screen under its own icon. There is no other
mobile app. The frame offers it, in the words for the person's own phone:

- "Add to home screen" in the user menu, in the menu on small screens for visitors, and on the first page of the settings. On a
  computer the settings say to open the app on a phone.
- A line above the page, once and not before a person's second day. It is gone for good when they add the app or close it.
- Where the browser has its own prompt, one tap opens it. An iPhone or iPad has none, so a dialog shows the steps.

An app with a layout of its own puts `<app-home-screen-suggestion />` above its page, and leaves it out where the page needs the
whole screen. The rest is in `startApp`, `AppShell`, `UserMenu` and the settings.

It needs `<link rel="manifest" href="/api/manifest.webmanifest" />` in `index.html`, `manifest-src 'self'` in the
Content-Security-Policy, and the icons that `tools/repos.py sync` copies into `public/`. Without the link nothing is offered. An
instance with its own `Branding:Favicon` has that one as its icon, and a phone may need a picture of 192 pixels or more for it.

## A bug report

"Report a bug" is in the user menu of every app once Accounts has an address for it (`BugReports:Email`, one for all the apps), or when the
installation sends its [reports](../shared/products/docs/shared-settings.md#reports) to Support. The dialog
asks what went wrong and adds a picture of the page and the browser's log. It shows both before anything is sent, and the person can
leave either out. The report arrives as an email that can be answered, or as a case in Support. Without `SendCopies` Support gets the text
alone, and the dialog offers nothing else. An app does nothing for it, except:

- The picture is drawn from the page itself, without a prompt of the browser. What a frame of another origin shows is missing. A
  WebGL canvas that isn't drawn all the time needs `preserveDrawingBuffer: true`, or it is empty too.
- The dialog shows the page path. The log keeps up to 42,000 characters of console messages, uncaught errors and requests in memory.
  The app omits object contents, query strings, fragments, private link credentials and likely keys. Review the preview before sending.
  Don't write what people made to the console.
- A proxy in front of the app has to let 1 MB through at `/api/bug-reports`, which is also the default of nginx.

## Who has access

`<app-share-dialog>` from `/sharing` shares one item: people and groups with their levels, who can open it at all, and the link.
The app gives it a `ShareSource` with a request for each of these. What the source leaves out, the dialog doesn't show: without
`find` it has no list of people, and with one level it doesn't ask for one.

```html
@if (sharing()) {
  <app-share-dialog #dialog [source]="source" (closed)="sharing.set(false)">
    <!-- A section of the app's own, such as a public page -->
    <button type="button" (click)="dialog.change(api.publish(id), published)">Publish</button>
  </app-share-dialog>
}
```

- The server decides who can be found and what they get. `find` answers with people and groups in one list, and `add` may answer
  with a `note` or with a `link` that the person passes on.
- `load` and `find` pass `inlineErrors()`: the dialog shows itself that they failed. The other requests don't: their toast says
  what went wrong, and the dialog puts the control back.
- Not every level is for everyone: an entry's own `levels`, and `linkLevels` for the link, are what the dialog offers there.
- `<app-people-picker [find]="find" (picked)="add($event)" />` is the search alone, for a group's members and the like.

## People

For an app whose work others can see, with [the server's part](server.md#profiles). `provideProfiles()` among the app's
`providers` sends whoever signs in without a handle to Accounts to choose one, and puts their profile in the user menu. From
`/profiles`:

- `<app-profile-name [profile]="post.author" />` everywhere the app says who made something. It has the picture, the name and
  the handle, says when it is an agent, and leads to their page.
- `<app-profile-header>` is the top of that page, at `/u/:handle`. It shows them with their followers, has the buttons to
  follow, block and report them or to edit your own, names the page, leads an old handle to the new address, and says when
  there is nobody. The app adds what they made here:

```ts
{ path: 'u/:handle', component: ProfilePage }

@Component({
  imports: [ProfileHeader, PostList],
  template: `
    <div class="page">
      <app-profile-header #header [handle]="handle()" />
      @if (header.profile(); as profile) {
        <app-post-list [authorId]="profile.id" />
      }
    </div>
  `,
})
export class ProfilePage {
  readonly handle = input.required<string>();
}
```

Buttons of the app's own go inside `<app-profile-header>`. When a person does something that needs a handle, the server's
answer already leads them to the page where they choose one.

## Comments

For what people say about a thing in the app, with their [profile](#people). The app has the routes, the list and the rules
about who sees what. From `/comments`:

- `<app-comment-box>` is where a person writes, or signs in to write. It never loses a text: the app empties `text` when the
  comment arrived. `audience` says who will see it. Always say so where that isn't everyone. Ctrl or ⌘ with Enter sends too.
- `<app-comment-row>` is one comment, a `CommentView`, with the button to report it or, where `canDelete` is true, to delete it. It
  asks before it says `remove`. What `hidden` means the row says itself.

```html
<app-comment-box
  [(text)]="draft"
  audience="Everyone in the workspace sees it, and whoever has a secret link."
  [busy]="sending()"
  [error]="problem()"
  (send)="post($event)"
/>
<ol>
  @for (comment of comments(); track comment.id) {
    <li><app-comment-row [comment]="comment" (remove)="delete(comment)" /></li>
  }
</ol>
```

The app's own buttons, such as "Reply", go inside the row. What goes inside the box stands next to its button, and an element
with `commentAbove` stands above the text. `commentLead` in the row stands before the text, such as whom it answers. After a
comment was deleted, put the focus on the heading of the list, because its button is gone. Requests pass `inlineErrors()`, since
the box shows what went wrong. Keep `draft` in `DeviceDrafts` while it isn't empty.

## A channel to post to

`<app-channel-card>` from `/channels` is the setting for [posts to a channel](server.md#posts-to-a-channel): Slack, Teams or a server
of one's own, what is posted, a test, and why the last post failed. It calls the server's `MapChannel` at `path` itself. Show it only to
people who may change it, and build it anew (`@for` with a `track`) when the owner changes.

```html
<app-channel-card heading="Post to a channel" [path]="'/api/workspaces/' + slug() + '/channel'" [events]="events">
  Tell a channel when somebody mentions the team.
</app-channel-card>
```

`events` has the server's event names with a label and a hint each. `off: true` leaves one out of a new channel until the person
chooses it. `[formats]="['signed']"` offers only a server of one's own, for an agent.

## Languages

An app is written in English and can also come in German, Spanish and French. It marks its words with `i18n` in templates and
`$localize` in code, and `main.ts` loads the person's language before any of that code:

```ts
void startApp<Settings>(async ({ customization }) => {
  await startLanguage(customization, {
    de: () => import('./locale/messages.de.json'),
    fr: () => import('./locale/messages.fr.json'),
  });
  return (await import('./app/app.options')).appOptions();
});
```

- The person's choice comes first, then their browser's languages, then `Instance:DefaultLocale`. `Instance:SupportedLocales`
  limits what is offered. The picker is in the [settings](#settings), and in the footer for a visitor. Dates and numbers follow the
  language. In an app without catalogs the same picker chooses the region for them.
- `angular.json` has `@angular/localize/init` in `polyfills`, and `"format": "json"` for `extract-i18n`. The tsconfigs have
  `@angular/localize` in `types`, and `resolveJsonModule`.
- `npm run i18n:extract` (`ng extract-i18n`) writes `src/locale/messages.json`. Translate its messages in
  `messages.<code>.json` with the same IDs. `npm run i18n:check` runs the shared `scripts/i18n-check.mjs`, also in CI:
  `ng extract-i18n --output-path node_modules/.cache/i18n && node scripts/i18n-check.mjs node_modules/.cache/i18n/messages.json`
- Read a `$localize` text when it is shown, never in a constant that is imported before the language is known. Mark a
  short word with a meaning when it could be read in two ways: `i18n="a verb|"`.
- Never translate what people wrote, names, or a message from the server.
- `language()` is the language shown.

The library brings its own words in every language, and `startLanguage` loads them with the app's. `ng extract-i18n` finds them
in an app too, so they are in its `messages.json`. Its `messages.<code>.json` leaves them out, and the check says which.
Because of them every app needs `@angular/localize/init` in its `polyfills`, also one that is only in English.

In this repository, `npm run i18n:extract` writes `packages/platform/i18n/locale/messages.json`. The lint finds a template text
without a mark. A label with a value in it (`Remove Ada`) goes in code: Angular sets a translated `aria-label="Remove {{ name }}"`
as a property, so the element has no label.

## Tests

`provideTestApp({ config, auth })` from `/testing` provides what `startApp` does, with `StubAuthProvider` instead of a
sign-in. `testWorkspace({ role: 'Viewer' })` makes a workspace. Never import `/testing` in the app. End-to-end tests run
against [test-accounts](../packages/platform/test-accounts/README.md).
