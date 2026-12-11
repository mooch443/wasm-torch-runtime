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

Browser releases precompile checked-hash Python bytecode with optimization level zero and retain their source. Use `--no-bytecode` to disable precompilation or pass additional host Python resource directories through `-DWTR_PYTHON_RESOURCES`. Pass final executable options with e.g. `--em-flags '-sGROWABLE_ARRAYBUFFERS=2'`. The release manifest records dependency and ABI information.

Use `--external-opencv` for an existing OpenCV 4.14.0 build. Supply `WTR_OPENCV_SOURCE`, `WTR_OPENCV_GENERATED` and `WTR_OPENCV_PREFIX` for the matching generated binding sources and headers. The external SDK links the prebuilt binding adapter to the consuming application's OpenCV targets. The provider must match wasm32, pthreads, exception handling and the configured module surface. Rebuild the `cv2_adapter` target against the provider's generated binding inputs if that surface changes.
