#include <wasm-browser-content/WebContent.h>
#include <cstdarg>
#include <sys/stat.h>

// Prepare a cold host entry on the calling loader before musl enters the
// synchronous JS filesystem. The real syscall retains ownership of fd semantics.
using WebContent::Access;
using WebContent::prepare;

extern "C" {
int __real___syscall_openat(int, const char*, int, ...);
int __real___syscall_stat64(const char*, struct stat*);
int __real___syscall_lstat64(const char*, struct stat*);
int __real___syscall_newfstatat(int, const char*, struct stat*, int);
int __real___syscall_faccessat(int, const char*, int, int);
int __real___syscall_chdir(const char*);
int __real___syscall_rmdir(const char*);
int __real___syscall_unlinkat(int, const char*, int);
int __real___syscall_renameat(int, const char*, int, const char*);
int __real___syscall_mkdirat(int, const char*, mode_t);
int __real___syscall_truncate64(const char*, off_t);

int __wrap___syscall_openat(int dirfd, const char* path, int flags, ...) {
    mode_t mode = 0;
    if(flags & O_CREAT) {
        va_list args;
        va_start(args, flags);
        mode = va_arg(args, mode_t);
        va_end(args);
    }

    auto access = Access::read;
    if(flags & O_DIRECTORY)
        access = Access::list;
    else if((flags & O_CREAT) && (flags & O_EXCL))
        access = Access::stat;
    else if(flags & O_TRUNC)
        access = (flags & O_CREAT) ? Access::create : Access::stat;

    int status = prepare(path, access, dirfd);
    if(status == -ENOENT && (flags & O_CREAT) && access != Access::create)
        status = prepare(path, Access::create, dirfd);
    if(status < 0)
        return status;
    return __real___syscall_openat(dirfd, path, flags, mode);
}

int __wrap___syscall_stat64(const char* path, struct stat* info) {
    const int status = prepare(path, Access::stat);
    return status < 0 ? status : __real___syscall_stat64(path, info);
}

int __wrap___syscall_lstat64(const char* path, struct stat* info) {
    const int status = prepare(path, Access::link_stat);
    return status < 0 ? status : __real___syscall_lstat64(path, info);
}

int __wrap___syscall_newfstatat(int fd, const char* path, struct stat* info, int flags) {
    const int status = prepare(path, flags & AT_SYMLINK_NOFOLLOW ? Access::link_stat : Access::stat, fd);
    return status < 0 ? status : __real___syscall_newfstatat(fd, path, info, flags);
}

int __wrap___syscall_faccessat(int fd, const char* path, int mode, int flags) {
    const int status = prepare(path, Access::stat, fd);
    return status < 0 ? status : __real___syscall_faccessat(fd, path, mode, flags);
}

int __wrap___syscall_chdir(const char* path) {
    const int status = prepare(path, Access::stat);
    return status < 0 ? status : __real___syscall_chdir(path);
}

int __wrap___syscall_rmdir(const char* path) {
    const int status = prepare(path, Access::local_source);
    return status < 0 ? status : __real___syscall_rmdir(path);
}

int __wrap___syscall_unlinkat(int fd, const char* path, int flags) {
    const int status = prepare(path, Access::local_source, fd);
    return status < 0 ? status : __real___syscall_unlinkat(fd, path, flags);
}

int __wrap___syscall_renameat(int oldfd, const char* from, int newfd, const char* to) {
    int status = prepare(from, Access::local_source, oldfd);
    if(status == 0)
        status = prepare(to, Access::rename_target, newfd);
    return status < 0 ? status : __real___syscall_renameat(oldfd, from, newfd, to);
}

int __wrap___syscall_mkdirat(int fd, const char* path, mode_t mode) {
    const int status = prepare(path, Access::mkdir, fd);
    return status < 0 ? status : __real___syscall_mkdirat(fd, path, mode);
}

int __wrap___syscall_truncate64(const char* path, off_t size) {
    const int status = prepare(path, size == 0 ? Access::stat : Access::read);
    return status < 0 ? status : __real___syscall_truncate64(path, size);
}
}
