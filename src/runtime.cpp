#define PY_SSIZE_T_CLEAN
#include <Python.h>
#include <emscripten/emscripten.h>
#include <cstdlib>
#include <wasm_torch_runtime/runtime.h>
#ifdef WTR_WEBGPU
#include <torch_webgpu/wasm.h>
extern PyObject *install_module_handoff(PyObject *, PyObject *);
extern PyObject *module_handoff_stats(PyObject *, PyObject *);
#endif

#ifdef WTR_VISION
extern "C" PyObject *PyInit_cv2();
#endif
extern int register_runtime_extensions();

EM_JS(int, fetch_on_python_worker, (const char *name, void **data, unsigned *length), {
    const url = UTF8ToString(name);
    if (!ENVIRONMENT_IS_PTHREAD) return 0;
    try {
        const request = new XMLHttpRequest();
        request.open("GET", url, false);
        request.responseType = "arraybuffer";
        request.send();
        const bytes = new Uint8Array(request.response || new ArrayBuffer(0));
        if (bytes.length) {
            const buffer = _malloc(bytes.length);
            if (!buffer) return 0;
            HEAPU8.set(bytes, buffer);
            HEAPU32[data >> 2] = buffer;
            HEAPU32[length >> 2] = bytes.length;
        }
        return request.status;
    } catch (error) { return 0; }
});

static PyObject *http_get(PyObject *, PyObject *arg) {
    const char *url = PyUnicode_AsUTF8(arg);
    if (!url) return nullptr;
    void *data = nullptr;
    unsigned length = 0;
    int status;
    Py_BEGIN_ALLOW_THREADS
    status = fetch_on_python_worker(url, &data, &length);
    Py_END_ALLOW_THREADS
    PyObject *result = Py_BuildValue("(iy#)", status, data ? static_cast<char *>(data) : "",
                                     static_cast<Py_ssize_t>(length));
    std::free(data);
    return result;
}
static PyMethodDef methods[] = {
    {"http_get", http_get, METH_O, nullptr},
#ifdef WTR_WEBGPU
    {"install_module_handoff", install_module_handoff, METH_O, nullptr},
    {"module_handoff_stats", module_handoff_stats, METH_NOARGS, nullptr},
#endif
    {}
};
static PyModuleDef module = {PyModuleDef_HEAD_INIT, "_wasm_torch_runtime", nullptr, -1, methods};
static PyObject *init_runtime() { return PyModule_Create(&module); }

int wasm_torch_start_device(int reject_adapter) {
#ifdef WTR_WEBGPU
    return torch_webgpu::wasm::start_worker(reject_adapter != 0) ? 0 : -1;
#else
    return reject_adapter ? -1 : 0;
#endif
}
int wasm_torch_register_builtins() {
    if (Py_IsInitialized()) return -1;
#ifdef WTR_DYNAMIC
    // Dynamic torchvision operators resolve symbols exported by torch._C.
    if (setenv("TORCH_USE_RTLD_GLOBAL", "1", 0) < 0) return -1;
#endif
#ifdef WTR_YOLO
    if (setenv("YOLO_CONFIG_DIR", "/tmp", 0) < 0) return -1;
#endif
    if (PyImport_AppendInittab("_wasm_torch_runtime", init_runtime) < 0)
        return -1;
#ifdef WTR_WEBGPU
    if (!torch_webgpu::wasm::register_python_module()) return -1;
#endif
#ifdef WTR_VISION
    if (PyImport_AppendInittab("cv2", PyInit_cv2) < 0) return -1;
#endif
    return register_runtime_extensions();
}
int wasm_torch_initialize_packages() {
    PyObject *torch = PyImport_ImportModule("torch");
    if (!torch) return -1;
    Py_DECREF(torch);
#ifdef WTR_WEBGPU
    PyObject *device = PyImport_ImportModule("_torch_webgpu_wasm");
    if (!device) return -1;
    Py_DECREF(device);
    if (const char *depth = std::getenv("WTR_MODULE_HANDOFF_DEPTH")) {
        PyObject *limit = PyLong_FromString(depth, nullptr, 10);
        if (!limit) return -1;
        PyObject *installed = install_module_handoff(nullptr, limit);
        Py_DECREF(limit);
        if (!installed) return -1;
        Py_DECREF(installed);
    }
#endif
    return 0;
}
