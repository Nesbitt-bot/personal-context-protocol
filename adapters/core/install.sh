#!/usr/bin/env sh
# Install a portable, private CLI for the current user. No service or public listener.
set -eu
src=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
prefix=${1:-"$HOME/.local"}
mkdir -p "$prefix/share/pcp/resume" "$prefix/bin"
install -m 644 "$src/pcp-client.mjs" "$src/resume.mjs" "$prefix/share/pcp/resume/"
cat > "$prefix/bin/pcp-resume" <<'SH'
#!/bin/sh
exec node "$(dirname -- "$0")/../share/pcp/resume/resume.mjs" "$@"
SH
chmod 755 "$prefix/bin/pcp-resume"
