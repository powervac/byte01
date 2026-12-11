#!/bin/sh
# Builds native/cmdkeys.m into electron/cmdkeys.node. Needs the Xcode command line tools and the
# headers that come with Node. Usage: sh native/build.sh [output file] [extra compiler flags]
set -e
cd "$(dirname "$0")/.."
[ "$(uname)" = Darwin ] || exit 0
OUT="${1:-electron/cmdkeys.node}"
[ $# -gt 0 ] && shift
INCLUDE="$(node -p "require('path').resolve(process.execPath, '../../include/node')")"
clang -bundle -undefined dynamic_lookup -fobjc-arc -framework AppKit -arch "$(uname -m)" \
  -mmacosx-version-min=11.0 -O2 -I"$INCLUDE" "$@" -o "$OUT" native/cmdkeys.m
