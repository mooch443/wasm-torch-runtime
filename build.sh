#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
export WASM_TORCH_WORK=${WASM_TORCH_WORK:-"$root/work/dependencies"}
build=${WTR_BUILD_DIR:-"$root/work/build"}
sdk=${WTR_INSTALL_DIR:-"$root/sdk"}
linkage=static
webgpu=OFF
vision=OFF
detector=OFF
provider=bundled
generate_bindings=false
bytecode=ON
runner=OFF
source_build=true
flags=''
options=()
while (($#)); do
    case "$1" in
        --dynamic) linkage=dynamic ;;
        --static-site-packages) linkage=static ;;
        --webgpu) webgpu=ON ;;
        --external-opencv) provider=external ;;
        --opencv-bindings-only) provider=external; generate_bindings=true ;;
        --vision) vision=ON ;;
        --yolo) vision=ON; detector=ON ;;
        --runner) runner=ON ;;
        --no-bytecode) bytecode=OFF ;;
        --use-built-dependencies) source_build=false ;;
        --em-flags) flags=$2; shift ;;
        -D*) options+=("$1") ;;
        *) echo "Unknown argument: $1" >&2; exit 2 ;;
    esac
    shift
done
if [[ -z "${EMSDK:-}" ]]; then
    toolchain=${WTR_EMSDK_DIR:-"$root/work/emsdk"}
    if [[ ! -x "$toolchain/emsdk" ]]; then
        git clone https://github.com/emscripten-core/emsdk.git "$toolchain"
    fi
    "$toolchain/emsdk" install 7.0.4
    "$toolchain/emsdk" activate 7.0.4
    source "$toolchain/emsdk_env.sh"
fi
emcc --version | head -1 | grep -Eq ' 7\.0\.4( |$)' || { echo "Emscripten 7.0.4 required" >&2; exit 1; }
export EMCC_CFLAGS="${EMCC_CFLAGS:+$EMCC_CFLAGS }-Werror=cast-function-type-mismatch"
if "$source_build"; then
    for stage in host cpython numpy torch lzma; do bash "$root/tools/build-python.sh" "$stage"; done
    dist_options=()
    if [[ "$vision" == ON ]]; then
        bash "$root/tools/build-python.sh" pillow
        bash "$root/tools/build-python.sh" vision
        if "$generate_bindings"; then
            bash "$root/tools/build-opencv.sh" --bindings-only
        elif [[ "$provider" == bundled ]]; then
            bash "$root/tools/build-opencv.sh"
            prefix="$WASM_TORCH_WORK/install/vision"
            options+=("-DWTR_OPENCV_PREFIX=$prefix" "-DWTR_ZLIB_PREFIX=$prefix" "-DWTR_PNG_PREFIX=$prefix"
                "-DWTR_OPENCV_SOURCE=$WASM_TORCH_WORK/opencv" "-DWTR_CODEC_PREFIX=$WASM_TORCH_WORK/codecs/install"
                "-DWTR_OPENCV_GENERATED=$WASM_TORCH_WORK/opencv-build/modules/python_bindings_generator")
        fi
    fi
    if [[ "$detector" == ON ]]; then dist_options+=(--detector); fi
    host="$WASM_TORCH_WORK/host/python"
    if [[ -x "$host.exe" ]]; then host="$host.exe"; fi
    "$host" "$root/tools/python-distributions.py" "$WASM_TORCH_WORK" ${dist_options[@]+"${dist_options[@]}"}
    if [[ "$detector" == ON ]]; then
        packages="$WASM_TORCH_WORK/install/python/lib/python3.11/site-packages"
        for name in urllib3-wasm model-download ultralytics-task-lookup ultralytics-wasm; do
            patchfile="$root/tools/patches/$name.patch"
            if ! patch -sfR --dry-run -d "$packages" -p1 < "$patchfile"; then
                patch -sf -d "$packages" -p1 < "$patchfile"
            fi
        done
    fi
fi
if "$generate_bindings"; then
    options+=("-DWTR_OPENCV_SOURCE=$WASM_TORCH_WORK/opencv"
        "-DWTR_OPENCV_GENERATED=$WASM_TORCH_WORK/opencv-bindings/modules/python_bindings_generator"
        "-DWTR_OPENCV_PREFIX=")
fi
emcmake cmake -S "$root" -B "$build" -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_INSTALL_PREFIX="$sdk" -DWTR_WORK="$WASM_TORCH_WORK" -DWTR_LINKAGE="$linkage" \
    -DWTR_OPENCV_PROVIDER="$provider" -DWTR_WEBGPU="$webgpu" -DWTR_VISION="$vision" -DWTR_YOLO="$detector" -DPRECOMPILE_PYTHON="$bytecode" ${options[@]+"${options[@]}"}
cmake --build "$build" -j"${JOBS:-6}"
mkdir -p "$(dirname "$sdk")"
install_stage=$(mktemp -d "$(dirname "$sdk")/.wasm-torch-sdk.XXXXXX")
trap 'rm -rf "$install_stage"' EXIT
cmake --install "$build" --prefix "$install_stage/package"
if [[ -e "$sdk" ]]; then
    [[ -f "$sdk/manifest.json" ]] || { echo "Existing SDK directory has no runtime manifest: $sdk" >&2; exit 1; }
    mv "$sdk" "$install_stage/previous"
fi
if ! mv "$install_stage/package" "$sdk"; then
    if [[ -d "$install_stage/previous" ]]; then mv "$install_stage/previous" "$sdk"; fi
    exit 1
fi
if [[ "$runner" == ON ]]; then
    emcmake cmake -S "$root/runner" -B "$build/runner" -G Ninja -DCMAKE_BUILD_TYPE=Release \
        -DWasmTorchRuntime_DIR="$sdk/lib/cmake/WasmTorchRuntime" -DWTR_EM_FLAGS="$flags"
    cmake --build "$build/runner" -j"${JOBS:-6}"
fi
