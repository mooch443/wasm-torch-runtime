#include <Python.h>
#include <ATen/ThreadLocalState.h>
#include <c10/core/InferenceMode.h>
#include <emscripten/stack.h>
#include <emscripten/threading.h>
#include <climits>
#include <condition_variable>
#include <deque>
#include <exception>
#include <mutex>
#include <thread>

namespace {

struct ModuleCall {
    PyObject *callable;
    PyObject *const *args;
    Py_ssize_t nargs;
    PyObject *keywords;
    PyObject *context;
    at::ThreadLocalState state;
    PyObject *result = nullptr;
    PyObject *error_type = nullptr;
    PyObject *error = nullptr;
    PyObject *traceback = nullptr;
    bool complete = false;
};

thread_local bool on_handoff_worker = false;
unsigned long handoffs = 0;

class ModuleWorker {
public:
    ModuleWorker() : thread([this] { run(); }) {}

    ~ModuleWorker() {
        {
            std::lock_guard lock(mutex);
            stopping = true;
        }
        changed.notify_all();
        thread.join();
    }

    void submit(ModuleCall& call) {
        {
            std::lock_guard lock(mutex);
            pending.push_back(&call);
        }
        changed.notify_all();
    }

    void wait(ModuleCall& call) {
        std::unique_lock lock(mutex);
        changed.wait(lock, [&] { return call.complete; });
    }

private:
    void run() {
        on_handoff_worker = true;
        std::unique_lock lock(mutex);
        for (;;) {
            changed.wait(lock, [&] { return stopping || !pending.empty(); });
            if (pending.empty()) return;
            auto& call = *pending.front();
            pending.pop_front();
            lock.unlock();

            PyGILState_STATE gil = PyGILState_Ensure();
            {
                at::ThreadLocalStateGuard guard(call.state);
                if (PyContext_Enter(call.context) == 0) {
                    call.result = PyObject_Vectorcall(call.callable, call.args,
                                                      call.nargs, call.keywords);
                    if (!call.result)
                        PyErr_Fetch(&call.error_type, &call.error, &call.traceback);
                    if (PyContext_Exit(call.context) < 0) {
                        if (call.error_type) {
                            PyErr_Clear();
                        } else {
                            Py_CLEAR(call.result);
                            PyErr_Fetch(&call.error_type, &call.error, &call.traceback);
                        }
                    }
                } else {
                    PyErr_Fetch(&call.error_type, &call.error, &call.traceback);
                }
            }
            PyGILState_Release(gil);

            lock.lock();
            call.complete = true;
            changed.notify_all();
        }
    }

    std::mutex mutex;
    std::condition_variable changed;
    std::deque<ModuleCall*> pending;
    bool stopping = false;
    std::thread thread;
};

ModuleWorker& module_worker() {
    static ModuleWorker worker;
    return worker;
}

long evaluator_depth(long limit) {
    long depth = 0;
    for (auto *frame = PyThreadState_Get()->cframe; frame && depth < limit; frame = frame->previous)
        ++depth;
    return depth;
}

PyObject *module_call(PyObject *configuration, PyObject *const *args,
                      Py_ssize_t nargs, PyObject *keywords) {
    PyObject *original = PyTuple_GET_ITEM(configuration, 0);
    if (on_handoff_worker || emscripten_is_main_browser_thread()
        || !c10::InferenceMode::is_enabled())
        return PyObject_Vectorcall(original, args, nargs, keywords);

    const long limit = PyLong_AsLong(PyTuple_GET_ITEM(configuration, 1));
    if (evaluator_depth(limit) < limit)
        return PyObject_Vectorcall(original, args, nargs, keywords);

    PyObject *context = PyContext_CopyCurrent();
    if (!context) return nullptr;

    ModuleCall call{original, args, nargs, keywords, context, at::ThreadLocalState()};
    try {
        module_worker().submit(call);
    } catch (const std::exception& error) {
        Py_DECREF(context);
        PyErr_SetString(PyExc_RuntimeError, error.what());
        return nullptr;
    }
    ++handoffs;

    // The suspended vectorcall owns its arguments until the worker returns.
    Py_BEGIN_ALLOW_THREADS
    module_worker().wait(call);
    Py_END_ALLOW_THREADS

    Py_DECREF(context);
    if (!call.result)
        PyErr_Restore(call.error_type, call.error, call.traceback);
    return call.result;
}

PyMethodDef module_call_def = {
    "__call__", _PyCFunction_CAST(module_call), METH_FASTCALL | METH_KEYWORDS, nullptr
};

} // namespace

PyObject *install_module_handoff(PyObject *, PyObject *arg) {
    const long limit = PyLong_AsLong(arg);
    if (limit == -1 && PyErr_Occurred()) return nullptr;
    if (limit <= 0 || !PyLong_CheckExact(arg)
        || PyThreadState_Get()->interp != PyInterpreterState_Main()
        || emscripten_is_main_browser_thread()) {
        PyErr_SetString(PyExc_ValueError, "Module handoff requires a positive depth and the main interpreter on a pthread");
        return nullptr;
    }

    PyObject *torch_module = PyImport_ImportModule("torch.nn.modules.module");
    if (!torch_module) return nullptr;
    PyObject *type = PyObject_GetAttrString(torch_module, "Module");
    Py_DECREF(torch_module);
    if (!type) return nullptr;

    // Always wrap PyTorch's original call path, including when changing a probe's limit.
    PyObject *original = PyObject_GetAttrString(type, "_wrapped_call_impl");
    PyObject *configuration = original ? PyTuple_Pack(2, original, arg) : nullptr;
    Py_XDECREF(original);
    PyObject *call = configuration ? PyCFunction_New(&module_call_def, configuration) : nullptr;
    Py_XDECREF(configuration);
    PyObject *method = call ? PyInstanceMethod_New(call) : nullptr;
    Py_XDECREF(call);
    int status = -1;
    if (method) {
        try {
            (void)module_worker();
            status = PyObject_SetAttrString(type, "__call__", method);
        } catch (const std::exception& error) {
            PyErr_SetString(PyExc_RuntimeError, error.what());
        }
        Py_DECREF(method);
    }
    Py_DECREF(type);
    if (status < 0) return nullptr;
    Py_RETURN_NONE;
}

PyObject *module_handoff_stats(PyObject *, PyObject *) {
    return Py_BuildValue("(lkk)", evaluator_depth(LONG_MAX),
                         static_cast<unsigned long>(emscripten_stack_get_free()), handoffs);
}
