#!/usr/bin/env bash
# Build the matching native interpreter used for package bytecode and generators.
set -euo pipefail
work=$1
mkdir -p "$work"
work=$(cd "$work" && pwd)
host="$work/host/python"
if [[ $(uname -s) == Darwin ]]; then host="$host.exe"; fi
check_host() {
    "$host" -I -c 'import binascii, json, ssl, sys, sysconfig, zlib; assert sys.version_info[:3] == (3, 11, 14)'
}
if [[ -x "$host" ]] && check_host 2>/dev/null; then
    printf '%s\n' "$host"
    exit
fi
name=Python-3.11.14
archive="$work/$name.tar.xz"
if [[ ! -f "$archive" ]]; then
    curl -fsSL "https://www.python.org/ftp/python/3.11.14/$name.tar.xz" -o "$archive.part"
    mv "$archive.part" "$archive"
fi
printf '%s  %s\n' 8d3ed8ec5c88c1c95f5e558612a725450d2452813ddad5e58fdb1a53b1209b78 "$archive" | shasum -c - >&2
if [[ ! -x "$work/$name/configure" ]]; then tar -xf "$archive" -C "$work"; fi
mkdir -p "$work/host"
(cd "$work/host"
    if [[ ! -f Makefile ]]; then "$work/$name/configure" --without-ensurepip; fi
    # Conda's macOS libraries use @rpath. CPython checks its native extensions
    # during make and renames any that the loader cannot import to *_failed.so.
    if [[ $(uname -s) == Darwin && -n "${CONDA_PREFIX:-}" ]]; then
        export LDFLAGS_NODIST="${LDFLAGS_NODIST:+$LDFLAGS_NODIST }-Wl,-rpath,$CONDA_PREFIX/lib"
    fi
    make -j"${JOBS:-6}") >&2
check_host
printf '%s\n' "$host"
