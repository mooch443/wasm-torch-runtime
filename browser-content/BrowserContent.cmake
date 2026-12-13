include_guard(GLOBAL)

function(wasm_browser_content_enable target)
    set(content "${CMAKE_CURRENT_FUNCTION_LIST_DIR}")
    target_sources(${target} PRIVATE "${content}/src/content-syscalls.cpp")
    target_include_directories(${target} PRIVATE "${content}/include")
    target_link_options(${target} PRIVATE -sASYNCIFY -lidbfs.js -lproxyfs.js
        "SHELL:--pre-js \"${content}/web-content.js\"")
    foreach(syscall openat stat64 lstat64 newfstatat faccessat rmdir unlinkat renameat mkdirat truncate64 chdir)
        target_link_options(${target} PRIVATE "-Wl,--wrap=__syscall_${syscall}")
    endforeach()
    set_property(TARGET ${target} APPEND PROPERTY LINK_DEPENDS "${content}/web-content.js")
endfunction()

function(wasm_browser_content_enable_webgl_memory target)
    set(shim "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/webgl-memory.js")
    target_link_options(${target} PRIVATE "SHELL:--pre-js \"${shim}\"")
    set_property(TARGET ${target} APPEND PROPERTY LINK_DEPENDS "${shim}")
endfunction()
