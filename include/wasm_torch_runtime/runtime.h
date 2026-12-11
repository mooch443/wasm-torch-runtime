#pragma once

#ifdef __cplusplus
extern "C" {
#endif
/* Call on the main browser thread before starting Python. */
int wasm_torch_start_device(int reject_adapter);
/* Run before Py_Initialize. The host may also register its own extensions. */
int wasm_torch_register_builtins(void);
/* Run with the GIL after Py_Initialize. Returns -1 with a Python exception on failure. */
int wasm_torch_initialize_packages(void);
#ifdef __cplusplus
}
#endif
