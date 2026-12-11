cmake_minimum_required(VERSION 3.25)
project(BrowserPython LANGUAGES CXX)
find_package(WasmTorchRuntime CONFIG REQUIRED)
add_executable(python_runner main.cpp)
target_link_libraries(python_runner PRIVATE WasmTorchRuntime::Runtime)
target_link_options(python_runner PRIVATE -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=1000MB
    -sPTHREAD_POOL_SIZE=8 -sSTACK_SIZE=2097152 -sEXIT_RUNTIME=0 -sEXPORTED_RUNTIME_METHODS=ccall)
set(WTR_EM_FLAGS "" CACHE STRING "Final Emscripten link flags")
separate_arguments(overrides NATIVE_COMMAND "${WTR_EM_FLAGS}")
target_link_options(python_runner PRIVATE ${overrides})
configure_file(index.html index.html COPYONLY)
target_compile_features(python_runner PRIVATE cxx_std_17)
option(WTR_DIAGNOSTICS "Install the standalone regression scripts" OFF)
if(WTR_DIAGNOSTICS)
    get_filename_component(sdk "${WasmTorchRuntime_DIR}/../../.." ABSOLUTE)
    install(DIRECTORY "${CMAKE_CURRENT_LIST_DIR}/../tests/" DESTINATION tests
        PATTERN "fixtures" EXCLUDE)
    if(EXISTS "${sdk}/share/torch-webgpu/tests")
        install(DIRECTORY "${sdk}/share/torch-webgpu/tests/" DESTINATION tests)
    endif()
endif()
install(FILES "${CMAKE_CURRENT_BINARY_DIR}/index.html" "${CMAKE_CURRENT_BINARY_DIR}/python_runner.js"
    "${CMAKE_CURRENT_BINARY_DIR}/python_runner.wasm" "${CMAKE_CURRENT_BINARY_DIR}/python_runner.data"
    DESTINATION .)
