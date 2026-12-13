find_program(trex_wasm_ld wasm-ld HINTS "${EMSCRIPTEN_ROOT_PATH}/../bin" NO_DEFAULT_PATH REQUIRED)
find_program(trex_package_python python3 REQUIRED)
set(static_helper "${CMAKE_CURRENT_SOURCE_DIR}/tools/static-site-packages.py")
set(static_output "${CMAKE_CURRENT_BINARY_DIR}/static-site-packages")
file(MAKE_DIRECTORY "${static_output}")
set(extension_suffix ".cpython-311-wasm32-emscripten.so")

set(numpy_build "${WTR_WORK}/numpy-build")
set(numpy_core "${numpy_build}/numpy/core")
set(numpy_math "${numpy_core}/libnpymath.a")
set(numpy_random "${numpy_build}/numpy/random/libnpyrandom.a")
file(GLOB_RECURSE numpy_extensions RELATIVE "${stdlib}/site-packages" CONFIGURE_DEPENDS
    "${stdlib}/site-packages/numpy/*${extension_suffix}")
if(NOT "numpy/core/_multiarray_umath${extension_suffix}" IN_LIST numpy_extensions)
    message(FATAL_ERROR "Build the wasm32 NumPy dependencies with tools/build-python.sh first")
endif()

set(static_declarations "#include <Python.h>\n\n")
set(static_registrations "")
macro(register_extension module init)
    string(APPEND static_declarations "extern \"C\" PyObject* ${init}();\n")
    string(APPEND static_registrations
        "    if (PyImport_AppendInittab(\"${module}\", ${init}) == -1) return -1;\n")
endmacro()

set(static_objects "")
foreach(extension IN LISTS numpy_extensions)
    string(REPLACE "${extension_suffix}" "" module "${extension}")
    get_filename_component(name "${module}" NAME)
    string(REPLACE "/" "." module "${module}")
    set(init "PyInit_${name}")
    file(GLOB objects CONFIGURE_DEPENDS "${numpy_build}/${extension}.p/*.o")
    if(NOT objects)
        message(FATAL_ERROR "Missing wasm32 object files for ${module} in ${numpy_build}")
    endif()
    set(archives "${numpy_math}")
    if(module MATCHES "^numpy\\.random\\.")
        list(APPEND archives "${numpy_random}")
    endif()
    if(name MATCHES "^(_multiarray_umath|_simd|_umath_tests)$")
        list(APPEND archives "${numpy_core}/lib${name}_mtargets.a")
    endif()
    set(output "${static_output}/${module}.o")
    add_custom_command(OUTPUT "${output}"
        COMMAND "${trex_wasm_ld}" --relocatable -o "${output}.reloc" ${objects} ${archives}
        COMMAND "${trex_package_python}" "${static_helper}" localize "${output}.reloc" "${output}.tmp" "${init}"
        COMMAND "${CMAKE_COMMAND}" -E rm -f "${output}.reloc"
        COMMAND "${CMAKE_COMMAND}" -E rename "${output}.tmp" "${output}"
        DEPENDS "${static_helper}" ${objects} ${archives} VERBATIM)
    list(APPEND static_objects "${output}")
    register_extension("${module}" "${init}")
endforeach()

if(WTR_VISION)
set(pillow_build "${WTR_WORK}/pillow-build/src")
file(GLOB pillow_objects CONFIGURE_DEPENDS "${pillow_build}/*.o"
    "${pillow_build}/libImaging/*.o" "${pillow_build}/Tk/*.o")
foreach(name _imaging _imagingmath _imagingmorph _imagingtk)
    if(NOT EXISTS "${pillow_build}/${name}.o")
        message(FATAL_ERROR "Missing wasm32 Pillow object ${pillow_build}/${name}.o")
    endif()
    register_extension("PIL.${name}" "PyInit_${name}")
endforeach()

endif()
set(torch_build "${WTR_WORK}/torch-build")
set(torch_lib "${torch_build}/lib")
set(torch_stub "${torch_build}/CMakeFiles/trex_torch_extension.dir/torch/csrc/stub.c.o")
file(GLOB_RECURSE vision_objects CONFIGURE_DEPENDS
    "${WTR_WORK}/torchvision-build/CMakeFiles/vision_cpu.dir/*.o")
if(NOT EXISTS "${torch_stub}" OR (WTR_VISION AND NOT vision_objects))
    message(FATAL_ERROR "Missing wasm32 Torch or torchvision objects under ${WTR_WORK}")
endif()
# torchvision's operator registrations are C++ constructors in these objects.
list(APPEND static_objects "${torch_stub}")
if(WTR_VISION)
    list(APPEND static_objects ${pillow_objects} ${vision_objects})
endif()
# Torch embeds copies of the CPython opcode tables. Keep those copies local
# while retaining the other definitions needed by libtorch_python.a.
set(torch_cpython_object "${torch_build}/caffe2/torch/CMakeFiles/torch_python.dir/csrc/dynamo/cpython_defs.c.o")
set(torch_cpython_local "${static_output}/torch-cpython-defs.o")
set(torch_python_archive "${static_output}/libtorch_python.a")
add_custom_command(OUTPUT "${torch_python_archive}"
    COMMAND "${trex_package_python}" "${static_helper}" localize-symbols
        "${torch_cpython_object}" "${torch_cpython_local}" _PyOpcode_Caches _PyOpcode_Deopt
    COMMAND "${CMAKE_COMMAND}" -E copy "${torch_lib}/libtorch_python.a" "${torch_python_archive}.tmp"
    COMMAND "${CMAKE_AR}" d "${torch_python_archive}.tmp" cpython_defs.c.o
    COMMAND "${CMAKE_AR}" rcs "${torch_python_archive}.tmp" "${torch_cpython_local}"
    COMMAND "${CMAKE_COMMAND}" -E rename "${torch_python_archive}.tmp" "${torch_python_archive}"
    DEPENDS "${static_helper}" "${torch_cpython_object}" "${torch_lib}/libtorch_python.a" VERBATIM)
register_extension("torch._C" "PyInit__C")
register_extension("_lzma" "PyInit__lzma")
file(CONFIGURE OUTPUT "${static_output}/register.cpp" CONTENT
    "${static_declarations}\nint register_runtime_extensions() {\n${static_registrations}    return 0;\n}\n" @ONLY)
add_custom_target(torch_python_archive DEPENDS "${torch_python_archive}")
add_dependencies(runtime torch_python_archive)
set_source_files_properties(${static_objects} PROPERTIES EXTERNAL_OBJECT TRUE)
add_library(extensions STATIC ${static_objects} "${static_output}/register.cpp"
    "${WTR_WORK}/Python-3.11.14/Modules/_lzmamodule.c" src/static-python-symbols.c)
target_compile_options(extensions PRIVATE -pthread -fexceptions -Werror=cast-function-type-mismatch)
target_include_directories(extensions PRIVATE "${prefix}/include/python3.11"
    "${WTR_WORK}/Python-3.11.14/Include/internal" "${WTR_WORK}/xz-5.8.1/src/liblzma/api")
install(TARGETS extensions ARCHIVE DESTINATION lib)
install(FILES "${torch_python_archive}" "${WTR_WORK}/xz-build/liblzma.a" DESTINATION lib)
foreach(name torch torch_cpu onnx shm c10 cpuinfo onnx_proto protobuf)
    install(FILES "${torch_lib}/lib${name}.a" DESTINATION lib)
endforeach()
if(WTR_WEBGPU)
    include(FetchContent)
    FetchContent_Declare(torch_webgpu
        URL "https://codeload.github.com/mooch443/torch-webgpu/tar.gz/663246e3fabd019766838a26da6af98ad6de88c1"
        URL_HASH "SHA256=4926b8c7aaa88218762cde81a0f374044c9e591b1e75db3410c2a97c353e3de5")
    add_library(runtime_torch_headers INTERFACE)
    target_include_directories(runtime_torch_headers INTERFACE "${WTR_WORK}/pytorch"
        "${WTR_WORK}/pytorch/aten/src" "${torch_build}" "${torch_build}/aten/src")
    add_library(runtime_python_headers INTERFACE)
    target_include_directories(runtime_python_headers INTERFACE "${prefix}/include/python3.11")
    set(TORCH_WEBGPU_TORCH_TARGET runtime_torch_headers CACHE STRING "" FORCE)
    set(TORCH_WEBGPU_PYTHON_TARGET runtime_python_headers CACHE STRING "" FORCE)
    FetchContent_MakeAvailable(torch_webgpu)
    if(NOT EXISTS "${torch_webgpu_SOURCE_DIR}/wasm/TorchWebGPUConfig.cmake")
        message(FATAL_ERROR "The installed SDK requires the fork's relocatable CMake package. Use FETCHCONTENT_SOURCE_DIR_TORCH_WEBGPU for development.")
    endif()
    # Only the WebGPU proxy marks waits for the worker wakeup fallback.
    set_property(SOURCE "${torch_webgpu_SOURCE_DIR}/wasm/webgpu-proxy.cpp"
        TARGET_DIRECTORY torch_webgpu_wasm_archive APPEND PROPERTY COMPILE_DEFINITIONS
        emscripten_proxy_sync=wtr_gpu_proxy_sync
        emscripten_proxy_sync_with_ctx=wtr_gpu_proxy_sync_with_ctx)
    target_sources(runtime PRIVATE src/webgpu-wait.cpp)
    target_link_libraries(runtime PRIVATE torch_webgpu::wasm)
    target_compile_definitions(runtime PRIVATE WTR_WEBGPU)
endif()
