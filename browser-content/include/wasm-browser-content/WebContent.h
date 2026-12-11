#pragma once
#include <atomic>
#include <fcntl.h>

namespace WebContent {

enum class Access { stat, read, list, create, local_source, link_stat, rename_target, mkdir };
// Returns zero on success or a negative filesystem errno.
int prepare(const char* path, Access access, int dirfd = AT_FDCWD);
bool is_content_path(const char* path);
extern thread_local const std::atomic<bool>* cancel_wait;

}
