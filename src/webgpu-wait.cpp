#include <cerrno>
#include <cmath>
#include <emscripten/emscripten.h>
#include <emscripten/proxying.h>
#include <emscripten/threading.h>

namespace {
thread_local pthread_t pending_gpu_worker{};

struct GPUWait {
    pthread_t previous = pending_gpu_worker;
    explicit GPUWait(pthread_t worker) { pending_gpu_worker = worker; }
    ~GPUWait() { pending_gpu_worker = previous; }
};
}

extern "C" bool wtr_gpu_proxy_sync(em_proxying_queue* queue, pthread_t worker,
                                   void (*call)(void*), void* arg) {
    GPUWait wait(worker);
    return emscripten_proxy_sync(queue, worker, call, arg);
}

extern "C" bool wtr_gpu_proxy_sync_with_ctx(em_proxying_queue* queue, pthread_t worker,
                                            void (*call)(em_proxying_ctx*, void*), void* arg) {
    GPUWait wait(worker);
    return emscripten_proxy_sync_with_ctx(queue, worker, call, arg);
}

extern "C" int __real_emscripten_futex_wait(volatile void*, uint32_t, double);

extern "C" int __wrap_emscripten_futex_wait(volatile void* addr, uint32_t expected, double timeout) {
    if (pending_gpu_worker && timeout == INFINITY) {
        const int result = __real_emscripten_futex_wait(addr, expected, 5.0);
        if (result != -ETIMEDOUT) return result;

        // Safari can leave the notified waitAsync callback pending until another
        // event arrives. Emscripten routes targetThread to the owning worker.
        // Send no mailbox command: the original callback still owns the work.
        EM_ASM({ postMessage({targetThread: $0}); }, pending_gpu_worker);
        pending_gpu_worker = {};
    }
    // The expected-value check covers a completion racing the wakeup.
    return __real_emscripten_futex_wait(addr, expected, timeout);
}
