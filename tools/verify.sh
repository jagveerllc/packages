#!/usr/bin/env bash
# Local and CI use the same build and pack commands. No signing credentials required.
set -euo pipefail
cd "$(dirname "$0")"/..
export NG_CLI_ANALYTICS=false STORYBOOK_DISABLE_TELEMETRY=1 DOTNET_CLI_TELEMETRY_OPTOUT=1
case "${1:-all}" in
  npm)
    npm ci --no-audit --no-fund
    npm audit --omit=dev --audit-level=high
    npm run lint
    npm test
    node tests/strict-consumer.mjs
    npm run storybook:build
    ;;
  browser)
    # The Storybook the part above built, in the Chromium of CHROME or of the Playwright image.
    CHROME=${CHROME:-$(find /ms-playwright -path '*/chromium-*/chrome-linux*/chrome' | head -1)}
    [[ -x "$CHROME" ]] || { echo "set CHROME to the path of Chromium" >&2; exit 1; }
    export CHROME
    node tests/storybook-smoke.mjs
    ;;
  dotnet)
    SOURCE_REVISION="${SOURCE_REVISION:-$(git rev-parse HEAD)}"
    cd dotnet
    dotnet restore --locked-mode -p:NuGetAudit=true -p:NuGetAuditMode=all -warnaserror:NU1903,NU1904
    dotnet test -c Release --no-restore -p:SourceRevisionId="$SOURCE_REVISION"
    dotnet pack -c Release --no-restore --no-build -p:SourceRevisionId="$SOURCE_REVISION" -p:RepositoryCommit="$SOURCE_REVISION"
    ;;
  release)
    # The archives of the parts above, then the tools and the files other repositories copy.
    python3 tools/release.py --revision "$SOURCE_REVISION" --build "$BUILD_ID" ${TAG_NAME:+--tag "$TAG_NAME"}
    python3 -m unittest discover -s tools
    python3 tools/repos.py check packages
    ;;
  all)
    SOURCE_REVISION=$(git rev-parse HEAD)
    export SOURCE_REVISION BUILD_ID=local
    for part in npm dotnet release; do bash tools/verify.sh "$part"; done
    if [[ -n "${CHROME:-}" ]]; then bash tools/verify.sh browser; fi
    ;;
  *) echo "usage: tools/verify.sh [npm|browser|dotnet|release|all]" >&2; exit 2 ;;
esac
