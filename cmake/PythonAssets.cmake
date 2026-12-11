function(wasm_torch_preload_python target)
    cmake_parse_arguments(PARSE_ARGV 1 assets "" "PYTHON;MOUNT;IMPORT_ROOT" "FILES")
    if(NOT assets_PYTHON OR NOT assets_FILES OR NOT assets_MOUNT)
        message(FATAL_ERROR "wasm_torch_preload_python requires PYTHON, FILES and MOUNT")
    endif()
    if(NOT assets_IMPORT_ROOT)
        set(assets_IMPORT_ROOT "${assets_MOUNT}")
    endif()
    set(helper "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../../../share/wasm-torch-runtime/package-python.py")
    set(stage "${CMAKE_CURRENT_BINARY_DIR}/${target}-python-assets")
    set(stamp "${stage}.stamp")
    list(JOIN assets_FILES "\n" inputs)
    file(CONFIGURE OUTPUT "${stage}.txt" CONTENT "${inputs}" @ONLY)
    add_custom_command(OUTPUT "${stamp}"
        COMMAND "${assets_PYTHON}" -I "${helper}"
            "${CMAKE_CURRENT_SOURCE_DIR}" "${stage}" --bytecode --mount "${assets_IMPORT_ROOT}" --files ${assets_FILES}
        COMMAND "${CMAKE_COMMAND}" -E touch "${stamp}"
        DEPENDS "${assets_PYTHON}" "${helper}" "${stage}.txt" ${assets_FILES} VERBATIM)
    add_custom_target(${target}_python_assets DEPENDS "${stamp}")
    add_dependencies(${target} ${target}_python_assets)
    target_link_options(${target} PRIVATE "SHELL:--preload-file \"${stage}@${assets_MOUNT}\"")
    set_property(TARGET ${target} APPEND PROPERTY LINK_DEPENDS "${stamp}")
endfunction()
