#!/bin/sh
# Builds dist/PrintCenter.exe on the Mac. Needs Go 1.27+ (set GO=/path/to/go if it isn't on the PATH).
set -e
cd "$(dirname "$0")"
GO=${GO:-go}
VERSION=$(sed -n 's/.*version  *= "\([0-9.]*\)".*/\1/p' engine.go)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
for s in 24 48 64 256; do sips -z $s $s ../assets/app-icon-512.png --out "$TMP/$s.png" >/dev/null; done
node resources.mjs "$VERSION" ../assets/favicon-16.png "$TMP/24.png" ../assets/favicon-32.png "$TMP/48.png" "$TMP/64.png" "$TMP/256.png"
"$GO" vet . && "$GO" test .
GOOS=windows GOARCH=amd64 "$GO" vet .
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 "$GO" build -trimpath -ldflags "-s -w -H windowsgui" -o dist/PrintCenter.exe .
ls -l dist/PrintCenter.exe; shasum -a 256 dist/PrintCenter.exe
