#include <Python.h>
#include <emscripten.h>
#include <emscripten/threading.h>
#include <condition_variable>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <wasm_torch_runtime/runtime.h>

static std::mutex mutex;
static std::condition_variable changed;
static std::optional<std::string> pending;

extern "C" EMSCRIPTEN_KEEPALIVE void run_python(const char *source) {
    std::lock_guard lock(mutex);
    pending = source;
    changed.notify_one();
}

static void python_thread() {
    puts("Initializing browser CPython");
    PyConfig config;
    PyConfig_InitPythonConfig(&config);
    config.buffered_stdio = 0;
    PyStatus status = PyConfig_SetString(&config, &config.home, L"/python");
    if (!PyStatus_Exception(status))
        status = Py_InitializeFromConfig(&config);
    if (PyStatus_Exception(status))
        Py_ExitStatusException(status);
    PyConfig_Clear(&config);
    puts("Importing browser Torch");
    if (wasm_torch_initialize_packages() < 0) {
        PyErr_Print();
        MAIN_THREAD_ASYNC_EM_ASM({ Module.result("failure"); });
        return;
    }
    MAIN_THREAD_ASYNC_EM_ASM({ Module.result("ready"); });
    for (;;) {
        std::unique_lock lock(mutex);
        changed.wait(lock, [] { return pending.has_value(); });
        auto source = std::move(*pending);
        pending.reset();
        lock.unlock();
        const int result = PyRun_SimpleString(source.c_str());
        MAIN_THREAD_ASYNC_EM_ASM({ Module.result($0 ? "failure" : "pass"); }, result);
    }
}
int main() {
    const int reject = EM_ASM_INT({ return new URLSearchParams(location.search).has("reject-adapter"); });
    if (wasm_torch_start_device(reject) || wasm_torch_register_builtins()) {
        EM_ASM({ Module.result("failure"); });
        return 1;
    }
    std::thread(python_thread).detach();
    return 0;
}
