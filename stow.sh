#!/usr/bin/env bash

set -euo pipefail

mkdir -p ~/.config
mkdir -p ~/.local/bin
mkdir -p ~/.emacs.d
mkdir -p ~/.claude

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OS="$(uname -s)"

stow -t ~/.config config-shared
stow -t ~/.local/bin localbin-shared
stow -t ~/.emacs.d emacs
stow -t ~/ zsh
stow --no-folding -t ~/ home-shared
stow --no-folding -t ~/.claude claude-code

if [[ "$OS" == "Linux" ]]; then
  stow -t ~/.config config-linux
  stow -t ~/.local/bin localbin-linux
  stow -t ~/ home-linux
elif [[ "$OS" == "Darwin" ]]; then
  stow -t ~/.config config-mac
  stow -t ~/.local/bin localbin-mac
fi

if command -v go >/dev/null; then
  "$HERE/go-tools/build.sh"
else
  echo "go is not installed, skipping go-tools build"
fi
