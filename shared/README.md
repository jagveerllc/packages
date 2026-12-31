# Shared files

What every repository has the same of, but can't install as a package: build scripts, lint rules, charts. Each
file here is the original. The copies are in the repositories, and `tools/repos.py` writes and checks them.

| Folder | Copied to |
| --- | --- |
| `builds/` | every repository that builds on Cloud Build |
| `services/` | the seven applications and Administration: a .NET server with an Angular app |
| `releases/` | those and the sites: they publish the images in their `cloudbuild/images.txt` |
| `apps/` | the seven applications, whose charts are alike |
| `products/` | the applications without Accounts |
| `public/` | the open-source repositories: the applications, Administration, this one, the connectors and `ayr` |
| `libraries/` | this repository and `ayr`: they publish packages on public registries |
| `sites/` | the two site repositories |
| `translated/` | the applications whose pages come in several languages |
| `playwright/` | the applications whose end-to-end tests are Playwright's |

A file's path below its folder is its path in the repository. `@app@`, in a path or in the text, is the repository's name.
`GROUPS` in `tools/repos.py` has the lists, and `WITHOUT` the few copies that a repository does without, with the reason.

## The apps' charts

`services/charts/@app@/` has what the chart of every service is made of: names, images, database settings and Deployments as templates
(`_common.tpl`, `_workload.tpl`), the migration Job, and `ci/assert.sh`, what its checks are written with. Administration's chart
has only these, and its own components.

`apps/charts/@app@/` has what every app runs, Accounts included: the API, a worker when `worker.enabled` is in the chart's values, the web app,
the migration Job, the bundled PostgreSQL, routes, network policies and the Secret. A chart adds only what is its own:

- `values.yaml` and `values.schema.json`. `settings.schema.json` here is `definitions.settings` in every schema: the settings that
  all apps have. `templates/_settings.tpl` turns them into environment variables.
- `templates/_helpers.tpl` with the six `@app@.own.*` templates that `_common.tpl` lists: its own secret keys, settings,
  variables, routes and hosts. They may be empty.
- `templates/validate.yaml`, which begins with `include "@app@.validate"` and refuses values that contradict each other.
- Templates for parts that only it has, such as Arxtic's collab service or Chaox's cloudrunner.
- `ci/template-assertions.sh`, which begins with `. "$(dirname "${BASH_SOURCE[0]}")/checks.sh"`, checks only what is its own and
  ends with `finish`. `checks.sh` checks the rest, the same for all, on `ci/default-`, `ingress-` and `hosted-values.yaml`.
  An app's own values files are `ci/<what>-values.yaml`. Every one of them goes on top of `ci/base.yaml`.

## Logos and icons

Edit `brands/<brand>/logo.svg` and the light and dark colours in `accent.css` here.
`jagveer/` supplies the company mark for Accounts, the portfolio and jagveer.com.
Start with clean checkouts. From the repository root with npm dependencies installed, regenerate
the affected brand and review the images. The following commands update Ayrport.

```sh
CHROME=/path/to/chromium node tools/brand-icons.mjs ayrport
python3 tools/repos.py sync ayrport accounts marketing connectors
python3 tools/repos.py check ayrport accounts marketing connectors
```

The generator creates the favicon, Apple touch icon, 48 and 96 pixel search icons and 192 and 512 pixel PNGs.
For product brands it also creates a maskable home screen icon and a JPEG for assistants.
`BRANDS`, `SITES_OF` and `WITHOUT` in `tools/repos.py`
select the copies for each app, login page, website and plugin. Include the portfolio and
Administration when updating `jagveer`. Review the full diff in each checkout, as `sync` also updates shared files, image references
and chart schemas. Regenerate social images separately in the site repositories and check the rendered pages.

## Container images

`images.Dockerfile` is the table of the images that all repositories build, test and run with. A reference anywhere is
`name:tag@digest`, with the digest of the table. Dependabot updates the table.

## The web server's log

`apps/docker/nginx/snippets/` has two files for each app's `default.conf.template`:

- `request-log.conf`, included at the top, defines the log `requests`: a line per request without its query and without the page it came
  from. Both can hold what opens something: a signed link, an invitation, the code that ends a sign-in. Each `server` says
  `access_log /var/log/nginx/access.log requests;`.
- `secret-path.conf` goes into a `location` whose path is a secret, such as `/join/<token>`. Nothing of it is logged. The location
  ignores the case (`location ~* ^/api/feeds/`), because the API answers `/api/Feeds/<token>` as well. It goes inside
  `location ^~ /api/`, which would otherwise win.

A new route with a token in its path needs a location of its own. Better, put the token in a header, a form or the fragment.
nginx's error log can't be shaped: it quotes the whole request when the API doesn't answer, so a token in a query should end soon.

## Changing something

```sh
python3 tools/repos.py sync              # after a change here: writes the copies, image versions and digests in every checkout next to this one
python3 tools/repos.py check arxtic      # what differs in one of them
python3 tools/repos.py versions          # libraries that repositories use at different versions
```

Test the change in one repository first, then commit each checkout. CI checks this repository's own references. Run `check`
without names before a release: it needs every repository.

Before adding a file, see whether a package can carry it. If it can't, it belongs here only when it is the same everywhere.

## The build library

`builds/cloudbuild/lib.sh` has the steps of a build. A repository's `cloudbuild/ci.yaml` calls them and adds its own tests:

| Function | What it does |
| --- | --- |
| `cb_begin_ci`, `cb_check <name> <command>`, `cb_verify_ci <names>` | run every check even after a failure, and fail at the end; the last step is `ci-verified`. A newer push to `main` stops them within about a minute |
| `cb_no_skips <folder>` | fails the check when a .NET test was skipped |
| `cb_lint` | shellcheck on every script, yamllint on the build configs |
| `cb_secrets` | gitleaks over the history, or over the files alone in a build without a connection to GitHub, as in this repository; reviewed findings are in `.gitleaks.toml` |
| `cb_charts` | helm lint, Kubernetes schemas and `ci/template-assertions.sh` for each chart |
| `cb_build_images load` | the images of `cloudbuild/images.txt`, as `<name>:local` |
| `cb_postgres`, `cb_compose_override` | a database for tests; compose with images from Google's mirror and on an old Docker |
| `cb_host_run`, `cb_run` | a command on the build machine's network, or in another image |
| `cb_install helm kubeconform jq` | tools, checked against their published checksums |
| `cb_upload_reports` | test reports to the reports bucket |

`releases/cloudbuild/publish.yaml` and `release.yaml` need no change in a repository (marketing has its own). They read
`cloudbuild/images.txt`, a line per image: name, Dockerfile, build context, and the stage if it isn't the last.
