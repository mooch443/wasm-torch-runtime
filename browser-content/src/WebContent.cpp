#include <wasm-browser-content/WebContent.h>
#include <cerrno>
#include <chrono>
#include <cstdlib>
#include <future>
#include <memory>
#include <emscripten.h>
#include <emscripten/threading.h>

namespace WebContent {
EM_JS_DEPS(commons_web_content, "$stringToNewUTF8");
namespace {
struct Request {
    std::promise<int> result;
    std::atomic<bool> cancelled{false};
};

// Called only when the synchronous local lookup requires host I/O.
EM_ASYNC_JS(int, prepare_main, (const char* key, int access), {
    try { return await Module['commonsWebContent'].prepare(UTF8ToString(key), access); }
    catch (e) { console.warn(e); return -(e.errno || 29); }
});
}

thread_local const std::atomic<bool>* cancel_wait = nullptr;

extern "C" EMSCRIPTEN_KEEPALIVE int commons_content_cancelled(std::shared_ptr<Request>* request) {
    return (*request)->cancelled.load();
}

extern "C" EMSCRIPTEN_KEEPALIVE void commons_content_complete(std::shared_ptr<Request>* request, int status) {
    (*request)->result.set_value(status);
    delete request;
}

bool is_content_path(const char* path) {
    return MAIN_THREAD_EM_ASM_INT({
        try { return !!Module['commonsWebContent']?.resolve(UTF8ToString($0), -100); }
        catch { return 1; }
    }, path);
}

int prepare(const char* path, Access access, int dirfd) {
    // A returned pointer owns the UTF-8 path. Zero and negative errno values
    // are immediate results and never suspend the browser.
    auto location = MAIN_THREAD_EM_ASM_INT({
        try {
            const fs = Module['commonsWebContent'];
            const key = fs?.resolve(UTF8ToString($0), $2, $1);
            if (!key) return 0;
            const status = fs.immediate(key, $1);
            return status === undefined ? stringToNewUTF8(key) : status;
        } catch (e) { return -(e.errno || 29); }
    }, path, static_cast<int>(access), dirfd);
    if(location == 0 || (location < 0 && location >= -4095))
        return location;
    std::unique_ptr<char, decltype(&std::free)> key(reinterpret_cast<char*>(location), &std::free);
    if(cancel_wait && cancel_wait->load())
        return -ECANCELED;
    if(emscripten_is_main_runtime_thread())
        return prepare_main(key.get(), static_cast<int>(access));

    auto request = std::make_shared<Request>();
    auto future = request->result.get_future();
    auto owner = new std::shared_ptr<Request>(request);
    MAIN_THREAD_ASYNC_EM_ASM({
        const owner = $0; const path = UTF8ToString($1); const access = $2; const cancellable = $3;
        _free($1);
        Promise.resolve().then(() => Module['commonsWebContent'].prepare(path, access, cancellable ? owner : 0))
            .catch(e => { console.warn(e); return -(e.errno || 29); })
            .then(status => Module['_commons_content_complete'](owner, status));
    }, owner, key.release(), static_cast<int>(access), cancel_wait != nullptr);
    if(cancel_wait) {
        while(future.wait_for(std::chrono::milliseconds(20)) != std::future_status::ready) {
            if(cancel_wait->load()) {
                request->cancelled = true;
                return -ECANCELED;
            }
        }
    }
    return future.get();
}

}
