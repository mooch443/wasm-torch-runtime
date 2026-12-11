// The mounted nodes delegate open streams to IDBFS (workspace) or MEMFS (host cache).
Module['mountWebContent'] = function({mountpoint, workspace: upper, cache, url, alias}) {
    // Validate each parent before creating a directory in a restored workspace.
    function ensureDirectory(path) {
        let current = '';
        for (const component of path.split('/').filter(Boolean)) {
            current += '/' + component;
            try { FS.mkdir(current); }
            catch (e) { if (e.errno !== 20) throw e; } // EEXIST
            const mode = FS.lstat(current).mode;
            if (FS.isLink(mode)) throw error(2);
            if (!FS.isDir(mode)) throw error(54); // ENOTDIR
        }
    }
    ensureDirectory(upper);
    ensureDirectory(cache);
    const host = new URL(url, document.baseURI);
    if (!host.pathname.endsWith('/')) host.pathname += '/';
    const entries = new Map([['/', {dir: true}]]);
    const pending = new Map();
    const seeds = new Map();

    function error(code) { return new FS.ErrnoError(code); }
    function visible(name) {
        return name.length > 0 && !name.startsWith('.') && !/[\\/\0]/.test(name)
            && !/%(?:2e|2f|5c|25|00)/i.test(name);
    }
    function checked(path) {
        if (!path.startsWith('/') || (path !== '/' && !path.slice(1).split('/').every(visible))) throw error(2); // EACCES
        return path;
    }
    function local(path) {
        checked(path);
        if (FS.lookupPath(upper, {follow: true}).path !== upper) throw error(2);
        let location = upper;
        for (const name of path.split('/').filter(Boolean)) {
            location += '/' + name;
            try {
                if (FS.isLink(FS.lstat(location).mode)) throw error(2);
            } catch (e) {
                if (e.errno === 44) return false; // ENOENT
                throw e;
            }
        }
        return true;
    }
    function urlFor(path, directory) {
        const url = new URL(path.slice(1).split('/').map(encodeURIComponent).join('/'), host);
        if (directory && !url.pathname.endsWith('/')) url.pathname += '/';
        return url.href;
    }
    async function request(url, method, signal, consume, headers = {}) {
        // A host can supply these hooks to expose active filesystem downloads.
        const begin = Module['_commons_download_begin'];
        const progress = Module['_commons_download_progress'];
        const end = Module['_commons_download_end'];
        let id;
        if (begin && progress && end) {
            const ptr = stringToNewUTF8(url);
            id = begin(ptr);
            _free(ptr);
        }
        try {
            const response = await fetch(url, {method, signal, headers, redirect: 'manual', cache: 'no-cache'});
            const total = Number(response.headers.get('Content-Length')) || 0;
            if (id !== undefined) progress(id, total, 0);
            if (!consume || !response.ok) return response;
            const reader = response.body.getReader();
            let loaded = 0;
            for (;;) {
                const {value, done} = await reader.read();
                if (done) break;
                consume(value);
                loaded += value.length;
                if (id !== undefined) progress(id, total, loaded);
            }
            return response;
        } finally {
            if (id !== undefined) end(id);
        }
    }
    function forget(path) {
        for (const key of entries.keys()) {
            if (key === path || key.startsWith(path + '/')) entries.delete(key);
        }
    }
    function remember(path, entry) {
        const old = entries.get(path);
        if (old && old.dir !== entry.dir) forget(path);
        for (let parent = PATH.dirname(path); parent !== '/'; parent = PATH.dirname(parent)) {
            if (!entries.get(parent)?.dir) remember(parent, {dir: true});
        }
        const current = entries.get(path);
        entry.ino = current?.ino || FS.nextInode++;
        entry.body = current?.body;
        entries.set(path, entry);
    }
    function verify(response, url) {
        if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
    }
    function fileInfo(response) {
        return {dir: false, size: Number(response.headers.get('Content-Length')) || 0,
                etag: response.headers.get('ETag'), mtime: Date.parse(response.headers.get('Last-Modified')) || 0};
    }
    async function metadata(path, signal) {
        if (path === '/') return true;
        const url = urlFor(path, false);
        let response = await request(url, 'HEAD', signal);
        if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
            // Probe the canonical directory URL independently. Never follow Location.
            response = await request(urlFor(path, true), 'HEAD', signal);
            verify(response, url);
            remember(path, {dir: true});
        } else if (response.status === 404 || response.status === 410) {
            forget(path);
            return false;
        } else {
            verify(response, url);
            remember(path, fileInfo(response));
        }
        return true;
    }
    async function listing(path, signal) {
        const url = urlFor(path, true);
        const decoder = new TextDecoder();
        let html = '';
        const response = await request(url, 'GET', signal, bytes => { html += decoder.decode(bytes, {stream: true}); });
        if (response.status === 404 || response.status === 410) {
            if (!local(path)) forget(path);
        } else {
            verify(response, url);
        }
        const names = new Set();
        if (response.ok) {
            const doc = new DOMParser().parseFromString(html + decoder.decode(), 'text/html');
            remember(path, {dir: true});
            for (const anchor of doc.querySelectorAll('a[href]')) {
                const href = anchor.getAttribute('href');
                if (!href || href.startsWith('?') || href.startsWith('#')) continue;
                const child = new URL(href, url);
                if (!child.href.startsWith(url) || child.search || child.hash) continue;
                let name;
                try { name = decodeURIComponent(child.href.slice(url.length).replace(/\/$/, '')); }
                catch { continue; }
                if (!visible(name)) continue;
                const key = PATH.join2(path, name);
                names.add(key);
                const dir = child.pathname.endsWith('/');
                if (entries.get(key)?.dir !== dir) remember(key, {dir});
            }
        }
        for (const key of entries.keys())
            if (key !== '/' && PATH.dirname(key) === path && !names.has(key)) forget(key);
        return local(path) || response.ok;
    }
    async function read(path, signal) {
        const url = urlFor(path, false);
        const previous = entries.get(path)?.body;
        const headers = {};
        if (previous?.etag) headers['If-None-Match'] = previous.etag;
        else if (previous?.mtime) headers['If-Modified-Since'] = new Date(previous.mtime).toUTCString();
        if (FS.lookupPath(cache, {follow: true}).path !== cache) throw error(2);
        const part = cache + '/part-' + FS.nextInode++;
        const stream = FS.open(part, 193); // O_WRONLY | O_CREAT | O_EXCL
        try {
            // Only the stream and completed cache entries can reach this MEMFS inode.
            FS.unlink(part);
            const response = await request(url, 'GET', signal, bytes => FS.write(stream, bytes, 0, bytes.length), headers);
            if (response.status === 304 && entries.get(path)?.body) return true;
            if (response.status === 404 || response.status === 410) {
                forget(path);
                return false;
            }
            verify(response, url);
            const info = fileInfo(response);
            info.size = stream.position;
            remember(path, info);
            if (info.mtime) FS.doSetAttr(stream, stream.node, {atime: info.mtime, mtime: info.mtime});
            info.body = {file: stream.node, etag: info.etag, mtime: info.mtime};
            return true;
        } finally {
            FS.close(stream);
        }
    }

    function seed(destination, path) {
        checked(path);
        if (!FS.analyzePath(destination, true).exists) FS.symlink(mountpoint + path, destination);
        seeds.set(path, destination);
    }
    function copyFile(source, destination) {
        const bytes = typeof source === 'string' ? FS.readFile(source) : MEMFS.getFileDataAsTypedArray(source).slice();
        const temporary = PATH.dirname(destination) + '/.copy-' + FS.nextInode++;
        const stream = FS.open(temporary, 193); // O_WRONLY | O_CREAT | O_EXCL
        try {
            try { FS.write(stream, bytes, 0, bytes.length, 0, true); }
            finally { FS.close(stream); }
            FS.rename(temporary, destination);
        } finally {
            if (FS.analyzePath(temporary).exists) FS.unlink(temporary);
        }
    }
    function publishSeed(path, file) {
        const dest = seeds.get(path);
        if (!dest) return;
        if (FS.analyzePath(dest, true).exists && FS.isLink(FS.lstat(dest).mode)
            && FS.readlink(dest) === mountpoint + path) {
            copyFile(file, dest);
        }
        seeds.delete(path);
    }

    // Follow workspace aliases up to the mount. Once inside, both layers use
    // the same component rules and the host URL can only be built by urlFor.
    function resolve(path, dirfd, access) {
        if (!path) return null;
        if (!path.startsWith('/')) {
            const base = dirfd === -100 ? FS.cwd() : FS.getStreamChecked(dirfd).path;
            path = base + '/' + path;
        }
        let prefix = '/';
        const parts = path.split('/');
        let links = 0;
        for (let i = 0; i < parts.length; ++i) {
            const name = parts[i];
            if (!name || name === '.') continue;
            if (prefix === mountpoint || prefix.startsWith(mountpoint + '/')) {
                if (name === '..' && prefix !== mountpoint) prefix = PATH.dirname(prefix);
                else if (visible(name)) prefix = PATH.join2(prefix, name);
                else throw error(2);
                continue;
            }
            prefix = PATH.join2(prefix, name);
            if (prefix === mountpoint) continue;
            let mode;
            try { mode = FS.lstat(prefix).mode; }
            catch (e) {
                if (e.errno !== 44) throw e;
                const target = alias?.(prefix);
                if (!target) return null;
                FS.symlink(mountpoint + checked(target), prefix);
                mode = FS.lstat(prefix).mode;
            }
            if (FS.isLink(mode)) {
                if (i === parts.length - 1 && [LOCAL_SOURCE, LINK_STAT, RENAME_TARGET].includes(access)) return null;
                if (++links > 40) throw error(32);
                const target = FS.readlink(prefix);
                parts.splice(i + 1, 0, ...target.split('/'));
                prefix = target.startsWith('/') ? '/' : PATH.dirname(prefix);
            }
        }
        return prefix === mountpoint ? '/' : prefix.startsWith(mountpoint + '/') ? prefix.slice(mountpoint.length) : null;
    }

    // Access values match WebContent::Access. Undefined schedules host I/O.
    const READ = 1, LIST = 2, CREATE = 3, LOCAL_SOURCE = 4, LINK_STAT = 5, RENAME_TARGET = 6, MKDIR = 7;
    function immediate(path, access) {
        if (local(path)) {
            if (access === READ) publishSeed(path, upper + path);
            if (access === LIST && FS.isDir(FS.stat(upper + path).mode)) return undefined;
            return 0;
        }
        if ((access === CREATE || access === RENAME_TARGET) && local(PATH.dirname(path))) return 0;
        return undefined;
    }
    async function prepare(path, access, owner) {
        const status = immediate(path, access);
        if (status !== undefined) return status;
        const key = access + ':' + path;
        let transfer = pending.get(key);
        if (!transfer) {
            const controller = new AbortController();
            transfer = {owners: new Set()};
            const timer = owner && setInterval(() => {
                if ([...transfer.owners].every(id => id && Module['_commons_content_cancelled'](id))) {
                    if (pending.get(key) === transfer) pending.delete(key);
                    controller.abort();
                    clearInterval(timer);
                }
            }, 50);
            const load = async () => {
                if (access === CREATE || access === RENAME_TARGET || access === MKDIR) {
                    const parent = PATH.dirname(path);
                    if (access === MKDIR) {
                        try { if (await metadata(path, controller.signal)) return 0; }
                        catch (e) { if (e.name !== 'TypeError' || !local(parent)) throw e; }
                        if (local(parent)) return 0;
                    }
                    return (await metadata(parent, controller.signal)) && entries.get(parent)?.dir ? 0 : -44;
                }
                const exists = access === LIST ? await listing(path, controller.signal)
                    : access === READ ? await read(path, controller.signal) : await metadata(path, controller.signal);
                if (local(path)) return 0;
                if (!exists) return -44;
                return access === LOCAL_SOURCE ? -69 : 0;
            };
            transfer.done = load().catch(e => {
                if (!local(path)) throw e;
                if (access === LIST) {
                    for (const key of entries.keys())
                        if (key !== '/' && PATH.dirname(key) === path) forget(key);
                }
                console.warn('Using workspace entry for ' + path, e);
                return 0;
            }).then(result => {
                if (result === 0 && access === READ && seeds.has(path))
                    publishSeed(path, local(path) ? upper + path : entries.get(path).body.file);
                return result;
            }).finally(() => {
                clearInterval(timer);
                if (pending.get(key) === transfer) pending.delete(key);
            });
            pending.set(key, transfer);
        }
        transfer.owners.add(owner);
        return transfer.done;
    }
    function backing(path, write, truncate = false) {
        if (local(path)) return upper + path;
        const entry = entries.get(path);
        if (write) {
            FS.mkdirTree(upper + PATH.dirname(path));
            if (!truncate && entry?.body)
                copyFile(entry.body.file, upper + path);
            else if (!truncate && entry)
                throw error(6); // EAGAIN until the owning reader has fetched the bytes
            return upper + path;
        }
        if (!entry?.body) throw error(44);
        return entry.body.file;
    }
    const fs = {
        lstat(path) {
            if (local(path)) return FS.lstat(upper + path);
            const entry = entries.get(path);
            if (!entry) throw error(44);
            const stat = {...FS.stat(upper)};
            stat.ino = entry.ino;
            stat.mode = entry.dir ? 0o40777 : 0o100666;
            stat.size = entry.size || 0;
            stat.mtime = new Date(entry.mtime || 0);
            return stat;
        },
        readdir(path) {
            const names = new Set(['.', '..']);
            for (const key of entries.keys())
                if (key !== '/' && PATH.dirname(key) === path) names.add(PATH.basename(key));
            if (local(path))
                for (const name of FS.readdir(upper + path)) {
                    if (!visible(name)) continue;
                    if (FS.isLink(FS.lstat(PATH.join2(upper + path, name)).mode)) names.delete(name);
                    else names.add(name);
                }
            return [...names];
        },
        mkdir(path, mode) { checked(path); FS.mkdirTree(upper + path, mode); },
        writeFile(path, data, opts) { FS.writeFile(backing(path, true, true), data, opts); },
        open(path, flags) {
            if (FS.isDir(fs.lstat(path).mode)) return null;
            const file = backing(path, !!(flags & 3));
            const stream = FS.open(file, flags);
            if (typeof file !== 'string') stream.contentInode = entries.get(path).ino;
            return stream;
        },
        close(stream) { if (stream) FS.close(stream); },
        read: (...args) => FS.read(...args),
        write: (...args) => FS.write(...args),
        truncate(path, size) {
            const file = backing(path, true, size === 0);
            if (!FS.analyzePath(file).exists) FS.writeFile(file, new Uint8Array());
            FS.truncate(file, size);
            const mount = FS.lookupPath(file).node.idbfs_mount;
            if (mount) IDBFS.queuePersist(mount);
        },
        chmod(path, mode) { if (local(path)) FS.chmod(upper + path, mode); },
        utime(path, ...times) { if (local(path)) FS.utime(upper + path, ...times); },
        rename(from, to) {
            if (!local(from)) throw error(69); // EROFS
            checked(to);
            FS.mkdirTree(upper + PATH.dirname(to));
            FS.rename(upper + from, upper + to);
        },
        unlink(path) { if (!local(path)) throw error(69); FS.unlink(upper + path); },
        rmdir(path) { if (!local(path)) throw error(69); FS.rmdir(upper + path); },
        symlink() { throw error(2); },
        readlink() { throw error(28); }
    };
    // A proxy lookup must see host removals and a revealed lower entry after unlink.
    const ops = {...PROXYFS.node_ops};
    function uncached(node) {
        FS.hashRemoveNode(node);
        node.node_ops = ops;
        node.stream_ops = streams;
        return node;
    }
    ops.lookup = (parent, name) => uncached(PROXYFS.node_ops.lookup(parent, name));
    ops.mknod = (parent, name, mode, dev) => uncached(PROXYFS.node_ops.mknod(parent, name, mode, dev));
    // An open descriptor keeps its backing inode across replacement, rename and unlink.
    const streams = {...PROXYFS.stream_ops,
        getattr(stream) {
            if (!stream.nfd) return ops.getattr(stream.node);
            const stat = FS.fstat(stream.nfd.fd);
            if (stream.nfd.contentInode) stat.ino = stream.nfd.contentInode;
            return stat;
        },
        setattr(stream, attr) {
            if (!stream.nfd) return ops.setattr(stream.node, attr);
            stream.nfd.node.isModified = true;
            FS.doSetAttr(stream.nfd, stream.nfd.node, attr);
        },
        dup(stream) { if (stream.nfd) stream.nfd = FS.dupStream(stream.nfd); },
        llseek(stream, offset, whence) {
            if (!stream.nfd) return PROXYFS.stream_ops.llseek(stream, offset, whence);
            stream.nfd.position = stream.position;
            return FS.llseek(stream.nfd, offset, whence);
        },
        mmap(stream, ...args) { return FS.mmap(stream.nfd, ...args); },
        msync(stream, ...args) { return FS.msync(stream.nfd, ...args); }
    };
    FS.mkdirTree(mountpoint);
    const root = FS.mount(PROXYFS, {root: '/', fs}, mountpoint);
    root.node_ops = ops;
    return Module['commonsWebContent'] = {resolve, immediate, prepare, seed};
};
