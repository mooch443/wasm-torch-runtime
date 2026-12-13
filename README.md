# WasmTorchRuntime

Embed CPython 3.11.14, NumPy 1.26.4 and PyTorch 2.7.1 in a wasm32 browser executable built with Emscripten 7.0.4.

```cmake
if(EMSCRIPTEN)
    find_package(WasmTorchRuntime CONFIG REQUIRED)
    target_link_libraries(my_browser_app PRIVATE WasmTorchRuntime::Runtime)
endif()
```

With the Emscripten toolchain, pass `-DWasmTorchRuntime_DIR=/path/to/sdk/lib/cmake/WasmTorchRuntime`. The target supplies the native libraries, extension registration, Python resources and final-link requirements. Deploy the application's generated JavaScript, Wasm and data files together under cross-origin isolation.

Call `wasm_torch_start_device(0)` from the main browser thread. Call `wasm_torch_register_builtins()` before initializing CPython. On the host's Python pthread initialize CPython with `PyConfig.home` set to `/python`, then call `wasm_torch_initialize_packages()` with the GIL. The latter imports Torch and registers the optional WebGPU module. The embedding application selects its device. Check return values and print the pending Python exception on initialization failure. See the [standalone host](runner/main.cpp).

## Build and run

```sh
./build.sh --runner
python3 runner/serve.py work/build/runner
```

Open `http://127.0.0.1:8770/` for an interactive interpreter. Append `?test=checkpoint` to execute the NumPy and Torch regression. Scripts under `tests/` are served independently from the executable. Restart creates a new interpreter.

Use `--dynamic` for loadable CPU extensions, `--webgpu` for the static device build, `--vision` for Pillow, torchvision and OpenCV, and `--yolo` to include Ultralytics. Prepare the optional local model fixtures with `python3 tools/fetch-models.py`. The `yolo` script checks an astronaut detection on CPU and repeats detection and segmentation on the GPU when the device module is linked.

The WebGPU profile includes an experimental module-call handoff for inference. Set `WTR_MODULE_HANDOFF_DEPTH` to a positive CPython evaluator depth before runtime initialization, or call `_wasm_torch_runtime.install_module_handoff(depth)` from the Python pthread. The gate is opt-in because evaluator depth does not directly measure the browser's Wasm call stack. `module_handoff_stats()` reports evaluator depth, free bytes on the calling pthread's linear-memory stack, and the number of handoffs.

Browser releases precompile checked-hash Python bytecode with optimization level zero and retain their source. Use `--no-bytecode` to disable precompilation or pass additional host Python resource directories through `-DWTR_PYTHON_RESOURCES`. Pass final executable options with e.g. `--em-flags '-sGROWABLE_ARRAYBUFFERS=2'`. The release manifest records dependency and ABI information.

Use `--external-opencv` for an existing OpenCV 4.14.0 build. Supply `WTR_OPENCV_SOURCE`, `WTR_OPENCV_GENERATED` and `WTR_OPENCV_PREFIX` for the matching generated binding sources and headers. The external SDK links the prebuilt binding adapter to the consuming application's OpenCV targets. The provider must match wasm32, pthreads, exception handling and the configured module surface. Rebuild the `cv2_adapter` target against the provider's generated binding inputs if that surface changes.

For a consumer's Python files, call the package helper with the pinned native interpreter. This attaches the staged files to the application's final link and recompiles checked-hash caches when the inputs change.

```cmake
wasm_torch_preload_python(my_browser_app
    PYTHON "${Python_EXECUTABLE}"
    MOUNT /assets
    FILES "${CMAKE_CURRENT_SOURCE_DIR}/scripts/my_app.py")
```

If the browser runs the scripts through a filesystem alias, pass the import path as `IMPORT_ROOT` to keep traceback paths stable. The SDK includes `share/wasm-torch-runtime/prepare-host-python.sh` to prepare a matching interpreter in a build directory.

Applications with their own OpenCV CMake integration can set `WasmTorchRuntime_OPENCV_TARGET` before `find_package`. The named target must provide the selected OpenCV modules and their codec dependencies.

## Browser filesystem without Python

The standalone browser-content package lets Emscripten applications read hosted files through ordinary filesystem paths and keep local edits in a writable workspace. It works independently of CPython, NumPy, and Torch. Download `wasm-browser-content.tar.gz` and `SHA256SUMS` from the [browser-content release](https://github.com/mooch443/wasm-torch-runtime/releases/tag/browser-content-v0.1.1), verify the checksum, and extract the source archive.

For a threaded Emscripten executable, compile `src/WebContent.cpp` into your target, include `BrowserContent.cmake`, and call `wasm_browser_content_enable(target)` to link the filesystem hooks. After restoring your workspace, call `Module['mountWebContent']({mountpoint, workspace, cache, url})` from JavaScript. Put the workspace on an IDBFS mount to keep edits across reloads. See the [standalone CMake fixture](browser-content/tests/CMakeLists.txt) for the build wiring.

Starting with `browser-content-v0.1.1`, call `wasm_browser_content_enable_webgl_memory(target)` to support WebGL uploads and readbacks with growable shared Wasm memory. For local development, run `python3 serve.py /path/to/emscripten --no-browser /path/to/web/index.html` from the extracted archive. This uses host Python to run `emrun` with uncached responses and live asset listings. It adds no Python dependency to the browser application.

Push a `browser-content-v*` tag to run the standalone regression suite and publish the archive and checksum. These releases are separate from the Python SDK releases.
