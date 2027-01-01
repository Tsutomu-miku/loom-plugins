#!/bin/sh
# Build only. Do not modify a caller's existing source tree.
set -eu
base=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
sha=527dc527279ecb1d93ff02f232a592fabbea4cf9
: "${HV_SOURCE:?set HV_SOURCE to a new directory outside the data directories}"
if [ -e "$HV_SOURCE" ]; then echo "Source directory already exists" >&2; exit 1; fi
git clone --no-checkout https://github.com/tetagoddy/hypervault.git "$HV_SOURCE"
cd "$HV_SOURCE"
git checkout --detach "$sha"
test "$(git rev-parse HEAD)" = "$sha"
git apply --check "$base/integrity.patch"
git apply "$base/integrity.patch"
docker build -t loom-hypervault:527dc52-loom1 .
