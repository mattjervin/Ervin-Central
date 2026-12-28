#!/bin/sh
# Gets a cloud session (Claude Code on the web or the phone app) ready to work on this project: puts the
# private repo at private/, where the scripts, the tests and CLAUDE.md expect it, then runs the tests.
#   sh scripts/cloud-setup.sh
# Start the session with BOTH repositories picked: a cloud session can only reach the ones it started with.
# private/ has to be a real checkout: with a link, the private tests look for js/ in the wrong place.
# Safe to run again: an existing private/ is only brought up to date, never replaced.
set -e
cd "$(dirname "$0")/.."
NAME=ervin-central-private

if [ -e private/.git ]; then
  git -C private pull -q --ff-only || echo "private/ was left as it is (it has its own changes, or GitHub can't be reached)."
elif [ -e private ] || [ -L private ]; then
  echo "private/ exists but isn't a checkout of $NAME. Move it away, then run this again." >&2
  exit 1
else
  # The session's own copy sits beside this one; its address is the one that works here.
  URL=$(git -C "../$NAME" remote get-url origin 2>/dev/null) || URL="https://github.com/mattjervin/$NAME.git"
  if ! GIT_TERMINAL_PROMPT=0 git clone -q "$URL" private; then
    echo "Couldn't get $NAME. Start a new session with both repositories picked (Ervin-Central and $NAME)." >&2
    exit 1
  fi
fi

[ -f private/data/family.json ] || { echo "private/ has no data/family.json, so it isn't the family's data." >&2; exit 1; }
echo "private/ is ready ($(git -C private rev-parse --abbrev-ref HEAD) at $(git -C private rev-parse --short HEAD))."
node --test 'tests/*.test.mjs' 'private/tests/*.test.mjs' >/dev/null || { echo "The tests don't pass; run them to see why." >&2; exit 1; }
echo "All tests pass. Now read private/CLAUDE.md: it wasn't there when this session started."
