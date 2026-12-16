#!/bin/bash

go_prune=(-not -path '*/vendor/*' -not -path '*/node_modules/*' -not -path '*/.git/*')

has_js_ts_files() {
  local result
  result=$(find src \( -name '*.js' -o -name '*.ts' -o -name '*.jsx' -o -name '*.tsx' \) -print -quit)
  if [ -n "$result" ]; then return 0; else return 1; fi
}

has_go_files() {
  local result
  result=$(find . -name '*.go' "${go_prune[@]}" -print -quit)
  if [ -n "$result" ]; then return 0; else return 1; fi
}

if [ -d src ] && has_js_ts_files; then
  npm run format || true
fi

if has_go_files && command -v gofmt >/dev/null 2>&1; then
  find . -name '*.go' "${go_prune[@]}" -print0 | xargs -0 gofmt -w || true
fi
