#!/bin/bash

set -euo pipefail

SUBCOMMANDS="log show diff status blame ls-files ls-tree describe shortlog cat-file grep rev-parse"

if [ "$#" -lt 2 ]; then
  echo "usage: git-in.sh <dir> <subcommand> [args...]  (subcommands: $SUBCOMMANDS)" >&2
  exit 2
fi

DIR="$1"
SUBCOMMAND="$2"
shift 2

case " $SUBCOMMANDS " in
*" $SUBCOMMAND "*) ;;
*)
  echo "git-in.sh only runs read-only subcommands ($SUBCOMMANDS), not '$SUBCOMMAND'." >&2
  exit 2
  ;;
esac

for ARG in "$@"; do
  case "$ARG" in
  --output | --output=* | --ext-diff | --textconv | --filters | -O* | --open-files-in-pager*)
    echo "git-in.sh refuses '$ARG': it writes files or runs programs from the repository's config." >&2
    exit 2
    ;;
  esac
done

case "$SUBCOMMAND" in
diff | log | show) set -- --no-ext-diff --no-textconv "$@" ;;
blame) set -- --no-textconv "$@" ;;
esac

cd "$DIR"

exec git \
  -c core.hooksPath=/dev/null \
  -c core.fsmonitor=false \
  -c safe.bareRepository=explicit \
  -c protocol.ext.allow=never \
  -c submodule.recurse=false \
  --no-pager "$SUBCOMMAND" "$@"
