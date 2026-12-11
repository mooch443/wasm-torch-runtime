// WASM_BROWSER_CONTENT_GLUE points to the fixture linked with BrowserContent.cmake.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const glue = fs.readFileSync(process.env.WASM_BROWSER_CONTENT_GLUE, 'utf8');
const location = new URL('https://example.test/app/');
const access = {stat: 0, read: 1, list: 2, create: 3, localSource: 4, mkdir: 7};

// Load the edition's actual FS, MEMFS and PROXYFS. Leave the C++ application and
// its worker pool stopped. The registry callbacks below record each network request.
function workspace(fetch) {
    const memory = new WebAssembly.Memory({initial: 1, maximum: 2, shared: true});
    memory.toResizableBuffer ??= () => memory.buffer;
    const wasm = Object.create(WebAssembly);
    wasm.Memory = class { constructor() { return memory; } };
    const module = {instantiateWasm() {}, getPreloadedPackage() { return new ArrayBuffer(0); }};
    const context = vm.createContext({
        Module: module, WebAssembly: wasm, location, window: {location, encodeURIComponent},
        self: {location}, document: {baseURI: location.href}, navigator: {}, performance, console,
        Worker: class {}, crypto: globalThis.crypto, URL, AbortController, setTimeout, clearTimeout,
        setInterval, clearInterval, Uint8Array, TextDecoder, TextEncoder
    });
    vm.runInContext(glue, context);
    // The test host emits ordinary directory indexes containing only relative anchors.
    context.DOMParser = class {
        parseFromString(html) {
            return {querySelectorAll: () => [...html.matchAll(/<a href="([^"]+)">/g)]
                .map(([, href]) => ({getAttribute: () => href}))};
        }
    };
    const active = new Map();
    const requests = [];
    let id = 0;
    context.stringToNewUTF8 = s => s;
    context._free = () => {};
    module._commons_download_begin = url => { active.set(++id, {url, size: 0, downloaded: 0}); return id; };
    module._commons_download_progress = (id, size, downloaded) => Object.assign(active.get(id), {size, downloaded});
    module._commons_download_end = id => assert(active.delete(id));
    context.fetch = async (url, options) => {
        assert.equal(options.redirect, 'manual');
        assert(url.startsWith(new URL('assets/', location).href));
        requests.push([options.method, url]);
        return fetch(url, options);
    };
    const FS = context.FS;
    FS.mkdir('/app');
    const mount = module.mountWebContent({
        mountpoint: '/content', workspace: '/app/local', cache: '/tmp/downloads', url: './assets/'
    });
    async function prepare(path, operation, owner) {
        const key = mount.resolve(path, -100, operation);
        if (!key) return 0;
        return mount.immediate(key, operation) ?? mount.prepare(key, operation, owner);
    }
    return {FS, mount, prepare, requests, active, module};
}

const read = (FS, path) => new TextDecoder().decode(FS.readFile(path));
const write = (FS, path, text) => FS.writeFile(path, new TextEncoder().encode(text));

test('a local seed replacement wins while the first read is downloading', async () => {
    let finish;
    const {FS, mount, prepare} = workspace(() => new Promise(resolve => { finish = resolve; }));
    mount.seed('/app/.recent', '/recent.json');
    const firstRead = prepare('/app/.recent', access.read);
    write(FS, '/content/recent.json', 'my samples');
    finish(new Response('hosted samples'));

    assert.equal(await firstRead, 0);
    assert.equal(read(FS, '/app/.recent'), 'my samples');
    assert.equal(read(FS, '/content/recent.json'), 'my samples');
});

test('a replaced workspace root is rejected before resolving a content path', async () => {
    const {FS, prepare, requests} = workspace(() => assert.fail('unexpected host lookup'));
    FS.rename('/app/local', '/app/original');
    FS.symlink('/app/original', '/app/local');
    await assert.rejects(prepare('/content', access.stat), e => e.errno === 2);
    assert.equal(requests.length, 0);
});

test('two readers share a body and an open descriptor survives a local replacement', async () => {
    let finish;
    const {FS, prepare, requests, active} = workspace(() => new Promise(resolve => { finish = resolve; }));
    const path = '/content/fish.pv';
    const first = prepare(path, access.read);
    const second = prepare(path, access.read);
    assert.equal(active.size, 1);
    assert.deepEqual([...FS.readdir('/tmp/downloads')], ['.', '..']);
    finish(new Response('hosted'));
    assert.equal(await first, 0);
    assert.equal(await second, 0);
    assert.equal(requests.length, 1);
    assert.equal(active.size, 0);

    const descriptor = FS.open(path, 'r');
    assert.equal(await prepare(path, access.create), 0);
    write(FS, path, 'replacement');
    assert.equal(await prepare(path, access.read), 0);
    assert.equal(read(FS, path), 'replacement');
    assert.equal(requests.length, 1);
    assert.equal(FS.fstat(descriptor.fd).size, 'hosted'.length);
    FS.close(descriptor);
    FS.unlink(path);
    assert.equal(read(FS, path), 'hosted');
});

test('append copies the hosted file and renaming it reveals the original', async () => {
    const {FS, prepare} = workspace(() => new Response('host settings'));
    const path = '/content/fish.settings';
    assert.equal(await prepare(path, access.read), 0);
    const stream = FS.open(path, 'a');
    const extra = new TextEncoder().encode(' + local');
    FS.write(stream, extra, 0, extra.length);
    FS.close(stream);

    FS.rename(path, '/content/edited.settings');
    assert.equal(read(FS, '/content/edited.settings'), 'host settings + local');
    assert.equal(read(FS, path), 'host settings');
    assert.equal(await prepare(path, access.localSource), -69);
});

test('directory refresh merges edits, hides private entries and survives a lost connection', async () => {
    let listing = '<a href="fish.pv">fish</a><a href=".private">hidden</a>';
    let offline = false;
    const {FS, prepare, requests} = workspace(() => {
        if (offline) throw Error('offline');
        return new Response(listing);
    });
    write(FS, '/content/fish.results', 'tracking');
    assert.equal(await prepare('/content', access.list), 0);
    assert.deepEqual([...FS.readdir('/content')].sort(), ['.', '..', 'fish.pv', 'fish.results']);
    listing = '<a href="nest/">directory</a><a href="fish.results">file</a>';
    assert.equal(await prepare('/content', access.list), 0);
    assert.deepEqual([...FS.readdir('/content')].sort(), ['.', '..', 'fish.results', 'nest']);
    listing = '<a href="frame%2001.png">image</a>';
    assert.equal(await prepare('/content/nest', access.list), 0);
    assert(FS.readdir('/content/nest').includes('frame 01.png'));

    FS.symlink('/content', '/alias');
    const count = requests.length;
    for (const path of ['/alias/.private', '/alias/../app', '/alias/%252e']) {
        await assert.rejects(prepare(path, access.read), e => e.errno === 2);
    }
    write(FS, '/content/shadow', 'local file');
    await assert.rejects(prepare('/content/shadow/child', access.read));
    offline = true;
    assert.equal(await prepare('/content/fish.results', access.read), 0);
    assert.equal(requests.length, count);
    assert.equal(await prepare('/content', access.list), 0);
    assert.deepEqual([...FS.readdir('/content')].sort(), ['.', '..', 'fish.results', 'shadow']);
});

test('a cancelled reader leaves no partial file and a subsequent reader can retry', async () => {
    let cancelled = false;
    const {FS, prepare, active, module} = workspace((_url, {signal}) => {
        if (!cancelled) return new Response('retried');
        return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('cancelled'))));
    });
    module._commons_content_cancelled = () => cancelled;
    cancelled = true;
    await assert.rejects(prepare('/content/slow.mp4', access.read, 1), /cancelled/);
    assert.equal(active.size, 0);
    assert.deepEqual([...FS.readdir('/tmp/downloads')], ['.', '..']);
    assert.equal(FS.analyzePath('/content/slow.mp4').exists, false);
    cancelled = false;
    assert.equal(await prepare('/content/slow.mp4', access.read), 0);
    assert.equal(read(FS, '/content/slow.mp4'), 'retried');
});

test('stat and fstat identify the same hosted file across a local replacement', async () => {
    const {FS, prepare} = workspace(() => new Response('host'));
    const path = '/content/sample.pv';
    await prepare(path, access.read);
    const ino = FS.stat(path).ino;
    const fd = FS.open(path, 'r');
    assert.equal(FS.fstat(fd.fd).ino, ino);
    write(FS, path, 'replacement');
    assert.notEqual(FS.stat(path).ino, ino);
    assert.equal(FS.fstat(fd.fd).ino, ino);
    FS.close(fd);
});

test('a failed transfer reports its progress and preserves the previous complete file', async () => {
    let body;
    const {FS, prepare, active} = workspace(() => body
        ? new Response(body, {headers: {'Content-Length': '8'}}) : new Response('complete'));
    const path = '/content/sample.pv';
    await prepare(path, access.read);
    let controller;
    body = new ReadableStream({start(stream) { controller = stream; }});
    const refresh = prepare(path, access.read);
    controller.enqueue(new TextEncoder().encode('part'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([...active.values()], [{url: new URL('assets/sample.pv', location).href, size: 8, downloaded: 4}]);
    controller.error(Error('connection lost'));
    await assert.rejects(refresh, /connection lost/);
    assert.equal(active.size, 0);
    assert.equal(read(FS, path), 'complete');
    assert.equal(FS.readdir('/tmp/downloads').some(name => name.startsWith('part-')), false);
});

test('named checks use HEAD and reject redirected content outside the mount', async () => {
    const {FS, requests, prepare} = workspace((url, {method}) => {
        assert.equal(method, 'HEAD');
        if (url.endsWith('fish.pv')) return new Response(null, {headers: {'Content-Length': '123'}});
        if (url.endsWith('missing')) return new Response(null, {status: 404});
        return Response.redirect('https://other.example.test/data/');
    });
    assert.equal(await prepare('/content/fish.pv', access.stat), 0);
    assert.equal(FS.stat('/content/fish.pv').size, 123);
    assert.equal(await prepare('/content/missing', access.stat), -44);
    await assert.rejects(prepare('/content/redirect', access.stat));
    assert.equal(FS.analyzePath('/content/redirect').exists, false);
    assert(requests.every(([, url]) => url.startsWith(new URL('assets/', location).href)));
});

test('a writable workspace accepts a new output directory while offline', async () => {
    const {FS, prepare} = workspace(() => { throw TypeError('offline'); });
    const folder = '/content/results';
    assert.equal(await prepare(folder, access.mkdir), 0);
    FS.mkdir(folder);
    write(FS, folder + '/tracks.csv', 'tracks');
    assert.equal(read(FS, '/app/local/results/tracks.csv'), 'tracks');
});

test('a concurrent metadata probe leaves prepared bytes available until the next open', async () => {
    let version = 'one';
    const {FS, prepare} = workspace((_url, {method, headers}) => {
        if (headers['If-None-Match'] === version) return new Response(null, {status: 304});
        return new Response(method === 'HEAD' ? null : version, {headers: {ETag: version, 'Content-Length': 3}});
    });
    const path = '/content/sample.pv';
    await prepare(path, access.read);
    version = 'two';
    await prepare(path, access.stat);
    // A loader can be between prepare and the real musl open when the HEAD completes.
    assert.equal(read(FS, path), 'one');
    await prepare(path, access.read);
    assert.equal(read(FS, path), 'two');
});
