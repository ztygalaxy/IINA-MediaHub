// Run with node --test tests/runtime.cjs after building. No user files or network are accessed.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const info = require('../Info.json');
const root = path.resolve(__dirname, '../dist', info.identifier + '.iinaplugin');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

function setup(storage = {}, settings = {}) {
  const handlers = {},
    player = {},
    replies = [],
    events = [],
    players = [],
    commands = [];
  const win = {
    setFrame() {},
    setProperty() {},
    open() {},
    loadFile() {
      for (const k in handlers) delete handlers[k];
    },
    onMessage: (k, f) => (handlers[k] = f),
    postMessage: (k, v) => events.push([k, JSON.parse(v.p)]),
  };
  const iina = {
    preferences: {
      get: (k) => settings[k] ?? info.preferenceDefaults[k],
      set: (k, v) => (settings[k] = v),
      sync() {},
    },
    standaloneWindow: win,
    global: {
      onMessage: (k, f) => (player[k] = f),
      postMessage: (...args) => replies.push(args),
      createPlayerInstance: (p) => players.push(p),
    },
    file: {
      exists: (key) => key in storage,
      read: (key) => storage[key],
      write: (k, v) => (storage[k] = v),
      list: () => [],
      delete: (k) => delete storage[k],
    },
    utils: {
      exec: async (cmd, args) => {
        commands.push([cmd, ...args]);
        if (cmd === '/usr/bin/find')
          return {
            status: 0,
            stdout:
              '/Demo/Series/Show.S01E01.mp4\0/Demo/Series/Show.S01E02.mp4\0/Demo/Hidden/Film.mp4\0',
          };
        throw Error('unexpected command');
      },
    },
    menu: { item() {}, addItem() {} },
    http: {
      get: async () => {
        throw Error('offline');
      },
    },
  };
  const ctx = vm.createContext({ iina, setTimeout: (fn, ms) => { if (ms === 0) fn(); return 0; }, clearTimeout() {} });
  const run = (code) => vm.runInContext(code, ctx);
  run(read(info.globalEntry));
  return { storage, settings, iina, handlers, events, player, players, replies, run, commands };
}
test('manifest, entry points and public links agree', () => {
  assert.equal(info.identifier, 'top.tyzhang.plugin.iinamediahub');
  assert.equal(info.ghRepo, info.author.name + '/' + info.name);
  for (const file of ['library.html', 'pause.html', info.preferencesPage]) {
    const html = read(file);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(ids.length, new Set(ids).size);
    new vm.Script(html.split('<script>')[1].split('</script>')[0]);
  }
  const { run } = setup();
  assert(run('frameScript').endsWith(info.identifier + '.iinaplugin/capture.rb'));
});
test('the home button embeds the IINA app icon for offline use', () => {
  const html = read('library.html');
  const brand = html.split('id="identity"')[1].split('</div>')[0];
  const png = brand.match(/<img src="data:image\/png;base64,([^"]+)"/);
  assert(png);
  assert.deepEqual(Buffer.from(png[1], 'base64'), fs.readFileSync(path.join(__dirname, '../view/iina.png')));
});
test('credits link to exactly three projects and reject unknown links', async () => {
  const html = read('library.html').split('id="about-credits"')[1].split('</section>')[0];
  const links = [...html.matchAll(/href="([^"]+)"[\s\S]*?<strong>([^<]+)<\/strong>/g)];
  assert.deepEqual(links.map(([, url, label]) => [label, url]), [
    ['Episode Info', 'https://github.com/Zain-Imam/iina-episode-info'],
    ['IINA Library', 'https://github.com/monroedb/IINA-library'],
    ['TMDB', 'https://www.themoviedb.org/'],
  ]);
  assert(!html.includes(info.author.name));
  const { handlers, iina } = setup();
  const opened = [];
  iina.utils.open = (url) => opened.push(url);
  for (const [, url] of links) await handlers['open-url']({ url });
  await handlers['open-url']({ url: 'https://invalid.example/' });
  assert.deepEqual(opened, links.map(([, url]) => url));
});
test('corrupt JSON is preserved across subsequent writes', async () => {
  const { storage, handlers, run } = setup({ '@data/catalog.json': '{' });
  assert(run('lockedStores.has(storagePaths.library)'));
  await handlers['add-path']({ path: '/Demo' });
  assert.equal(storage['@data/catalog.json'], '{');
  assert(run('errors.length') > 0);
});
test('warm start shows the last inventory before find and reconciles changes without losing user data', async () => {
  const initial = setup();
  await initial.handlers['add-path']({ path: '/Demo' });
  const path = initial.run('items[0].path');
  initial.player['watch-progress']({ path, session: 'one', event: 'tick', position: 105, duration: 900 });
  const storage = initial.storage;
  assert(storage['@data/library-index.json']);
  assert(!storage['@data/library-index.json'].includes('"position"'));
  const warm = setup(storage);
  let finish;
  warm.iina.utils.exec = () => new Promise(resolve => { finish = resolve; });
  const pending = warm.handlers.ready({});
  await new Promise(resolve => setImmediate(resolve));
  const inventories = () => warm.events.filter(([name]) => name === 'library').map(([, value]) => value);
  assert.equal(inventories().length, 1);
  assert.equal(inventories()[0].items.length, 3);
  assert.equal(inventories()[0].watch[path].position, 105);
  finish({ status: 0, stdout: '/Demo/New.mkv\0' });
  await pending;
  assert.deepEqual(inventories().at(-1).items.map(f => f.path), ['/Demo/New.mkv']);
  assert.equal(inventories().at(-1).watch[path].position, 105);
  assert.equal(setup(storage).run('items[0].path'), '/Demo/New.mkv');
});

test('an unchanged start sends one library and an offline drive preserves its last inventory', async () => {
  const { storage, handlers } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const warm = setup(storage);
  let writes = 0;
  const write = warm.iina.file.write;
  warm.iina.file.write = (key, value) => {
    if (key === '@data/library-index.json') writes++;
    write(key, value);
  };
  await warm.handlers.ready({});
  assert.equal(warm.events.filter(([name]) => name === 'library').length, 1);
  assert(warm.events.some(([name, value]) => name === 'progress' && value.checkingIndex && value.busy));
  assert.equal(warm.events.at(-1)[1].busy, false);
  assert.equal(warm.commands.length, 1);
  await warm.handlers.scan({});
  assert.equal(writes, 0);
  const before = storage['@data/library-index.json'];
  const offline = setup(storage);
  offline.iina.utils.exec = async () => ({ status: 1, stdout: '' });
  await offline.handlers.ready({});
  assert.equal(offline.run('items.length'), 3);
  assert.equal(offline.events.at(-1)[1].unavailable, 1);
  assert.equal(storage['@data/library-index.json'], before);
});

test('stale, malformed and out-of-root inventories cannot restore a removed or excluded video', async () => {
  const { storage, handlers } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const key = '@data/library-index.json';
  const snapshot = JSON.parse(storage[key]);
  for (const path of ['/Other/File.mp4', '/Demo/../Other/File.mp4', '/Demo/unsafe.txt']) {
    snapshot.items[0].path = path;
    assert.equal(setup({ ...storage, [key]: JSON.stringify(snapshot) }).run('items.length'), 0);
  }
  assert.equal(setup({ ...storage, '@data/catalog.json': '{"roots":[]}' }).run('items.length'), 0);
  assert.equal(setup({ ...storage, '@data/cinema-excluded-folders.json': '["/Demo/Hidden"]' }).run('items.length'), 0);
  const damaged = setup({ ...storage, [key]: '{' });
  assert.equal(damaged.run('items.length'), 0);
  await damaged.handlers.ready({});
  assert.equal(setup(damaged.storage).run('items.length'), 3);
});

test('duplicate roots and excluded folders do not leak into playback, artwork or search', async () => {
  const { handlers, run, players, commands } = setup({
    '@data/cinema-excluded-folders.json': '["/Demo/Hidden"]',
  });
  await handlers['add-path']({ path: '/Demo' });
  await handlers['add-path']({ path: '/Demo/Series' });
  assert.equal(commands.length, 1);
  assert(commands[0].includes('-prune'));
  assert.equal(run('items.length'), 2);
  assert(run('items[0].mediaKey===items[1].mediaKey'));
  assert(run('skipPath("/Demo/Hidden/movie.mp4")&&!skipPath("/Demo/Hidden 2/movie.mp4")'));
  await handlers.play({ path: '/Demo/Hidden/Film.mp4' });
  assert.equal(players.length, 0);
  assert.equal(run('outsideFile("/Demo/Hidden/Film.mp4")'), null);
  assert.equal(run('imagePath("/../file.jpg")'), '');
});
test('a failed scan retains only affected roots and recovers on retry without reviving exclusions', async () => {
  const { iina, handlers, run, events, players } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const scan = iina.utils.exec;
  iina.utils.exec = async (_, [root]) => root === '/Demo'
    ? { status: 1, stdout: '/Demo/Series/Show.S01E03.mp4\0' }
    : { status: 0, stdout: '/Other/Fresh.mp4\0' };
  run("excluded = ['/Demo/Hidden']");
  await handlers['add-path']({ path: '/Other' });
  assert.equal(run('items.length'), 4);
  assert(!run("items.some(f => f.path.includes('Hidden'))"));
  assert.equal(events.at(-1)[1].unavailable, 1);
  const path = run("items.find(f=>f.path.endsWith('01.mp4')).path");
  await handlers.play({ path });
  assert.equal(players.length, 0);
  iina.utils.exec = async () => { throw Error('offline'); };
  await handlers.remove({ path: '/Other' });
  assert.equal(run('items.length'), 3);
  assert(run("items.every(f=>f.root==='/Demo')"));
  iina.utils.exec = scan;
  await handlers.scan();
  assert.equal(run('items.length'), 2);
  assert.equal(events.at(-1)[1].unavailable, 0);
  assert.equal(events.at(-1)[1].refreshing, false);
  assert.equal(events.at(-1)[1].errors.length, 0);
});

test('manual refresh stays active from the file scan until metadata settles', async () => {
  const { iina, handlers, events } = setup();
  iina.utils.exec = async () => ({
    status: 0, stdout: '/Demo/Arrival.2016.mkv\0/Demo/Friends.S01E01.mkv\0/Demo/Friends.S01E02.mkv\0',
  });
  await handlers['add-path']({ path: '/Demo' });
  await handlers['set-key']({ key: 'mock' });
  events.length = 0;
  iina.http.get = async () => ({ statusCode: 200, data: { results: [] } });
  await handlers.scan();
  const steps = events.filter(([key]) => ['library', 'progress'].includes(key)).map(([, p]) => p);
  assert(steps[0].busy);
  assert(steps.slice(0, -1).every(p => p.refreshing));
  assert.deepEqual(steps.filter(p => p.loadingMeta).map(p => p.metaStep),
    [{ current: 1, total: 2 }, { current: 2, total: 2 }]);
  assert(!steps.at(-1).refreshing && !steps.at(-1).loadingMeta);
});

test('a window left over after a hot update cannot call the native player or erase progress', async () => {
  const old = setup();
  await old.handlers['add-path']({ path: '/Demo' });
  const path = old.run('items[0].path');
  old.storage[path] = 'video';
  old.player['watch-progress']({ path, session: 'old', event: 'paused', position: 600, duration: 2700 });
  const current = setup(old.storage);
  await current.handlers.scan();
  await old.handlers.play({ path });
  await old.handlers['watch-action']({ path, action: 'restart' });
  assert.equal(old.players.length, 0);
  assert.equal(old.events.filter(([key]) => key === 'play-error').length, 2);
  assert.equal(JSON.parse(old.storage['@data/progress.json'])[path].position, 600);
  await current.handlers.play({ path });
  assert.equal(current.players[0].label, 'hub:597');
  current.iina.global.createPlayerInstance = () => false;
  await current.handlers['watch-action']({ path, action: 'restart' });
  assert.equal(current.events.at(-1)[0], 'play-error');
  assert.equal(JSON.parse(current.storage['@data/progress.json'])[path].position, 600);
  current.iina.file.read = () => { throw Error('unavailable'); };
  await current.handlers.play({ path });
  assert.equal(current.events.at(-1)[0], 'play-error');
});

test('session progress ignores stale close, accepts explicit backward seek and manual completion', async () => {
  const { run, handlers, player, players, storage } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const path = run('items[0].path');
  storage[path] = 'video';
  const sample = (session, event, position) =>
    player['watch-progress']({ path, session, event, position, duration: 2700 });
  sample('a', 'paused', 641);
  sample('b', 'tick', 682);
  sample('b', 'paused', 692);
  sample('a', 'closed', 641);
  sample('b', 'ended', 641);
  sample('b', 'closed', 641);
  await handlers.play({ path });
  assert.equal(players[0].label, 'hub:689');
  sample('b', 'playing', 691);
  sample('b', 'tick', 350);
  sample('b', 'closed', 352);
  assert.equal(run('watchState[items[0].path].position'), 352);
  await handlers['watch-action']({ path, action: 'watched' });
  sample('b', 'tick', 354);
  assert(run('watchState[items[0].path].completed'));
  await handlers.play({ path });
  assert.equal(players.at(-1).label, 'hub:0');
});
test('long movies stay resumable at 92% and automatic completion keeps the actual position', async () => {
  const { run, handlers, player, players, storage } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const path = run('items.find(f => f.kind === "films").path');
  storage[path] = 'video';
  const sample = position => player['watch-progress']({ path, session: 'movie', event: 'paused', position, duration: 7200 });
  const saved = () => JSON.parse(storage['@data/progress.json'])[path];
  sample(6624);
  assert.equal(saved().completed, false);
  assert.equal(run('previewKey(items.find(f => f.kind === "films"))'), 6624000);
  await handlers.play({ path });
  assert.equal(players.at(-1).label, 'hub:6621');
  sample(7124);
  assert.equal(saved().completed, false);
  sample(7125);
  assert.equal(saved().completed, true);
  assert.equal(saved().position, 7125);
  assert.equal(run('previewKey(items.find(f => f.kind === "films"))'), 0);
  assert.equal(run('reachedCredits(60, 120)'), false);
  assert.equal(run('reachedCredits(111, 120)'), true);
});

test('restart preserves progress until the requested file actually loads', async () => {
  const { run, handlers, player, players, storage, events, iina } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const path = run('items[0].path');
  const restart = () => handlers['watch-action']({ path, action: 'restart' });
  const saved = () => JSON.parse(storage['@data/progress.json'])[path];
  player['watch-progress']({ path, session: 'old', event: 'paused', position: 880, duration: 2000 });
  const before = saved();
  await restart();
  assert.equal(players.length, 0);
  assert.equal(events.at(-1)[0], 'play-error');
  assert.deepEqual(saved(), before);
  storage[path] = 'video';
  const create = iina.global.createPlayerInstance;
  iina.global.createPlayerInstance = () => { throw new Error('unavailable'); };
  await restart();
  assert.deepEqual(saved(), before);
  iina.global.createPlayerInstance = create;
  await restart();
  const aborted = playback(players.at(-1).label, true, false);
  aborted.status.url = path;
  aborted.hooks.on_preloaded();
  aborted.tick(0);
  aborted.hooks['mpv.end-file']();
  assert(!aborted.sent.some(([key]) => key === 'watch-progress'));
  assert.deepEqual(saved(), before);

  await restart();
  const t = playback(players.at(-1).label, true, false);
  t.status.url = path;
  t.hooks.on_preloaded();
  t.hooks['mpv.file-loaded']();
  t.hooks['iina.file-loaded']();
  const reports = t.sent.filter(([key]) => key === 'watch-progress').map(([, data]) => data);
  assert.equal(reports.filter(x => x.restartKey).length, 1);
  assert.equal(reports[0].event, 'loaded');
  assert.deepEqual(saved(), before);
  player['watch-progress']({ ...reports[0], restartKey: 'other-file' });
  assert.deepEqual(saved(), before);
  player['watch-progress'](reports[0]);
  assert.equal(saved().position, 0);
  assert.equal(saved().preview, 0);
  assert.equal(saved().completed, false);
  player['watch-progress']({ path, session: 'old', event: 'closed', position: 880, duration: 2000 });
  assert.equal(saved().position, 0);
});

test('only the first playlist item seeks, file URL is decoded and stream queries stay private', () => {
  const hooks = {},
    seeks = [],
    sent = [];
  let url = 'file:///Demo/One%20%23%201.mp4';
  const iina = {
    global: { getLabel: () => 'hub:217', postMessage: (k, v) => sent.push([k, v]) },
    overlay: { loadFile() {}, hide() {}, onMessage() {} },
    core: {
      status: {
        get url() {
          return url;
        },
        paused: false,
      },
      seekTo: () => seeks.push('unsafe'),
    },
    mpv: {
      getNumber: (key) => (key === 'duration' ? 2000 : 13),
      command: (name, args) => seeks.push([name, ...args]),
    },
    event: { on: (key, fn) => (hooks[key] = fn) },
  };
  vm.runInNewContext(read(info.entry), {
    iina,
    setTimeout: (fn) => {
      fn();
      return 1;
    },
    clearTimeout() {},
  });
  hooks['iina.file-loaded']();
  hooks['mpv.file-loaded']();
  assert.equal(sent.find(([key]) => key === 'watch-progress')[1].path, '/Demo/One # 1.mp4');
  hooks['mpv.end-file']();
  url = 'https://invalid.example/Video.mp4?opaque=test-only';
  hooks['iina.file-loaded']();
  assert.deepEqual(seeks, [['seek', '217', 'absolute+exact']]);
  assert(!JSON.stringify(sent).includes('opaque'));
  assert(sent.some(([k, s]) => k === 'cinema-lookup' && s.path === 'stream:Video.mp4'));
});
test('launch setting is stored before write and restored only while still managed', async () => {
  const { iina, storage, handlers } = setup();
  let value = 1;
  iina.utils.exec = async (command, args) => {
    assert.equal(command, '/usr/bin/defaults');
    if (args[0] === 'read') return { status: 0, stdout: String(value) };
    assert.equal(JSON.parse(storage['@data/startup.json']).previous, 1);
    value = Number(args.at(-1));
    return { status: 0 };
  };
  const set = (on) => handlers['set-launch-mode']({ on });
  await set(true);
  assert.equal(value, 2);
  await set(false);
  assert.equal(value, 1);
  await set(true);
  value = 0;
  await set(false);
  assert.equal(value, 0);
});
test('credentials remain in the host, including HTTP failures and unexpected payloads', async () => {
  const { iina, events, handlers, run } = setup();
  const key = 'demo value for tests';
  await handlers['set-key']({ key });
  await handlers['add-path']({ path: '/Demo' });
  iina.http.get = async (url) => {
    throw { statusCode: 401, reason: url };
  };
  await handlers.enrich();
  assert(!JSON.stringify(events).includes(key));
  assert(!JSON.stringify(events).includes(encodeURIComponent(key)));
  assert(run('errors.some(s=>s.includes("401"))'));
  assert.equal(run('loadingMeta'), false);
  assert.equal(run('Object.keys(misses).length'), 0);
});
test('a late response cannot replace a different language or a manual match', async () => {
  const { handlers, run, iina } = setup({}, { cinemaLanguage: 'en' });
  await handlers['set-key']({ key: 'sample' });
  await handlers['add-path']({ path: '/Demo' });
  const path = run('items[0].path');
  let finish;
  iina.http.get = () => new Promise((resolve) => (finish = resolve));
  const task = handlers['apply-candidate']({ path, id: 3 });
  await new Promise((resolve) => setImmediate(resolve));
  await handlers['language-mode']({ mode: 'zh' });
  finish({ statusCode: 200, data: { id: 3, name: 'Example', poster_path: '/x.jpg' } });
  await task;
  assert.equal(run('meta[items[0].mediaKey]'), undefined);
  assert.equal(run('uiLocale'), 'zh-CN');
});
test('Chinese ordinals, numbered titles, ambiguous remakes and duplicate requests', async () => {
  const { run } = setup();
  assert.equal(run('parseEpisodeTag(cnParts("样片 第二季 第十二集")).number'), 12);
  assert.equal(run('seriesIdentity("Reply 1988","").title'), 'Reply 1988');
  assert.equal(run('bestResult([{title:"Sample",id:1},{title:"Sample",id:2}],"Sample","")'), null);
  assert.equal(
    await run(
      'let calls=0;Promise.all([1,2,3].map(()=>singleLookup("one",()=>calls++))).then(()=>calls)',
    ),
    1,
  );
});

test('all settings labels translate even after line wrapping', () => {
  const dictionary = require('../shared/en.json');
  const body = read('library.html').split('<body>')[1].split('<script>')[0];
  for (const text of body.split(/<[^>]*>/)) {
    const label = text.trim().replace(/\s+/g, ' ');
    if (!/[一-鿿]/.test(label) || label === '中文') continue;
    assert(dictionary[text] || dictionary[label], label);
  }
});
test('the language menu in native preferences updates the new introduction', () => {
  const nodes = {},
    listeners = {},
    mode = { value: 'zh' };
  const document = {
    documentElement: {},
    querySelector: () => mode,
    getElementById: (id) => (nodes[id] ??= { id, textContent: '中文' }),
    addEventListener: (k, f) => (listeners[k] = f),
  };
  const source = read(info.preferencesPage).split('<script>')[1].split('</script>')[0];
  vm.runInNewContext(source, {
    document,
    window: { addEventListener() {} },
    navigator: { language: 'zh-CN' },
  });
  mode.value = 'en';
  listeners.change();
  assert.equal(nodes.language.textContent, 'Language');
  assert.match(nodes.intro.textContent, /⌥⌘L/);
  mode.value = 'auto';
  listeners.change();
  assert.equal(nodes.intro.textContent, '中文');
});

test('custom categories survive assignment and rename, deletion restores the original kind', async () => {
  const { handlers, run } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const paths = run("items.filter(f => f.kind === 'series').map(f => f.path)");
  assert.equal(paths.length, 2);
  await handlers['category-add']({ name: '纪录片' });
  const id = run('categories.at(-1).id');
  await handlers['item-category']({ category: id, paths });
  await handlers['category-rename']({ id, name: '纪实' });
  assert.equal(run('categories.at(-1).name'), '纪实');
  assert.equal(run('items.filter(f => f.category === categories.at(-1).id && f.kind === "series").length'), 2);
  await handlers['category-delete']({ id });
  assert.equal(run("items.filter(f => f.category === 'series').length"), 2);
});

function libraryView(overrides = {}) {
  const context = vm.createContext({
    window: { addEventListener() {} },
    document: { addEventListener() {}, getElementById: () => ({}) },
    ...overrides,
  });
  const run = (code) => vm.runInContext(code, context);
  const script = read('library.html').split('<script>')[1].split('</script>')[0];
  run(script.slice(0, script.indexOf('const uiLabels = collectLabels()')));
  return run;
}

test('the poster wall covers both edges and keeps each partial row in the scroll height', () => {
  const run = libraryView();
  for (const columns of [3, 4, 5, 6, 7]) {
    const count = 2003, pitch = 342.375, height = 810;
    const rows = Math.ceil(count / columns);
    for (const y of [-1000, 0, 525, 35000, rows * pitch - height, rows * pitch]) {
      const { start, end, before, extent } = run(`wallRange(${count},${columns},${pitch},${y},${height})`);
      assert.equal(start % columns, 0);
      assert(start < end && end <= count && end - start <= 8 * columns);
      assert(start === 0 || before <= y);
      assert(end === count || before + Math.ceil((end - start) / columns) * pitch >= y + height);
      assert.equal(extent, rows * pitch);
    }
  }
});

test('playback updates only one record and one poster, preserving all other history and the resume rail', async () => {
  const { handlers, player, run, events, storage } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const f = run('items.find(f => f.kind === "films")');
  run(`watchState = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => ['/old/'+i, { completed:true }]))`);
  const sample = position => player['watch-progress']({ path: f.path, session: 'p', event: 'tick', position, duration: 1200 });
  sample(100);
  const first = events.at(-1)[1].changes;
  sample(106);
  const [name, payload] = events.at(-1);
  assert.equal(name, 'watch-delta');
  assert.deepEqual(Object.keys(payload.changes), [f.path]);
  assert(JSON.stringify(payload).length < 400);
  assert.equal(Object.keys(JSON.parse(storage['@data/progress.json'])).length, 2001);
  const view = libraryView({ document: { addEventListener() {}, getElementById: id =>
    id === 'continue-list' ? { firstElementChild: { _id: f.path } } : { value: '' } } });
  view(`items = [${JSON.stringify(f)}]; buildGroups(); watch = ${JSON.stringify(first)};
    const file = items[0], untouched = watch.other = { completed:true };
    railChoices.set(file.path, viewingChoice([file]));
    let resume = 0, poster = 0, full = 0, oldPosition;
    updateResume = () => resume++;
    renderContinue = () => full++;
    wallPosters.set(file.path, () => poster++);
    wallPosters.set('other', () => { throw Error('unrelated poster') });
    openedPath = file.path;
    refreshDetailWatch = previous => oldPosition = previous[file.path].position;`);
  view(`applyWatchDelta(${JSON.stringify(payload)})`);
  assert(view('resume === 1 && poster === 1 && !full && oldPosition === 100'));
  assert(view('watch[file.path].position === 106 && watch.other === untouched'));
  await handlers['watch-action']({ path: f.path, action: 'unwatched' });
  assert.equal(events.at(-1)[1].changes[f.path], null);
  view(`applyWatchDelta(${JSON.stringify(events.at(-1)[1])})`);
  assert(view('full === 1 && poster === 2 && !watch[file.path] && oldPosition === 106 && watch.other === untouched'));
});

test('settings show real refresh status, count titles rather than files, and reject empty keys', () => {
  const nodes = {};
  const node = id => nodes[id] ??= {
    value: '', classList: { toggle() {} }, setAttribute() {}, removeAttribute() {},
  };
  const run = libraryView({ document: { getElementById: node, addEventListener() {} } });
  run("roots=['/Demo']; items=[{path:'a',kind:'films'}]; buildGroups(); syncKeyField()");
  assert(node('save-token').disabled);
  for (const [value, disabled] of [['   ',true], ['*****',true], ['sample',false], ['x'.repeat(513),true]]) {
    node('token').value = value;
    run('syncKeyField()');
    assert.equal(node('save-token').disabled, disabled);
  }
  run('applyProgress({busy:true,checkingIndex:true})');
  assert.equal(node('progress').textContent, '');
  assert.match(node('refresh-message').textContent, /正在扫描/);
  run('applyProgress({busy:true,refreshing:true})');
  assert.match(node('progress').textContent, /正在扫描/);
  assert(node('refresh').disabled);
  assert.match(node('refresh-message').textContent, /正在扫描/);
  run("items.push(...['b','c'].map(path=>({path,kind:'series',mediaKey:'s'}))); buildGroups()");
  run("applyProgress({refreshing:true,loadingMeta:true,metaProgress:'正在更新资料 1/4',metaStep:{current:1,total:4}})");
  assert.equal(node('refresh-meter').value, 1);
  assert.equal(node('refresh-meter').max, 4);
  run('applyProgress({})');
  assert.equal(node('refresh-message').textContent, '✓ 刷新完成 · 2 部影片，新增 1 部');
  assert(node('refresh-meter').hidden);
  run("uiLocale='en-US'; applyProgress({busy:true,refreshing:true});applyProgress({unavailable:1})");
  assert.match(node('refresh-message').textContent, /unavailable/);
  assert.equal(node('refresh').textContent, '↻ Retry');
  assert(!node('refresh').disabled);
});

test('a filter miss is different from having no favorites or an empty custom category', () => {
  const search = { value: 'Other' };
  const run = libraryView({ document: { addEventListener() {}, getElementById: () => search } });
  run(`roots = ['/Demo']; active = 'saved';
    items = [{ path: '/Demo/Film.mp4', mediaKey: 'film', category: 'films', title: 'Film', year: '2020' }];
    buildGroups()`);
  assert.equal(run('emptyState().title'), '还没有收藏');
  run('likes.add(items[0].path)');
  assert.equal(run('visibleCards().length'), 0);
  assert.equal(run('emptyState().clear'), true);
  search.value = '';
  run("decadeFilter = '2010'");
  assert.equal(run('visibleCards().length'), 0);
  assert.equal(run('emptyState().clear'), true);
  run("decadeFilter = 'all'");
  assert.equal(run('visibleCards().length'), 1);
  run("active = 'collection-1'");
  assert.equal(run('emptyState().title'), '这个分类还没有影片');
  run("uiLocale = 'en-US'");
  assert.equal(run('tr(emptyState().title)'), 'This category is empty');
});

test('the editor submits only changed fields and tracks reverting or clearing a field', () => {
  const run = libraryView();
  run(`const original = { category: 'films', title: 'Film', year: '2020' };
    const fields = { category: { value: 'custom' }, title: { value: 'Film' }, year: { value: '' } }`);
  assert.deepEqual(JSON.parse(run('JSON.stringify(editChanges(fields, original))')), { category: 'custom', year: '' });
  assert.equal(run(`fields.category.value = 'films'; fields.year.value = '2020';
    Object.keys(editChanges(fields, original)).length`), 0);
});

test('one save moves the whole show and keeps unedited metadata across reloads', async () => {
  const { storage, handlers, run, events } = setup();
  await handlers['add-path']({ path: '/Demo' });
  await handlers['category-add']({ name: 'Shows' });
  const category = run('categories.at(-1).id');
  const { path, mediaKey } = run("items.find(f => f.kind === 'series')");
  await handlers['save-local-meta']({ path, year: '2006', overview: 'Draft' });
  await handlers['save-local-meta']({ path, mediaKey, category, title: 'Edited', overview: '' });
  assert.deepEqual(events.filter(([k]) => k === 'local-saved').at(-1)[1], { path });
  assert.deepEqual(JSON.parse(storage['@data/edits.json'])[mediaKey], { title: 'Edited', year: '2006' });
  const restored = setup(storage);
  await restored.handlers.scan({});
  assert.equal(restored.run("items.filter(f => f.category === categories.at(-1).id).length"), 2);
  assert.equal(restored.run("items.filter(f => f.kind === 'films' && f.category === 'films').length"), 1);
  assert.equal(restored.run("manualMeta[items.find(f => f.kind === 'series').mediaKey].title"), 'Edited');
});

test('moving a movie to series uses the new key and category-only edits do not pin TMDB data', async () => {
  const { handlers, run, storage } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const { path, mediaKey } = run("items.find(f => f.kind === 'films')");
  await handlers['category-add']({ name: 'Family' });
  await handlers['save-local-meta']({ path, category: run('categories.at(-1).id') });
  assert.equal(storage['@data/edits.json'], undefined);
  await handlers['save-local-meta']({ path, mediaKey, category: 'series', title: 'Series' });
  const next = run("items.find(f => f.path.endsWith('Film.mp4'))");
  assert.notEqual(next.mediaKey, mediaKey);
  assert.equal(JSON.parse(storage['@data/edits.json'])[next.mediaKey].title, 'Series');
});

test('invalid or unwritable combined saves leave category and manual metadata untouched', async () => {
  const { storage, handlers, run, iina, events } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const { path, mediaKey } = run("items.find(f => f.kind === 'films')");
  await handlers['save-local-meta']({ path, title: 'Original' });
  const write = iina.file.write;
  const original = { ...storage };
  for (const broken of ['year', 'category', '@data/edits.json', '@data/catalog.json']) {
    iina.file.write = (name, value) => {
      if (name === broken) throw Error('full');
      write(name, value);
    };
    events.length = 0;
    await handlers['save-local-meta']({
      path, title: 'Updated', category: broken === 'category' ? 'gone' : 'series',
      year: broken === 'year' ? '200' : '2001',
    });
    assert(events.find(([k]) => k === 'local-saved')[1].error);
    assert.deepEqual(storage, original);
    assert.equal(run('Object.keys(overrides).length'), 0);
    assert.equal(JSON.parse(run('JSON.stringify(manualMeta)'))[mediaKey].title, 'Original');
  }
});

test('rematching preserves local edits by default and requires the reviewed values to overwrite them', async () => {
  const { run, handlers, storage, iina, events } = setup({}, { cinemaLanguage: 'en' });
  await handlers['add-path']({ path: '/Demo' });
  const { path, mediaKey } = run("items.find(f => f.kind === 'films')");
  const edited = { title: 'Local', year: '1998', overview: 'My notes' };
  await handlers['save-local-meta']({ path, ...edited });
  const edits = () => JSON.parse(storage['@data/edits.json'])[mediaKey];
  run("tmdbKey = 'sample'");
  iina.http.get = async () => ({ statusCode: 200, data: { id: 23, title: 'New match' } });
  const match = { path, mediaKey, id: 23 };
  await handlers['apply-candidate'](match);
  assert(events.find(([k]) => k === 'association')[1].ok);
  assert.equal(run("Object.values(meta)[0].title"), 'New match');
  assert.deepEqual(edits(), edited);
  let finish;
  iina.http.get = () => new Promise((resolve) => { finish = resolve; });
  const pending = handlers['apply-candidate']({ ...match, id: 24, replaceManual: edited });
  await new Promise((resolve) => setImmediate(resolve));
  await handlers['save-local-meta']({ path, year: '2001' });
  finish({ statusCode: 200, data: { id: 24, title: 'Late match' } });
  await pending;
  assert.equal(run('Object.values(meta)[0].id'), 23);
  await handlers['reset-local-meta']({ path, mediaKey, replaceManual: edited });
  assert.equal(edits().year, '2001');
  const approved = edits();
  iina.http.get = async () => ({ statusCode: 200, data: { id: 24, title: 'Another match' } });
  const write = iina.file.write;
  iina.file.write = (key, value) => {
    if (key === '@data/edits.json') throw Error('full');
    write(key, value);
  };
  await handlers['apply-candidate']({ ...match, id: 24, replaceManual: approved });
  assert.equal(run('Object.values(meta)[0].id'), 23);
  assert.deepEqual(edits(), approved);
  iina.file.write = write;
  await handlers['apply-candidate']({ ...match, id: 24, replaceManual: approved });
  assert.equal(run('Object.values(meta)[0].id'), 24);
  assert.equal(edits(), undefined);
  await handlers['save-local-meta']({ path, ...edited });
  await handlers['reset-local-meta']({ path, mediaKey, replaceManual: edited });
  assert.equal(edits(), undefined);
});

test('candidate results belong to one request and the current input, even after retyping the same title', async () => {
  const { run, handlers, events, iina } = setup({}, { cinemaLanguage: 'en' });
  await handlers['add-path']({ path: '/Demo' });
  const path = run('items[0].path');
  run("tmdbKey = 'sample'");
  iina.http.get = async () => ({ statusCode: 200, data: { results: [] } });
  await handlers['search-candidates']({ path, query: 'Signal', request: 7 });
  await handlers['search-candidates']({ path, query: '', request: 8 });
  iina.http.get = async () => ({ statusCode: 401 });
  await handlers['search-candidates']({ path, query: 'Signal', request: 9 });
  assert.deepEqual(events.filter(([k]) => k === 'candidates').map(([, r]) => r.request), [7, 8, 9]);
  const view = libraryView();
  view(`openedPath = '/show';
    matching = {path:openedPath, request:9, query:'Signal', input:{value:'Friends'},
      results:{replaceChildren(){}}, note:{textContent:'waiting'}};
    const deliver = request => showCandidates({path:openedPath, query:'Signal', request, results:[], error:'done'})`);
  assert.equal(view('deliver(9); matching.note.textContent'), 'waiting');
  assert.equal(view("matching.input.value = 'Signal'; deliver(7); matching.note.textContent"), 'waiting');
  assert.equal(view('deliver(9); matching.note.textContent'), 'done');
});

function windowGestures({ reducedMotion = false } = {}) {
  const { handlers, iina } = setup();
  const frames = [], listeners = {};
  const queued = new Map();
  let time = 0, frameId = 0;
  function tick(ms) {
    time += ms;
    const callbacks = [...queued.values()];
    queued.clear();
    for (const callback of callbacks) callback(time);
  }
  iina.standaloneWindow.setFrame = (...args) => frames.push(args);
  const bridge = { postMessage: (name, data) => handlers[name](data) };
  const screen = { width: 1920, height: 1080, availLeft: 64, availTop: 30, availWidth: 1856, availHeight: 1050 };
  const document = {
    getElementById: () => ({}),
    addEventListener: (type, fn) => (listeners[type] = fn),
    documentElement: { classList: { add() {}, remove() {} } },
  };
  const run = libraryView({
    screen, document, iina: bridge, window: { iina: bridge, addEventListener() {} },
    innerWidth: 950, innerHeight: 568,
    matchMedia: (query) => ({ matches: reducedMotion && query === '(prefers-reduced-motion: reduce)' }),
    performance: { now: () => time },
    requestAnimationFrame(fn) { queued.set(++frameId, fn); return frameId; },
    cancelAnimationFrame(id) { queued.delete(id); },
  });
  function fire(type, changes = {}, selectors = ['#toolbar']) {
    const target = {
      setPointerCapture() {},
      closest: (query) => query.split(',').some((s) => selectors.includes(s)) ? target : null,
    };
    listeners[type]({
      target, button: 0, isPrimary: true, pointerId: 1, preventDefault() {},
      clientX: 230, clientY: 46, screenX: 353, screenY: 447, ...changes,
    });
  }
  return { run, frames, fire, document, screen, tick };
}

test('reduced motion fills and restores immediately, including a display to the left', () => {
  const { run, frames, fire, screen } = windowGestures({ reducedMotion: true });
  fire('dblclick');
  assert.deepEqual(frames.pop(), [1856, 1050, 64, 0]);
  run('innerWidth = 1856; innerHeight = 1050');
  fire('dblclick', { screenX: 294, screenY: 76 }, ['.settings-top']);
  assert.deepEqual(frames.pop(), [950, 568, 123, 111]);
  screen.availLeft = -1920;
  screen.availWidth = 1920;
  screen.availHeight = 980;
  run('innerWidth = 900; innerHeight = 600');
  fire('dblclick', { screenX: -1340 }, ['.modal-head']);
  assert.deepEqual(frames.pop(), [1920, 980, -1920, 70]);
  run('innerWidth = 1920; innerHeight = 980');
  fire('dblclick', { screenX: -1690, screenY: 76 });
  assert.deepEqual(frames.pop(), [900, 600, -1570, 79]);
});

test('double-click smoothly fills and restores with exact endpoints after delayed frames', () => {
  const { run, frames, fire, tick } = windowGestures();
  fire('dblclick');
  tick(0);
  assert.equal(frames.length, 0);
  tick(40);
  tick(80);
  tick(180);
  const [a, b, last] = frames;
  for (const [index, start, end] of [[0, 950, 1856], [1, 568, 1050], [2, 123, 64], [3, 111, 0]]) {
    const progress = (frame) => (frame[index] - start) / (end - start);
    assert.ok(progress(a) > 0 && progress(a) < progress(b) && progress(b) < 1);
  }
  assert.deepEqual(last, [1856, 1050, 64, 0]);
  run('innerWidth = 1856; innerHeight = 1050');
  fire('dblclick', { screenX: 294, screenY: 76 });
  tick(100);
  assert.ok(frames.at(-1)[0] < 1856 && frames.at(-1)[0] > 950);
  tick(200);
  assert.deepEqual(frames.at(-1), [950, 568, 123, 111]);
  tick(300);
  assert.equal(frames.length, 5);
});

test('another double-click reverses a fill and a drag takes over without a late resize', () => {
  const { run, frames, fire, tick } = windowGestures();
  function atCurrentFrame(type) {
    const [w, h, x, y] = frames.at(-1);
    run(`innerWidth = ${w}; innerHeight = ${h}`);
    fire(type, { screenX: x + 230, screenY: 1080 - y - h + 46 });
  }
  fire('dblclick');
  tick(100);
  atCurrentFrame('dblclick');
  tick(60);
  assert.ok(frames[1][0] < frames[0][0]);
  tick(240);
  assert.deepEqual(frames.at(-1), [950, 568, 123, 111]);
  atCurrentFrame('dblclick');
  tick(100);
  atCurrentFrame('pointerdown');
  const [, h, x, y] = frames.at(-1);
  fire('pointermove', { clientX: 247, clientY: 59, screenX: x + 247, screenY: 1080 - y - h + 59 });
  fire('pointerup');
  tick(400);
  assert.deepEqual(frames.at(-1), [null, null, x + 17, y - 13]);
});

test('holding the toolbar until fill completes starts the drag from the new position', () => {
  const { run, frames, fire, tick } = windowGestures();
  fire('dblclick');
  fire('pointerdown');
  tick(270);
  run('innerWidth = 1856; innerHeight = 1050');
  fire('pointermove', { clientX: 306, clientY: 430, screenX: 370, screenY: 460 });
  fire('pointerup');
  assert.deepEqual(frames, [[1856, 1050, 64, 0], [null, null, 81, -13]]);
});

test('window gestures ignore controls, drags, non-primary clicks and full screen', () => {
  const { fire, frames, document } = windowGestures({ reducedMotion: true });
  for (const selector of ['button', 'nav', 'input', '#identity', '.cinema-thumb', '.detail-description'])
    fire('dblclick', {}, ['#toolbar', selector]);
  fire('dblclick', { button: 2 });
  fire('dblclick', { clientY: 150 }, ['.modal-head']);
  fire('dblclick', {}, ['.tile']);
  document.fullscreenElement = {};
  fire('dblclick');
  document.fullscreenElement = null;
  fire('pointerdown');
  fire('pointerup');
  assert.equal(frames.length, 0);
  fire('pointerdown', { detail: 2 });
  fire('pointermove', { screenX: 370, screenY: 460 });
  fire('pointerup');
  fire('dblclick');
  assert.deepEqual(frames, [[null, null, 140, 98]]);
  fire('pointerdown', { detail: 1 });
  fire('pointerup');
  fire('dblclick');
  assert.deepEqual(frames.at(-1), [1856, 1050, 64, 0]);
});

test('window frame messages require a complete, positive size or coordinates only', () => {
  const { handlers, iina } = setup();
  const frames = [];
  iina.standaloneWindow.setFrame = (...args) => frames.push(args);
  for (const invalid of [{ width: 1 }, { height: 100 }, { width: 0, height: 50 },
    { width: '900', height: 500 }, { width: 900, height: -1 }, { x: Infinity }, { y: 1.2 }])
    handlers['move-window']({ x: 100, y: 150, ...invalid });
  assert.equal(frames.length, 0);
});

test('playback ticks update the existing rail in place and only a new preview requests art', () => {
  const nodes = {
    search: { value: '' }, 'rail-head': { style: { removeProperty() {} } },
    'continue-list': { updateEdges() {}, children: [] },
  };
  const run = libraryView({ document: { getElementById: id => nodes[id] ??= {}, addEventListener() {} } });
  run(`renderHero = () => {};
    items = [{ path:'/film', title:'Movie', mediaKey:'film', kind:'films' }];
    buildGroups();
    let builds = 0, requests = 0;
    requestArt = () => requests++;
    const track = {firstChild:{style:{}}, setAttribute(){}}, sub = {};
    syncTiles = rail => {
      builds++;
      rail.children = [{_file:items[0], firstElementChild:{_file:items[0],dataset:{art:'still'},
        _stamp:artKey(items[0],'still'), _key:'loaded'},
        querySelector: selector => selector === '.track' ? track : sub}];
    };
    const tick = (position, preview = 90) => {
      watch['/film'] = {duration:600, position, preview, updatedAt:position};
      renderContinue();
    };
    tick(90); tick(96); tick(108); tick(180)`);
  assert.equal(run('builds'), 1);
  assert.equal(run('track.firstChild.style.width'), '30%');
  assert.equal(run('sub.textContent'), '剩余 7 分钟');
  assert.equal(run('requests'), 0);
  assert.equal(run('tick(181,181); tick(187,181); requests'), 1);
  assert.equal(run('builds'), 1);
});

test('home fills only vacant columns with picks and keeps the continue count and order', () => {
  const nodes = {
    search: { value: '' }, 'continue-section': {}, 'rail-count': {}, 'picks-heading': {},
    'rail-head': { style: { setProperty() {}, removeProperty() {} } },
    'continue-list': { children: [], updateEdges() {}, replaceChildren(...cards) { this.cards = cards; } },
  };
  const run = libraryView({ document: { getElementById: id => nodes[id] ??= {}, addEventListener() {} } });
  run(`renderHero = () => {};
    syncTiles = (rail, files) => rail.replaceChildren(...files.map(f => (railChoices.has(uid(f)) ? '+' : '') + uid(f)));
    items = ['a', 'b', 'c', 'd', 'e', 'f'].map(key => ({
      path: key, mediaKey: key, kind: 'series', title: key, episodeNumber: 1
    }));
    items.forEach((f, i) => meta[f.mediaKey] = {id: i + 1});
    buildGroups();
    const resume = n => {
      watch = {};
      items.slice(0, n).forEach((f, i) => watch[f.path] = {duration: 900, position: 100, updatedAt: i});
      renderContinue();
    };
    railColumns = 4; resume(1)`);
  const cards = () => nodes['continue-list'].cards;
  const picks = nodes['picks-heading'];
  assert.deepEqual(cards(), ['+a', 'b', 'c', 'd']);
  assert.equal(nodes['rail-count'].textContent, '1 部');
  assert.equal(picks.textContent, '剧集精选');
  run('railColumns = 2; renderContinue()');
  assert.deepEqual(cards(), ['+a', 'b']);
  run('resume(2)');
  assert(picks.hidden);
  run('railColumns = 4; renderContinue()');
  assert(!picks.hidden);
  assert.deepEqual(cards(), ['+b', '+a', 'c', 'd']);
  run('resume(4)');
  assert(picks.hidden);
  assert.deepEqual(cards(), ['+d', '+c', '+b', '+a']);
  run('resume(6)');
  assert(picks.hidden);
  assert.equal(cards().length, 6);
  run('resume(0)');
  assert(nodes['continue-section'].hidden);
});

test('picks prefer series, skip dismissed shows and cloud placeholders, then use local movies', () => {
  const run = libraryView();
  run(`items = ['film','hidden','cloud','local'].map(key => ({
      path:key, mediaKey:key, kind:key === 'film' ? 'films' : 'series', icloud:key === 'cloud'
    }));
    items.push({...items[1], path:'hidden-2'});
    watch['hidden-2'] = {dismissed:true, position:100, duration:900};
    buildGroups();
    const picks = count => railPicks(items.slice(0,4), count, 4).map(uid).join(',')`);
  assert.equal(run('picks(1)'), 'local,film');
  assert.equal(run('picks(3)'), 'local');
  assert.equal(run('picks(4)'), '');
});

test('unmatched videos fill unused rail slots only when local artwork is enabled', () => {
  const nodes = {
    search: { value: '' }, 'rail-head': { style: { setProperty() {}, removeProperty() {} } },
    'continue-list': { children: [], updateEdges() {}, replaceChildren(...cards) { this.cards = cards; } },
  };
  const run = libraryView({ document: { getElementById: id => nodes[id] ??= {}, addEventListener() {} } });
  run(`renderHero = () => {};
    syncTiles = (rail, files) => rail.replaceChildren(...files.map(uid));
    items = ['watching','hidden','cloud','local','movie','matched'].map(key => ({
      title:key, path:key, mediaKey:key, kind:['movie','matched'].includes(key) ? 'films' : 'series',
      icloud:key === 'cloud'
    }));
    buildGroups();
    watch.watching = {position:75, duration:900, updatedAt:2};
    watch.hidden = {position:55, duration:900, updatedAt:1, dismissed:true};
    railColumns = 4;
    renderContinue()`);
  const cards = () => nodes['continue-list'].cards;
  assert.deepEqual(cards(), ['watching', 'local', 'matched', 'movie']);
  assert.equal(run('focusList.map(uid).join()'), 'watching');
  assert.equal(nodes['rail-count'].textContent, '1 部');
  run('meta.matched = {id:42}; railColumns = 3; renderContinue()');
  assert.deepEqual(cards(), ['watching', 'matched', 'local']);
  run('frames = false; renderContinue()');
  assert.deepEqual(cards(), ['watching', 'matched']);
  run('frames = true; framesUnavailable = true; renderContinue()');
  assert.deepEqual(cards(), ['watching', 'matched']);
  run('meta = {}; renderContinue()');
  assert.deepEqual(cards(), ['watching']);
  assert(nodes['picks-heading'].hidden);
});

test('movie posters use actual resume progress even outside Continue Watching', () => {
  const run = libraryView();
  run(`items = Array.from({length: 14}, (_, i) => ({ kind: 'films', path: '/m' + i }));
    buildGroups();
    const movie = () => posterState(groupFor(items[0]))`);
  assert.equal(run('movie().status'), null);
  run('watch["/m0"] = {position: 44, duration: 1000, updatedAt: 1}');
  assert.equal(run('movie().status'), null);
  run(`items.forEach((f, i) => watch[f.path] = { position: 420, duration: 1000, updatedAt: i })`);
  assert.equal(run('watching().length'), 14);
  assert(run('watching().at(-1).target === items[0]'));
  assert.equal(run('movie().status.percent'), 42);
  run('watch["/m0"].dismissed = true; uiLocale = "en-US"');
  assert(!run('watching().some(({target}) => target === items[0])'));
  assert.equal(run('movie().action'), 'Resume');
  assert.equal(run('movie().target.path'), '/m0');
  assert.equal(run('movie().status.label'), 'Playback progress 42%');
  run('watch["/m0"] = {completed: true, duration: 0, updatedAt: 25}');
  assert.equal(run('movie().status.kind'), 'watched');
  assert.equal(run('movie().action'), 'Play');
  assert.equal(run('delete watch["/m0"]; movie().status'), null);
});

test('series posters count completions independently of the current episode and playback target', () => {
  const run = libraryView();
  run(`items = Array.from({length: 30}, (_, i) => ({
    mediaKey: 'show', kind: 'series', category: 'custom', episodeNumber: i+1, path: 'e'+(i+1)
  }));
  const show = () => posterState(items)`);
  assert.equal(run('show().status'), null);
  run('watch.e13 = {position: 420, duration: 1000, updatedAt: 40}');
  assert.equal(run('show().status.label'), '第 13 集 · 42%');
  run('for (let i = 1; i <= 12; i++) watch["e"+i] = {completed: true, updatedAt: i}');
  assert.equal(run('show().status.label'), '已看 12/30 集');
  assert.equal(run('show().target.path'), 'e13');
  assert.equal(run('show().action'), '继续播放');
  run('watch.e13 = {completed: true, updatedAt: 41}; uiLocale = "en-US"');
  assert.equal(run('show().status.label'), '13/30 watched');
  assert.equal(run('show().action'), 'Play Next Episode');
  assert.equal(run('show().target.path'), 'e14');
  assert.equal(run('watch.e14'), undefined);
  run('for (const f of items) watch[f.path] = {completed: true, updatedAt: f.episodeNumber}');
  assert.equal(run('show().status.kind'), 'watched');
  assert.equal(run('delete watch.e4; show().status.label'), '29/30 watched');
});

test('episode totals distinguish seasons and unnumbered files but count alternate encodes once', () => {
  const run = libraryView();
  run(`items = ['S01E01', 'S01E01', 'S02E01', '', ''].map((episode, i) =>
    ({ kind: 'series', mediaKey: 'A', episode, path: 'f'+i }));
    const show = () => posterState(items);
    watch.f2 = {position: 300, duration: 600, updatedAt: 4}`);
  assert.equal(run('show().total'), 4);
  assert.equal(run('show().status.label'), 'S2E1 · 50%');
  run('watch.f0 = watch.f1 = {completed: true, updatedAt: 3}');
  assert.equal(run('show().status.label'), '已看 1/4 个视频');
  run('watch.f2 = watch.f3 = {completed: true, updatedAt: 5}');
  assert.equal(run('show().status.label'), '已看 3/4 个视频');
  assert.equal(run('watch.f4 = {completed: true, updatedAt: 6}; show().status.kind'), 'watched');
});

test('season and hero count each episode once and preserve individual version state', () => {
  const run = libraryView();
  run(`items = ['S01E01.4K.HEVC.mkv', 'S01E01.1080p.H.264.mkv', 'S01E02.mkv', 'S02E01.mp4']
    .map(name => ({ path: '/Test/' + name, name, kind: 'series', mediaKey: 's', episode: name.slice(0,6) }));
    buildGroups();
    const choices = new Map();
    const rows = () => seasonEntries(items, 1, choices);
    watch[items[0].path] = {completed:true, updatedAt:5};
    watch[items[1].path] = {duration:2500, position:580, updatedAt:4};`);
  assert.equal(run('rows().length'), 2);
  assert.equal(run('tvCount(items[0])'), '2 季 · 3 集');
  assert(run('rows()[0].done && rows()[0].file === items[0]'));
  assert.equal(run('versionInfo(items[0]).quality'), '4K');
  assert.equal(run('versionInfo(items[1]).codec'), 'H.264');
  assert.equal(run('versionInfo(items[2]).quality'), undefined);
  run('choices.set(rows()[0].id,items[1].path)');
  assert(run('rows()[0].done && rows()[0].file === items[1]'));
  assert.equal(run('versionStatus(rows()[0].file,true)'), '此版本剩余 32 分钟');
  assert.equal(run('earlierUnwatched(items, items[2], watch).length'), 0);
  assert.equal(run('watch[items[1].path].position'), 580);
  assert(run('watch[items[0].path].completed'));
  assert(run('choices.clear(); items[0].icloud=true; rows()[0].file === items[1]'));
});

test('extras do not create seasons or inflate episode counts in either language', () => {
  const run = libraryView();
  run(`items = Array.from({length:16}, (_, i) => ({path:'s'+i, episodeNumber:i+1, kind:'series', mediaKey:'s'}));
    items.push({...items[0], path:'4k'}, {kind:'series', mediaKey:'s', path:'behind-the-scenes'});
    buildGroups()`);
  assert.equal(run('tvCount(items[0])'), '16 集 · 1 个附加视频');
  assert.equal(run('tagLine(items[0])'), '16 集 · 1 个附加视频');
  assert.equal(run('caption(items[1], {duration:600,position:60})'), '第 2 集 · 剩余 9 分钟');
  assert.equal(run('seasonEntries(items, "unknown", new Map())[0].file.path'), 'behind-the-scenes');
  assert.equal(run('uiLocale = "en-US"; tvCount(items[0])'), '16 episodes · 1 extra');
  run(`items.push({...items[0], seasonNumber:0, path:'special'},
    {...items[0], seasonNumber:0, path:'special-alt'},
    {...items[0], seasonNumber:2, episodeNumber:null, path:'bonus'});
    buildGroups()`);
  assert.equal(run('tvCount(items[0])'), '16 episodes · 3 extras');
  assert.equal(run('seriesSummary(items.slice(-1))'), '1 extra');
});

test('cloud controls reveal the file and omit restart while local copies remain playable', () => {
  const run = libraryView();
  run(`const cloud = {path:'/cloud.icloud', title:'Movie', kind:'films', icloud:true};
    const local = {...cloud, path:'/movie.mp4',icloud:false};
    const messages = [];
    send = (name,data) => messages.push([name,data.path]);
    action = (label,fn) => ({label, fn});
    textButton = (label,fn) => ({label,fn});
    const menu = {replaceChildren(...entries){ this.entries = entries; }};
    cloudAction(cloud, 'play-hot', false).fn({stopPropagation(){}});
    episodeMenu(menu, cloud)`);
  assert.equal(run('messages.flat().join()'), 'reveal,/cloud.icloud');
  assert(!run("menu.entries.some(b => b.label === '从头播放')"));
  assert(run("episodeMenu(menu, local); menu.entries.some(b => b.label === '从头播放')"));
  assert(run('firstPlayable([cloud,local]) === local'));
});

test('switching versions in details keeps the episode and distinguishes a real next episode', () => {
  const run = libraryView();
  run(`items = ['4K','1080p','next','alternate'].map((path,i) => ({
      path, mediaKey:'s', kind:'series', episodeNumber:i < 2 ? 1 : 2
    }));
    const choices = new Map([['1:1','1080p'], ['1:2','alternate']]);
    const destination = () => detailDestination(items[0], items, choices);
    watch['4K'] = {position:550, duration:900, updatedAt:1}`);
  assert.equal(run('destination().target.path'), '1080p');
  assert.equal(run('destination().currentId'), '1:1');
  assert.equal(run('destination().upcoming'), false);
  assert.equal(run('viewingChoice(items).target.path'), '4K');
  run("watch['4K'].completed = true");
  assert.equal(run('destination().target.path'), 'alternate');
  assert.equal(run('destination().currentId'), '1:2');
  assert.equal(run('destination().upcoming'), true);
  run('watch.alternate = {position:100, duration:900, updatedAt:2}');
  assert.equal(run('destination().upcoming'), false);
  run("choices.set('1:2','removed')");
  assert.equal(run('destination().target.path'), 'alternate');
});

test('continue watching skips a completed alternate and otherwise resumes the right file', () => {
  const run = libraryView();
  run(`items = [1,2,2,3].map((n,i)=>({path:'p'+i, kind:'series', mediaKey:'a', episodeNumber:n}));
    watch.p0 = {completed:true,updatedAt:5};
    watch.p2 = {completed:true,updatedAt:4};`);
  assert.equal(run('viewingChoice(items).target.path'), 'p3');
  assert.equal(run('nextEpisode(items, items[0]).path'), 'p1');
  run('watch.p2 = {position:600,duration:2500,updatedAt:4}');
  assert.equal(run('viewingChoice(items).target.path'), 'p2');
});

test('autoplay and the shelf agree on watched episodes, versions, gaps and season boundaries', async () => {
  const { run, handlers, storage } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const paths = run(`
    const start = items.find(f => f.kind === 'series' && f.episodeNumber === 1);
    const episode = (s, n, path) => ({...start, seasonNumber:s, episodeNumber:n, path:'/Demo/'+path});
    items = [start, episode(1,2,'B'), episode(1,2,'B-alt'), episode(1,3,'C-10'),
      episode(1,3,'C-2'), episode(2,1,'D'), episode(3,1,'E')];
    meta[start.mediaKey] = {type:'tv',id:42};
    const done = {completed:true, updatedAt:1};
    watchState[start.path] = {...done,updatedAt:5};
    watchState[items[2].path] = done;
    const auto = () => nextCard(start.path)?.path;
    const shelf = () => continueChoice([...items].reverse(), watchState, displayMeta()[start.mediaKey].seasonEnds)?.target.path;
    items.map(f => f.path)`);
  for (const path of paths) storage[path] = 'video';
  const check = (expected) => {
    assert.equal(run('shelf()'), expected);
    assert.equal(run('auto()'), expected);
  };
  check(paths[4]);
  run('watchState[items[3].path] = {position:800,duration:2000,updatedAt:2}');
  check(paths[3]);
  run('watchState[items[3].path] = done');
  check(paths[5]);
  run('watchState[items[5].path] = done; seasonMeta["tv:42:2"] = {episodes:[{number:1},{number:2}]}');
  check(undefined);
  run('seasonMeta["tv:42:2"].episodes.pop()');
  check(paths[6]);
  run('items[6].icloud = true');
  check(undefined);
  run('items[6].icloud = false; items.splice(1,2)');
  check(undefined);
});

test('dismiss hides one show across restarts without clearing resume, edits or favorites', async () => {
  const { handlers, player, run, storage } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const eps = run('items.filter(f => f.kind === "series")');
  const path = eps[1].path;
  storage[path] = 'video';
  const sample = (p, t, event = 'tick') =>
    player['watch-progress']({ session: 'A', event, path: p, position: t, duration: 2000 });
  sample(eps[0].path, 150);
  sample(path, 650);
  await handlers['cinema-like']({ path, liked: true });
  await handlers['save-local-meta']({ path, title: 'Edited' });
  await handlers['watch-action']({ path, action: 'dismiss' });
  sample(path, 657, 'closed');
  const restored = setup(storage);
  await restored.handlers.scan();
  const choice = () => restored.run('continueChoice(items.filter(f=>f.kind==="series"), watchState)');
  assert.equal(choice().hidden, true);
  assert.equal(choice().target.path, path);
  assert(restored.run('cinemaLikes.size === 1 && Object.values(manualMeta)[0].title === "Edited"'));
  await restored.handlers.play({ path });
  assert.equal(restored.players[0].label, 'hub:654');
  restored.player['watch-progress']({ path, session: 'B', event: 'loaded', duration: 2000, position: 654 });
  assert.equal(choice().hidden, false);
});

test('completion advances across seasons, respects missing files, and never fabricates progress', async () => {
  const { handlers, run, player, storage, replies } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const eps = run(`items = items.filter(f=>f.kind === "series");
    items.push({...items[0],seasonNumber:2,episodeNumber:1,path:'/Demo/S02E01.mkv'});
    items`);
  const [a, b, c] = eps;
  const action = (f, action, season) => handlers['watch-action']({ path: f.path, action, season });
  const choice = () => run('continueChoice(items, watchState)');
  player['watch-progress']({ path: a.path, session: 'A', event: 'tick', position: 1880, duration: 2000 });
  assert.equal(choice().target.path, a.path);
  player['watch-progress']({ path: a.path, session: 'A', event: 'tick', position: 1925, duration: 2000 });
  assert.equal(choice().target.path, b.path);
  assert.equal(run('watchState[items[1].path]'), undefined);
  await action(a, 'dismiss');
  assert(choice().hidden);
  await action(a, 'watched', 1);
  assert.equal(choice().target.path, c.path);
  assert(!choice().hidden);
  await action(c, 'watched');
  assert.equal(choice(), null);
  await action(a, 'unwatched', 1);
  player['watch-progress']({ path: a.path, session: 'A', event: 'closed', position: 1999, duration: 2000 });
  assert.equal(run('Object.keys(watchState).length'), 1);
  assert(run('watchState[items[2].path].completed'));
  await action(c, 'unwatched');
  assert.equal(run('nextEpisode([items[0], {...items[1], episodeNumber:3}, items[2]], items[0])'), null);
  assert.equal(run('nextEpisode([items[0], {...items[1], icloud:true}, items[2]], items[0])'), null);
  assert.equal(run('nextEpisode(items, items[1], {1:5})'), null);
  assert.equal(run('nextEpisode(items, {...items[0],seasonNumber:0})'), null);
  assert.equal(run('nextCard(items[0].path)'), null);
  storage[b.path] = 'video';
  player['next-query']({ path: a.path, id: 7 }, '9-' + info.identifier);
  const [target, event, result] = replies.at(-1);
  assert.equal(target, 9);
  assert.equal(event, 'next-result');
  assert.equal(result.path, b.path);
  assert.equal(result.id, 7);
  assert(!JSON.stringify(result.info).includes('/Demo/'));
  await handlers['auto-next']({ on: false });
  assert.equal(run('nextCard(items[0].path)'), null);
  assert.equal(setup(storage).run('autoNext'), false);
});

test('marking earlier episodes keeps the current resume point, dismissal and existing completions', async () => {
  const { handlers, run, player, storage, events, players } = setup();
  const eps = run(`items = Array.from({ length: 15 }, (_, i) => ({
    kind: 'series', mediaKey: 'show', seasonNumber: 1, episodeNumber: i + 1, path: '/Demo/E' + (i + 1)
  }))`);
  const sample = (n, position, event = 'tick') => player['watch-progress']({
    path: eps[n - 1].path, session: 'window' + n, position, duration: 2000, event,
  });
  sample(2, 1980);
  sample(4, 500);
  sample(13, 700);
  const path = eps[12].path;
  await handlers['watch-action']({ path, action: 'dismiss' });
  const unchanged = () => run('JSON.stringify([watchState[items[1].path], watchState[items[12].path]])');
  const before = unchanged();
  const mark = () => handlers['watch-action']({ path, action: 'watched-before', season: 1, number: 13 });
  events.length = 0;
  await mark();
  sample(4, 520, 'closed');
  await mark();
  assert.deepEqual(events.map(([name]) => name), ['watch-delta']);
  assert.deepEqual(Object.keys(events[0][1].changes),
    Array.from(eps.slice(0, 12), ep => ep.path).filter(key => key !== eps[1].path));
  assert.equal(unchanged(), before);
  assert.equal(players.length, 0);
  assert(run('items.slice(0, 12).every(ep => watchState[ep.path]?.completed)'));
  assert.equal(run('Object.keys(watchState).length'), 13);
  const choice = run('continueChoice(items, watchState)');
  assert.equal(choice.target.path, path);
  assert(choice.hidden);
  const restored = setup(storage).run('watchState');
  assert.equal(restored[path].position, 700);
  assert(restored[path].dismissed && restored[eps[3].path].completed);
});

test('backfill validates the anchor and respects gaps, duplicates, seasons and exclusions', async () => {
  const { handlers, run, events } = setup();
  run(`excluded = ['/Demo/Hidden'];
    items = [
      {path:'A', episode:'S02E01'}, {path:'B', episode:'S02E01'},
      {path:'Hidden/C', episode:'S02E02'}, {path:'D', episode:'S02E05'},
      {path:'E', episode:'S02E05'}, {path:'F', episode:'S02E06'},
      {path:'G', episode:'S01E01'}, {path:'H', episode:'S02E00'},
      {path:'I', episode:'S02E03', mediaKey:'other'}, {path:'J', episode:'S02E03', kind:'movie'},
      {path:'K'}, {path:'L', episode:'S00E01'}, {path:'M', episode:'S00E02'}
    ].map(file => ({kind:'series', mediaKey:'show', ...file, path:'/Demo/' + file.path}))`);
  const mark = (name, season, number) => handlers['watch-action']({
    path: '/Demo/' + name, action: 'watched-before', season, number,
  });
  events.length = 0;
  await mark('D', 1, 5);
  await mark('D', 2, 6);
  await mark('D', 2);
  await mark('M', 0, 2);
  await mark('A', 2, 1);
  assert.equal(events.length, 0);
  await mark('D', 2, 5);
  assert.equal(events.length, 1);
  assert.deepEqual(Object.keys(events[0][1].changes).sort(), ['/Demo/A', '/Demo/B']);
  assert.equal(run('Object.keys(watchState).length'), 2);
});

test('a first backfill suggests the selected episode without starting it or creating progress', async () => {
  const { handlers, run, players } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const [first, second] = run('items = items.filter(f => f.kind === "series")');
  await handlers['watch-action']({ path: second.path, action: 'watched-before', season: 1, number: 2 });
  assert.equal(run('continueChoice(items, watchState)').target.path, second.path);
  assert(run('watchState')[first.path].completed);
  assert.equal(run('watchState')[second.path], undefined);
  assert.equal(players.length, 0);
});

test('Smart Autoplay is on by default, persisted and sent to every library player', async () => {
  const { run, handlers, storage, replies } = setup();
  assert.equal(run('cinemaState().autoNext'), true);
  const page = read('library.html');
  assert.match(page, /id="auto-next" aria-describedby="auto-next-note" checked/);
  assert.match(page, /<label for="auto-next">智能追剧<\/label>/);
  assert.match(page, /id="auto-next-note">[^<]*10 秒[^<]*取消/);
  for (const on of [false, true]) {
    await handlers['auto-next']({ on });
    const [target, name, payload] = replies.at(-1);
    assert.equal(target, null);
    assert.equal(name, 'auto-next');
    assert.equal(payload.on, on);
    assert.equal(setup(storage).run('cinemaState().autoNext'), on);
  }
});

test('missing system Ruby pauses capture without launching a command or losing preferences', async () => {
  const { run, handlers, storage, iina, commands } = setup();
  await handlers['add-path']({ path: '/Demo' });
  storage[run('frameScript')] = 'source';
  iina.utils.resolvePath = (s) => s;
  const initial = commands.length;
  assert.equal(await run('frameFor(items[0])'), null);
  assert.equal(await run('frameFor(items[1])'), null);
  assert.equal(commands.length, initial);
  assert.equal(run('cinemaState().framesUnavailable'), true);
  await handlers['auto-next']({ on: false });
  const reloaded = setup(storage).run('cinemaState()');
  assert.equal(reloaded.frames, true);
  assert.equal(reloaded.framesUnavailable, false);
  assert.equal(reloaded.autoNext, false);
});

test('an unavailable decoder is checked once across the gallery, poster and resume frame', async () => {
  const { run, handlers, iina, storage } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const script = run('frameScript');
  const calls = [];
  storage[script] = 'source';
  storage['/usr/bin/ruby'] = 'system';
  iina.utils.resolvePath = (s) => s;
  let allow = false;
  iina.utils.exec = async (cmd, args) => {
    calls.push(cmd);
    if (cmd === '/usr/bin/codesign') {
      assert.equal(args[0], '--verify');
      assert.equal(args.at(-1), '/Applications/IINA.app');
      return { status: allow ? 0 : 3 };
    }
    assert.deepEqual([...args.slice(0, 3)], ['--disable-gems', '--', script]);
    assert.equal(args.at(-1), 'gallery');
    return { status: 8 };
  };
  await run(`const movie = items.find(f=>f.kind === 'films');
    watchState[movie.path]={position:550,duration:2000};
    Promise.all([localMovieFrame(movie,0), frameFor(movie), frameFor(movie,550000)])`);
  assert.deepEqual(calls, ['/usr/bin/codesign']);
  assert(run('cinemaState().framesUnavailable'));
  const imagePath = run('framePath(movie)');
  storage[imagePath] = 'cache';
  iina.file.handle = () => ({ readToEnd: () => [255,216,...Array(25).fill(0)], close() {} });
  assert.equal((await run('frameFor(movie)')).source, 'frame');
  await handlers['cinema-frames']({ on: false });
  allow = true;
  await handlers['cinema-frames']({ on: true });
  await run('localMovieFrame(movie,0)');
  assert.deepEqual(calls, ['/usr/bin/codesign', '/usr/bin/codesign', '/usr/bin/ruby']);
  assert(!run('cinemaState().framesUnavailable'));
});

function playback(label = 'hub:0', preload = true, autoLoad = true) {
  const hooks = {}, listener = {}, overlay = {}, sent = [], calls = [], queue = [], seeks = [];
  const status = { url: '/Demo/Show.S01E01.mp4', paused: false };
  let time = 0;
  const next = '/Demo/Show.S01E02.mp4';
  const iina = {
    global: {
      getLabel: () => label,
      onMessage: (key, cb) => (listener[key] = cb),
      postMessage: (k, v) => sent.push([k, v]),
    },
    overlay: {
      loadFile() {}, show() {}, hide() {},
      setClickable: (on) => calls.push(['clickable', on]),
      onMessage: (key, cb) => (overlay[key] = cb),
      postMessage: (key, data) => calls.push([key, data]),
    },
    file: { exists: p => p === next },
    playlist: { add: (p, pos) => calls.push(['add', p, pos]), playNext: () => calls.push(['advance']) },
    core: { status, seekTo: () => seeks.push('unsafe'), open: (path) => calls.push(['open', path]) },
    mpv: {
      command: (name, [target, mode]) => seeks.push(name === 'seek' && mode === 'absolute+exact' ? Number(target) : 'unexpected'),
      addHook: preload ? (key, priority, cb) => (hooks[key] = cb) : undefined,
      getNumber: (k) => ({ duration: 2000, 'time-pos': time, 'playlist-pos': 0, 'playlist-count': queue.length + 1 })[k],
      getString: (key) => key === 'path' ? status.url : key === 'loop-file' ? 'no' : queue[0],
      getFlag: () => false,
      set: (k, v) => calls.push([k, v]),
    },
    event: { on: (key, fn) => (hooks[key] = fn) },
  };
  vm.runInNewContext(read(info.entry), {
    iina, setTimeout(fn, ms) { if ([60, 65, 470].includes(ms)) fn(); return 1; }, clearTimeout() {},
  });
  const tick = (t) => { time = t; hooks['mpv.time-pos.changed'](); };
  const result = (id) => listener['next-result']({ id, path: next, info: { title: 'Show', episode: 'An episode' } });
  const lookup = () => {
    tick(1987);
    const req = sent.findLast(([k]) => k === 'next-query');
    if (!req) return null;
    result(req[1].id);
    tick(1990);
    return req[1].id;
  };
  if (autoLoad) hooks['mpv.file-loaded']();
  return { calls, hooks, listener, overlay, sent, status, tick, result, lookup, next, queue, seeks, mpv: iina.mpv };
}

test('play starts at zero without a seek and does not override subsequent playlist items', () => {
  const t = playback('hub:0', true, false);
  t.tick(128);
  t.hooks.on_preloaded();
  t.tick(0);
  t.hooks['mpv.file-loaded']();
  t.hooks['iina.file-loaded']();
  t.hooks['mpv.end-file']();
  t.status.url = t.next;
  t.hooks.on_preloaded();
  t.tick(300);
  t.hooks['mpv.file-loaded']();
  assert.deepEqual(t.seeks, []);
  assert.deepEqual(t.calls, [['file-local-options/start', '0']]);
  assert.equal(t.sent.filter(([k]) => k === 'watch-progress').at(-1)[1].position, 300);
  const external = playback('external', true, false);
  external.tick(100);
  external.hooks['mpv.file-loaded']();
  assert.deepEqual(external.seeks, []);
  assert.deepEqual(external.calls, []);
});

test('resume waits for a real load and a valid duration, then reports the actual position', () => {
  const t = playback('hub:217', true, false);
  const progress = () => t.sent.filter(([k]) => k === 'watch-progress');
  t.tick(1999.8);
  t.hooks['mpv.pause.changed']();
  assert.deepEqual(t.seeks, []);
  assert.deepEqual(t.sent, []);
  const get = t.mpv.getNumber;
  t.mpv.getNumber = key => key === 'duration' ? 0 : get(key);
  t.hooks['iina.file-loaded']();
  assert.deepEqual(t.seeks, []);
  t.mpv.getNumber = get;
  t.hooks['mpv.file-loaded']();
  assert.deepEqual(t.seeks, [217]);
  t.mpv.getFlag = key => key === 'seeking';
  t.hooks['iina.file-loaded']();
  assert.deepEqual(progress(), []);
  t.mpv.getFlag = () => false;
  t.tick(217.25);
  assert.equal(progress()[0][1].event, 'loaded');
  assert.equal(progress()[0][1].position, 217.25);
  t.hooks['iina.file-loaded']();
  assert.deepEqual(t.seeks, [217]);
  assert(!t.sent.some(([k]) => k === 'next-query'));
});

test('closing or abandoning an opening file drops its pending resume', () => {
  for (const event of ['mpv.end-file', 'iina.window-will-close']) {
    const t = playback('hub:217', true, false);
    t.tick(10);
    t.hooks[event]();
    t.tick(15);
    t.status.url = t.next;
    t.hooks['mpv.file-loaded']();
    assert.deepEqual(t.seeks, []);
    assert(!t.sent.some(([key, data]) => key === 'watch-progress' && data.path !== t.next));
  }
});

test('a refused resume never calls the fatal host seek or invents progress', () => {
  for (const failure of ['throw', 'ignored', 'unseekable']) {
    const t = playback('hub:217', true, false);
    let attempts = 0;
    t.mpv.command = () => {
      attempts++;
      if (failure === 'throw') throw new Error('file closed');
    };
    if (failure === 'unseekable') t.mpv.getString = () => 'no';
    t.tick(18);
    t.hooks['mpv.file-loaded']();
    t.hooks['iina.file-loaded']();
    t.tick(19);
    assert.equal(attempts, failure === 'unseekable' ? 0 : 1);
    assert.deepEqual(t.seeks, []);
    const reports = t.sent.filter(([key]) => key === 'watch-progress');
    assert(reports.length && reports.every(([, data]) => data.position === 18 || data.position === 19));
  }
});

test('without preloading, restart overrides native progress only when necessary', () => {
  const t = playback('hub:0', false, false);
  t.tick(110);
  assert.deepEqual(t.seeks, []);
  t.hooks['mpv.file-loaded']();
  t.hooks['iina.file-loaded']();
  assert.deepEqual(t.seeks, [0]);
  assert.deepEqual(playback('hub:0', false).seeks, []);
  const legacy = playback('hub:217', false, false);
  delete legacy.mpv.command;
  legacy.hooks['mpv.file-loaded']();
  assert.deepEqual(legacy.calls, [['time-pos', 217]]);
});

test('countdown is driven by playback, suspends on pause and rejects stale clicks or replies', () => {
  const t = playback();
  const id = t.lookup();
  assert.equal(JSON.parse(t.calls.find(([k]) => k === 'up-next')[1].p).seconds, 10);
  t.tick(1991);
  assert.equal(t.calls.at(-1)[1].seconds, 9);
  t.status.paused = true;
  t.hooks['mpv.pause.changed']();
  assert.deepEqual(t.calls.at(-1), ['clickable', false]);
  t.overlay['next-action']({ id, action: 'play' });
  t.status.paused = false;
  t.hooks['mpv.pause.changed']();
  assert.deepEqual(t.calls.at(-1), ['clickable', true]);
  t.tick(1200);
  t.result(id);
  t.overlay['next-action']({ id, action: 'play' });
  t.hooks['mpv.end-file']();
  t.result(id);
  assert(!t.calls.some(([k]) => ['add', 'open', 'advance'].includes(k)));
  assert.deepEqual(t.calls.at(-1), ['clickable', false]);
});

test('autoplay queues once near EOF, cancellation and manual queues take priority', () => {
  const a = playback();
  a.lookup();
  a.tick(1999.7);
  a.tick(1999.9);
  assert.deepEqual(a.calls.filter(([k]) => k === 'add'), [['add', a.next, -1]]);
  const b = playback();
  b.overlay['next-action']({ action: 'cancel', id: b.lookup() });
  b.tick(1999.8);
  assert.deepEqual(b.calls.at(-1), ['clickable', false]);
  assert(!b.calls.some(([k]) => k === 'add'));
  const c = playback();
  c.queue.push(c.next);
  c.overlay['next-action']({ action: 'cancel', id: c.lookup() });
  assert.deepEqual(c.calls.at(-1), ['file-local-options/keep-open', 'always']);
  const d = playback();
  d.queue.push('/Demo/Another.mp4');
  d.lookup();
  d.tick(1999.8);
  assert.equal(d.calls.length, 0);
  const e = playback('external');
  assert.equal(e.lookup(), null);
  const f = playback();
  const id = f.lookup();
  f.listener['auto-next']({ on: false });
  assert.deepEqual(f.calls.at(-1), ['clickable', false]);
  f.result(id);
  f.overlay['next-action']({ id, action: 'play' });
  f.tick(1999.8);
  assert(!f.calls.some(([k]) => ['add', 'open', 'advance'].includes(k)));
  f.listener['auto-next']({ on: true });
  assert.notEqual(f.lookup(), id);
  assert.deepEqual(f.calls.at(-1), ['clickable', true]);
});

test('play now uses the current window, with no duplicate native playlist entry', () => {
  for (const queued of [false, true]) {
    const t = playback();
    if (queued) t.queue.push(t.next);
    const request = { action: 'play', id: t.lookup() };
    t.overlay['next-action'](request);
    t.overlay['next-action'](request);
    t.tick(1999.9);
    assert.deepEqual(t.calls.filter(([k]) => ['advance', 'open', 'add'].includes(k)),
      [queued ? ['advance'] : ['open', t.next]]);
  }
});

test('play now and countdown start the intended episode at zero only once, including pre-queued files', () => {
  for (const queued of [false, true]) for (const click of [false, true]) {
    const t = playback('hub:217');
    if (queued) t.queue.push(t.next);
    const id = t.lookup();
    if (click) t.overlay['next-action']({ action: 'play', id });
    else t.tick(1999.8);
    t.hooks['mpv.end-file']();
    t.status.url = 'file://' + t.next;
    t.hooks.on_preloaded();
    t.hooks['mpv.file-loaded']();
    t.hooks['iina.file-loaded']();
    t.hooks.on_preloaded();
    assert.deepEqual(t.calls.filter(([key]) => key === 'file-local-options/start'),
      [['file-local-options/start', '0']]);
    assert.deepEqual(t.seeks, [217]);
  }
});

test('cancel, disabling autoplay and switching to a different file preserve native resume', () => {
  for (const reason of ['cancel', 'disabled', 'other']) {
    const t = playback();
    const id = t.lookup();
    if (reason === 'cancel') t.overlay['next-action']({ action: 'cancel', id });
    else t.tick(1999.8);
    if (reason === 'disabled') t.listener['auto-next']({ on: false });
    t.hooks['mpv.end-file']();
    if (reason === 'other') {
      t.status.url = '/Demo/Unrelated.mp4';
      t.hooks.on_preloaded();
    }
    t.status.url = t.next;
    t.hooks.on_preloaded();
    t.hooks['mpv.file-loaded']();
    assert(!t.calls.some(([key]) => key === 'file-local-options/start'));
    assert.deepEqual(t.seeks, []);
  }
});

test('without pre-load hooks the next episode seeks to zero once across duplicate load events', () => {
  const t = playback('hub:217', false);
  t.lookup();
  t.tick(1999.8);
  t.hooks['mpv.end-file']();
  t.status.url = t.next;
  t.hooks['mpv.file-loaded']();
  t.hooks['iina.file-loaded']();
  assert.deepEqual(t.seeks, [217, 0]);
});

test('a failed decode does not affect later files and paths are passed as separate arguments', async () => {
  const { run, handlers, storage, iina } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const script = run('frameScript');
  storage[script] = 'source';
  storage['/usr/bin/ruby'] = 'system';
  iina.utils.resolvePath = (s) => s;
  const calls = [];
  iina.utils.exec = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === '/usr/bin/codesign') return { status: 0 };
    return { status: 8 };
  };
  await run('frameFor(items[0])');
  run('items[1].path="/Demo/测试 $1 (part 2).mp4"');
  await run('frameFor(items[1])');
  assert.deepEqual(calls.map(([cmd]) => cmd), ['/usr/bin/codesign', '/usr/bin/ruby', '/usr/bin/ruby']);
  assert.deepEqual(calls.at(-1).slice(1), ['--disable-gems', '--', script, '/Demo/测试 $1 (part 2).mp4', run('framePath(items[1])')]);
  assert.equal(run('cinemaState().framesUnavailable'), false);
});

test('changing files or closing while an episode lookup is pending never reopens playback', () => {
  for (const event of ['mpv.end-file', 'iina.window-will-close']) {
    const t = playback();
    t.tick(1987);
    const req = t.sent.find(([k]) => k === 'next-query');
    t.hooks[event]();
    t.tick(1999.9);
    t.result(req[1].id);
    assert.equal(t.sent.filter(([k]) => k === 'next-query').length, 1);
    assert(!t.calls.some(([k]) => ['add', 'open', 'advance', 'up-next'].includes(k)));
  }
});
