#!/usr/bin/env bash

[[ -n "$CLAUDE_NESTED_RUN" ]] && exit 0

if [[ "$(uname -s)" == "Darwin" ]]; then
  exec afplay /System/Library/Sounds/Funk.aiff
else
  exec pw-play /usr/share/sounds/freedesktop/stereo/bell.oga
fi
