# @jagveerllc/platform

The parts of a web page that the Jagveer applications share, for Angular 22. Each area is its own entry point:

| Entry point      |                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------- |
| `/start`         | `startApp`: everything between `index.html` and the application's routes           |
| `/auth`          | Sign-in, guards, drafts kept on the device                                         |
| `/config`        | `/api/config`, the instance's name, colours and links                              |
| `/shell`         | The frame, the sign-in page, workspaces, page titles, limits, the AI model         |
| `/settings`      | The settings of a person and a workspace: one frame, its first pages, and the rows |
| `/preferences`   | What a person chose, kept with their account                                       |
| `/accounts`      | API keys, reports                                                                  |
| `/channels`      | Posts to Slack, Teams or somebody's own server                                     |
| `/http`          | The API client: retries, the end of a session, failures in words                   |
| `/lists`         | Lists that are read page by page                                                   |
| `/notifications` | What happened that is about the person, how much of it is new, and their settings  |
| `/ui`            | Dialogs, menus, tabs, toasts, undo, copying, sharing, unsaved work                 |
| `/i18n`          | Dates and numbers in the person's region                                           |
| `/testing`       | The same with a stand-in for sign-in, for tests only                               |

`test-accounts/` is a stand-in for Accounts, for end-to-end tests and local development (`node node_modules/@jagveerllc/platform/test-accounts/server.mjs`).

The components need the styles of `@jagveerllc/design`, and Tailwind has to see their templates:
`@source "../node_modules/@jagveerllc/platform/fesm2022/*.mjs";`. The guide is `docs/browser.md` in the source repository.

Licensed under AGPL-3.0-only. See LICENSE and NOTICE for source and attribution.
