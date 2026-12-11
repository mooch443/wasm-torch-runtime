cmake_minimum_required(VERSION 3.24)
project(WasmBrowserContentFixture LANGUAGES CXX)

include(../BrowserContent.cmake)
add_executable(browser-content-fixture fixture.cpp ../src/WebContent.cpp)
target_compile_features(browser-content-fixture PRIVATE cxx_std_17)
target_compile_options(browser-content-fixture PRIVATE -pthread)
target_link_options(browser-content-fixture PRIVATE -pthread -sFORCE_FILESYSTEM=1 -sENVIRONMENT=web,worker
    -sALLOW_MEMORY_GROWTH=1 -sGROWABLE_ARRAYBUFFERS=2)
wasm_browser_content_enable(browser-content-fixture)

enable_testing()
find_program(NODE_EXECUTABLE node REQUIRED)
add_test(NAME browser-content COMMAND "${CMAKE_COMMAND}" -E env
    "WASM_BROWSER_CONTENT_GLUE=$<TARGET_FILE:browser-content-fixture>"
    "${NODE_EXECUTABLE}" --test "${CMAKE_CURRENT_SOURCE_DIR}/test_content.cjs")
