#!/bin/sh
set -eu

project=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project"

if [ -z "${POCKETBOOK_SDK:-}" ]; then
    revision=64e9fa210dd90569f8eabea92da4d40f3d072fc1
    checkout="$project/.deps/pocketbook-sdk"
    if [ ! -x "$checkout/FRSCSDK/bin/arm-none-linux-gnueabi-gcc" ]; then
        mkdir -p "$checkout"
        git -C "$checkout" init -q
        git -C "$checkout" sparse-checkout set FRSCSDK
        if ! git -C "$checkout" remote get-url origin >/dev/null 2>&1; then
            git -C "$checkout" remote add origin https://github.com/blchinezu/pocketbook-sdk.git
        fi
        git -C "$checkout" fetch --depth 1 --filter=blob:none origin "$revision"
        git -C "$checkout" checkout --detach "$revision"
    fi
    POCKETBOOK_SDK="$checkout/FRSCSDK"
fi

mkdir -p dist/applications
docker run --rm --platform linux/386 \
    -v "$project:/work" -v "$POCKETBOOK_SDK:/opt/pocketbook-sdk:ro" -w /work \
    i386/debian:bullseye-slim sh -ec '
    sdk=/opt/pocketbook-sdk
    arm="$sdk/bin/arm-none-linux-gnueabi"
    civetweb=.deps/civetweb-1.16
    "$arm-gcc" -std=gnu99 -Os -Wall -march=armv5te -mfloat-abi=soft \
        -Ibuild -I"$civetweb/include" -I"$civetweb/src" -I"$sdk/include" \
        -DNO_SSL -DNO_CGI -DNO_CACHING -DNO_ATOMICS \
        src/server.c "$civetweb/src/civetweb.c" src/pocketbook.c \
        -linkview -pthread -lrt -Wl,--allow-shlib-undefined \
        -o dist/applications/PocketBook-WiFi.app
    "$arm-strip" dist/applications/PocketBook-WiFi.app
    "$arm-readelf" -l -d -V dist/applications/PocketBook-WiFi.app
'
cp .deps/civetweb-1.16/LICENSE.md dist/CivetWeb-LICENSE.txt
archive_stage=$(mktemp -d "$project/dist/.package.XXXXXX")
trap 'rmdir "$archive_stage"' EXIT
(cd dist && zip -q "$archive_stage/PocketBook-622-WiFi.zip" applications/PocketBook-WiFi.app CivetWeb-LICENSE.txt)
mv -f "$archive_stage/PocketBook-622-WiFi.zip" dist/PocketBook-622-WiFi.zip
