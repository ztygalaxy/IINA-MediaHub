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

test('poster category changes ignore unknown paths and only apply after saving', async () => {
  const { run, handlers, iina, commands, storage, events } = setup();
  await handlers['add-path']('/Demo');
  await handlers['category-add']({ name: 'Travel' });
  const path = run('items.find(f => f.kind === "films").path');
  const category = run('categories.at(-1).id');
  const move = () => handlers['item-category']({ paths: [path, '/Outside.mp4', path], category });
  const before = commands.length, write = iina.file.write;
  iina.file.write = () => { throw Error('read-only'); };
  await move();
  assert(events.at(-1)[1].errors.length);
  assert.equal(run('Object.keys(overrides).length'), 0);
  assert.equal(commands.length, before);
  iina.file.write = write;
  await move();
  assert.deepEqual(JSON.parse(storage['@data/catalog.json']).overrides, { [path]: category });
  assert.equal(run('items.find(f => f.kind === "films").category'), category);
  const after = commands.length;
  await move();
  assert.equal(commands.length, after);
});

test('home visibility persists per category across rename and startup without rescanning or mutating files', async () => {
  const { handlers, run, commands, events, storage, iina } = setup();
  await handlers['add-path']('/Demo');
  await handlers['category-add']({ name: 'Personal' });
  const id = run('categories.at(-1).id');
  const path = run('items.find(f => f.kind === "films").path');
  await handlers['save-local-meta']({ path, category: id, title: 'Edited' });
  await handlers['cinema-like']({ path, liked: true });
  const before = { ...storage }, count = commands.length;
  await handlers['category-home']({ id, on: false });
  await handlers['category-rename']({ id, name: 'New name' });
  await handlers['category-home']({ id: 'series', on: false });
  await handlers['category-home']({ id: 'series', on: true });
  assert.equal(commands.length, count);
  for (const key of Object.keys(before)) if (key !== '@data/catalog.json') assert.equal(storage[key], before[key]);
  const restored = setup(storage);
  assert.equal(restored.run('categories.at(-1).showOnHome'), false);
  assert.equal(restored.run('categories.at(-1).name'), 'New name');
  assert.equal(restored.run('categories.find(c=>c.id==="series").showOnHome'), true);
  assert.equal(restored.run('items.find(f=>f.kind==="films").category'), id);
  assert(restored.run('cinemaLikes.has(items.find(f=>f.kind==="films").path)'));
  await handlers['category-home']({ id, on: 'true' });
  assert.equal(run('categories.at(-1).showOnHome'), false);
  iina.file.write = () => { throw Error('read-only'); };
  await handlers['category-home']({ id, on: true });
  assert.equal(events.at(-1)[1].categories.at(-1).showOnHome, false);
  assert(events.at(-1)[1].errors.length);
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

test('hidden categories leave Home, search, recommendations and Favorites but retain progress in their own tab', () => {
  const search = { value: '' };
  const run = libraryView({ document: { addEventListener() {}, getElementById: () => search } });
  run(`categories = [{id:'films'}, {id:'private', showOnHome:false}];
    items = [
      { path:'a', mediaKey:'a', category:'private', title:'Personal', name:'filename', year:'1985' },
      { path:'b', mediaKey:'b', category:'films', title:'Public', name:'public', year:'2020' }
    ];
    likes.add('a');
    watch = { a: { position:100, duration:200, updatedAt:50 } };
    buildGroups()`);
  assert.equal(run('visibleCards().map(f=>f.path).join()'), 'b');
  assert.equal(run('watching().length'), 0);
  assert.equal(run('railPicks(visibleCards(), 1, 4).map(f=>f.path).join()'), 'b');
  search.value = 'Personal';
  assert.equal(run('visibleCards().length'), 0);
  assert.equal(run("active='saved';visibleCards().length"), 0);
  assert.equal(run("active='private';visibleCards()[0].path"), 'a');
  assert.equal(run("watchInfo('a').percent"), 50);
  search.value = '';
  run("active='all';categories[0].showOnHome=false; buildGroups()");
  assert.equal(run('emptyState().title'), '首页暂无影片');
  run('categories[1].showOnHome=true;buildGroups()');
  assert.equal(run('watching()[0].target.path'), 'a');
  assert.equal(run("active='saved';visibleCards()[0].path"), 'a');
});

test('a mixed series never borrows a hidden episode for the poster, search or resume target', () => {
  const search = { value: '' };
  const run = libraryView({ document: { addEventListener() {}, getElementById: () => search } });
  run(`categories=[{id:'series'}, {id:'extra',showOnHome:false}];
    items=['extra','series'].map((category,i)=>({category, mediaKey:'show', kind:'series', episodeNumber:i+1,
      path:'e'+i, title:'Show', name:i?'public':'secret'}));
    watch={e0:{position:45,duration:300,updatedAt:50}};
    buildGroups()`);
  assert.equal(run('visibleCards()[0].path'), 'e1');
  assert.equal(run('watching().length'), 0);
  assert.equal(run('groupFor(items[1]).length'), 1);
  search.value = 'secret';
  assert.equal(run('visibleCards().length'), 0);
  assert.equal(run("active='series';visibleCards().length"), 0);
  assert.equal(run("active='extra';visibleCards()[0].path"), 'e0');
});

test('recently added ranks the latest visible episode without changing the representative or resume point', () => {
  const search = { value: '' };
  const run = libraryView({ document: { addEventListener() {}, getElementById: () => search } });
  run(`categories = [{id:'series'}, {id:'films'}, {id:'hidden',showOnHome:false}];
    const episode = (n, addedAt, category = 'series') => ({
      category, kind:'series', title:'Show', path:'e'+n, mediaKey:'show', episodeNumber:n, addedAt
    });
    const film = (path, addedAt, createdAt) => ({ category:'films', title:path, path, mediaKey:path,
      addedAt, createdAt });
    items = [episode(1,5), episode(2,40), episode(3,90,'hidden'), film('Alpha',30,10),
      film('Zulu',30,20), film('New',50), film('Unknown'), film('Beta',30,10)];
    watch = { e1:{ position: 60, duration: 300, updatedAt: 200 } };
    meta = { Unknown: {id:42, year:'2026', cachedAt:999} };
    buildGroups();
    const order = () => visibleCards().map(f=>f.path).join(',')`);
  assert.equal(run('order().split(",")[0]'), 'Unknown');
  assert.equal(run("sortOrder='added-desc'; order()"), 'New,e1,Zulu,Alpha,Beta,Unknown');
  assert.equal(run("viewingChoice(groupFor(items[0])).target.path"), 'e1');
  assert.equal(run("active='films'; order()"), 'New,Zulu,Alpha,Beta,Unknown');
  assert.equal(run("active='hidden'; order()"), 'e3');
  assert.equal(run("active='all'; sortOrder='title-asc'; order()"), 'Alpha,Beta,New,e1,Unknown,Zulu');
});

test('select lists fit above or below their controls without covering the trigger', () => {
  const run = libraryView();
  for (const [width, height] of [[1280, 800], [480, 360], [320, 240]]) {
    for (const top of [8, Math.round(height / 2) - 22, height - 52]) {
      const anchor = { top, bottom: top + 44, left: width - 118 };
      const menu = { style: {},
        get offsetHeight() { return Math.min(290, parseFloat(this.style.maxHeight) || Infinity); },
        get offsetWidth() { return this.offsetHeight < 290 ? 221 : 204; },
      };
      run('placeSelectMenu')(menu, anchor, width, height);
      const x = parseFloat(menu.style.left), y = parseFloat(menu.style.top), bottom = y + menu.offsetHeight;
      assert(x >= 8 && x + menu.offsetWidth <= width - 8);
      assert(y >= 8 && bottom <= height - 8);
      assert(bottom <= top - 6 || y >= anchor.bottom + 6);
      assert(parseFloat(menu.style.maxHeight) > 0);
    }
  }
});

test('the home banner uses decoded cover proportions and ignores stale image loads', () => {
  const run = libraryView();
  run(`
    const classes = new Set();
    const img = { classList: { toggle(name, on) { if (on) classes.add(name); else classes.delete(name); } } };
    const hero = { isConnected: true, _img: img, dataset: {},
      classList: { contains: name => name === 'hero', add() {} } };
    function loadCover(width, height) {
      img.naturalWidth = width;
      img.naturalHeight = height;
      applyArt(hero, { key: hero._key = width + 'x' + height, src: 'mock', source: 'poster' });
      img.onload();
      return classes.has('landscape');
    }
  `);
  assert(run('loadCover(1177, 792)'));
  run('const previousLoad = img.onload');
  assert(!run('loadCover(500, 750)'));
  run('img.naturalWidth = 1177; previousLoad()');
  assert(!run('classes.has("landscape")'));
  assert(!run('loadCover(600, 600)'));
  assert(run('loadCover(1920, 1080)'));
});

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

test('banner mixes latest arrivals, ratings and favorites without resuming or repeating a title', () => {
  const run = libraryView({document:{addEventListener(){}, getElementById:()=>({value:''})}});
  run(`const now = 1700000000000;
    categories = [{id:'films'}, {id:'private',showOnHome:false}];
    items = ['old','great','latest','liked','watch','done','hidden','offline','cloud','disliked',
      'other','other-copy','watch-copy','late-copy'].map(path=>({
        path, title:path, mediaKey:path.split('-')[0], category:'films', addedAt:now-45*86400000,
      }));
    const file = path => items.find(f=>f.path===path);
    file('latest').addedAt=now-200;
    file('hidden').category='private';
    file('offline').offline=true;
    file('cloud').icloud=true;
    for (const name of ['hidden','offline','cloud','disliked','watch-copy']) file(name).addedAt=now;
    file('late-copy').mediaKey='done';
    likes.add('liked');
    meta.great={rating:9.2};
    meta.old={rating:7.9};
    watch.watch={duration:600,position:220,updatedAt:1};
    watch.done={completed:true};
    watch.disliked={dismissed:true};
    buildGroups();
    const snapshot = () => bannerPicks(visibleCards(),watching().map(x=>x.target),now);
    const titles = () => snapshot().map(s=>s.file.mediaKey).join();
  `);
  assert.equal(run('snapshot().length'), 5);
  assert.equal(run('titles().split(",").slice(0,3).join()'), 'latest,great,liked');
  assert.equal(run('snapshot().slice(0,3).map(s=>s.reason).join()'), '最近添加,高分未看,收藏未看');
  assert.equal(run('titles().split(",").sort().join()'), 'great,latest,liked,old,other');
  assert.equal(run('titles()'), run('titles()'));
  assert.equal(run('watch.watch.position'), 220);
});

test('banner shares one slot across local and cloud matches, including ranked, watched and fallback picks', () => {
  const run = libraryView({document:{addEventListener(){}, getElementById:()=>({value:''})}});
  run(`const now = 1700000000000;
    items = ['local','quark://copy','new','extra','fourth','fifth'].map((path,i)=>({
      path,mediaKey:'key'+i,title:'Film '+i,kind:'films',addedAt:now-i*100
    }));
    meta.key0={type:'movie',id:42,title:'夜航',year:'2025',rating:9};
    meta.key1={type:'movie',id:42,title:'Night Crossing',year:'2025',rating:9};
    likes.add('quark://copy');
    buildGroups();
    const picks = (resume=[])=>bannerPicks(items,resume,now).map(p=>p.file.path).join();
  `);
  assert.equal(run('picks()'), 'local,new,extra,fourth,fifth');
  assert.equal(run('picks([items[1]])'), 'new,extra,fourth,fifth');
  assert.equal(run('watch[items[1].path]={completed:true};picks()'), 'new,extra,fourth,fifth');
  assert.equal(run('watch[items[1].path]={dismissed:true};picks()'), 'new,extra,fourth,fifth');
  assert.equal(run('bannerPicks([], [items[1],items[0]],now).map(p=>p.file.path).join()'), 'quark://copy');
  assert.equal(run('watch={local:{completed:true},"quark://copy":{completed:true}};bannerPicks(items.slice(0,2),[],now).length'), 1);
  assert.equal(run('items.length'), 6);
  assert(run('likes.has("quark://copy")'));
});

test('banner matches normalized display titles and keeps remakes, different media types and untitled files', () => {
  const run = libraryView();
  run(`items = ['one','copy','remake','show','missing1','missing2'].map(path=>({path,mediaKey:path,year:'2024'}));
    items[2].year='1980';
    items[3].kind='series';
    meta.one={type:'movie',id:77,title:'Night Sky'};
    manualMeta.copy={title:'  ＮＩＧＨＴ  sky '};
    items[2].title='Night Sky';
    meta.show={type:'tv',id:77,title:'Night Sky'};
    buildGroups();`);
  assert.equal(run('bannerPicks([],items).map(x=>x.file.path).join()'),'one,remake,show,missing1,missing2');
});

test('banner ranks a series by the newest visible episode but plays the first, falling back to resume only when needed', () => {
  const run = libraryView({document:{addEventListener(){}, getElementById:()=>({value:''})}});
  run(`const now=1700000000000;
    categories=[{id:'private',showOnHome:false}];
    items=[{path:'episode1',mediaKey:'show',episodeNumber:1,addedAt:1},
      {path:'episode2',mediaKey:'show',episodeNumber:2,addedAt:now-100},
      {path:'private',mediaKey:'show',episodeNumber:3,addedAt:now,category:'private'},
      {path:'other',mediaKey:'other',episodeNumber:1,addedAt:now-120}].map(f=>({...f,kind:'series'}));
    buildGroups();
    const first = ()=>bannerPicks(visibleCards(),watching().map(x=>x.target),now)[0];
  `);
  assert.equal(run('first().file.path'), 'episode1');
  assert.equal(run('first().reason'), '最近添加');
  assert.equal(run('items[1].addedAt=1; first().file.path'), 'other');
  run('watch.episode1={completed:true,updatedAt:1}; watch.other={completed:true,updatedAt:2}');
  assert.equal(run('first().file.path'), 'episode2');
  assert(!run('first().reason'));
  assert.equal(run('bannerPicks([],[]).length'), 0);
});

test('banner prefers dark colors and caps bright-only covers without brightening shadows', () => {
  const run = libraryView();
  run(`const sample = (...colors) => {
    const data = colors.flatMap(([count,...rgb])=>Array(count).fill([...rgb,255]).flat());
    document.createElement = () => ({getContext:()=>({drawImage(){},getImageData:()=>({data})})});
    const {r,g,b}=artworkTint({});
    return [r,g,b].join();
  }`);
  assert.equal(run('sample([100,0,0,0],[210,255,203,39],[74,25,54,87])'),'25,54,87');
  assert.equal(run('sample([380,250,225,55],[4,20,48,84])'), '89,80,20');
  assert.equal(run('sample([384,31,78,255])'), '16,40,132');
  assert.equal(run('sample([320,245,245,245],[64,5,4,9])'), ',,');
});

test('banner samples artwork once and clears neutral and unreadable hues', () => {
  const run = libraryView();
  run(`let samples = 0, current;
    const media = {parentElement:{style:{setProperty(k,v){current=v}, removeProperty(){current=null}}}};
    artworkTint = () => { samples++; return {r:60,g:105,b:235} };
    const art = {};
    setHeroTint(media,art);
    setHeroTint(media,art);`);
  assert.equal(run('current'), 'rgb(60,105,235)');
  assert.equal(run('samples'), 1);
  assert.equal(run('setHeroTint(media,{tint:{}}); current'), null);
  run('setHeroTint(media,art); artworkTint=()=>{throw Error("unreadable")}; setHeroTint(media,{})');
  assert.equal(run('current'), null);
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
  assert.equal(run('focusList.map(uid).sort().join()'), 'local,matched,movie');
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
  assert.match(page, /<h3 id="auto-next-title">智能追剧<\/h3>\s*<label class="launch-row" for="auto-next">/);
  assert.match(page, /id="auto-next" aria-labelledby="auto-next-title" aria-describedby="auto-next-note" checked/);
  assert.match(page, /<span id="auto-next-note">[^<]*10 秒[^<]*取消[^<]*<\/span>\s*<\/label>/);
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
  const intervals = new Map(), requests = [];
  let timerId = 0;
  const status = { url: '/Demo/Show.S01E01.mp4', paused: false };
  let time = 0;
  const next = '/Demo/Show.S01E02.mp4';
  const iina = {
    http: { get: async url => { requests.push(url); } },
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
    setInterval(fn, ms) { intervals.set(++timerId, { fn, ms }); return timerId; },
    clearInterval(id) { intervals.delete(id); },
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
  return { calls, hooks, listener, overlay, sent, status, tick, result, lookup, next, queue, seeks,
    mpv: iina.mpv, http: iina.http, intervals, requests };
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

function sourceFixture(files, storage = {}) {
  const hub = setup({ '@data/access.json': '{"apiKey":"regular-key"}',
    '@data/cinema-prefs.json': '{"frames":false}', ...storage });
  // Run the serial lookup queue on a virtual clock, including Retry-After.
  hub.run(`const sourceWaits = [], realWaitForSource = waitForSource;
    let sourceTime = Date.now();
    Date.now = () => sourceTime;
    waitForSource = async ms => { sourceWaits.push(ms); sourceTime += ms; };`);
  const { iina } = hub;
  const urls = [];
  iina.http.get = async url => { urls.push(url); return { statusCode: 404 }; };
  iina.http.download = async (url, dest) => { urls.push(url); hub.storage[dest] = true; };
  iina.file.handle = () => ({ readToEnd: () => [255,216,...Array(24).fill(0)], close() {} });
  iina.utils.chooseFile = async () => '/Private';
  iina.utils.exec = async () => ({ status: 0, stdout: files.join('\0') + '\0' });
  return { ...hub, urls };
}

test('the installed plugin includes ID matching without enabling it for existing folders', async () => {
  const { run, handlers, urls, events } = sourceFixture(['/Private/ABC-123.mp4'], {
    '@data/catalog.json': JSON.stringify({ roots: ['/Private'] }),
    '@data/access.json': '{}',
  });
  await handlers.ready();
  const state = events.filter(([name]) => name === 'library').at(-1)[1];
  assert.equal(state.sources.adultMatching, false);
  assert.equal(state.sources.provider, 'jp');
  assert.equal(run('providers.get("jp").label'), 'R18.dev');
  assert.equal(state.sources.options, undefined);
  assert.deepEqual(state.sources.folders, {});
  assert.equal(state.items[0].sourceId, undefined);
  assert.equal(run('providers.get("jp").identify("ABC-123")'), 'ABC-123');
  await handlers['source-match']({ folder: '/Private', codes: ['ABC-123'] });
  assert.deepEqual(urls, []);
});

test('Add Folder appends independent adult folders and repeated picks do not duplicate a rule', async () => {
  const { handlers, storage, urls, iina } = sourceFixture([]);
  await handlers['adult-matching']({ on: true });
  for (const dir of ['/Media/A', '/Media/B', '/Media/B']) {
    iina.utils.chooseFile = async () => dir;
    await handlers['source-folder']();
  }
  const saved = JSON.parse(storage['@data/catalog.json']);
  assert.deepEqual(saved.sources, { '/Media/A': 'jp', '/Media/B': 'jp' });
  assert.deepEqual(saved.roots, ['/Media/A', '/Media/B']);
  assert.deepEqual(urls, []);
});

test('local NFO and unknown sources stay offline with the built-in online provider present', async () => {
  const path = '/Private/Local.mp4', nfo = '/Private/Local.nfo';
  const { handlers, run, events, urls, storage } = sourceFixture([path, nfo, '/Private/image.jpg'], {
    [nfo]: '<?xml version="1.0"?><movie><title>A &amp; B</title><premiered>2025-02-03</premiered>' +
      '<plot><![CDATA[Sample <text>]]></plot><genre>Drama</genre><actor><name>Example</name><role>Guest</role></actor>' +
      '<thumb aspect="poster">image.jpg</thumb></movie>',
    '/Private/image.jpg': true,
  });
  await handlers['source-folder']({ id: 'nfo' });
  const key = run('items[0].mediaKey');
  const value = run('displayMeta()[items[0].mediaKey]');
  assert.equal(value.title, 'A & B');
  assert.equal(value.year, '2025');
  assert.equal(value.overview, 'Sample <text>');
  assert.equal(value.cast[0].role, 'Guest');
  assert(value.aliases.includes('Example'));
  assert(!events.find(([k]) => k === 'library')[1].items[0].sidecar);
  await handlers['cinema-art']({ path, mode: 'poster', id: 1 });
  assert.match(events.at(-1)[1].src, /^data:image\/jpeg;base64,/);
  await handlers['save-local-meta']({ path, mediaKey: key, title: 'Curated' });
  await run('resolveCard(items[0].path, 1000, card => post("test", card), () => true)');
  assert.equal(events.at(-1)[1].title, 'Curated');
  assert.equal(events.at(-1)[1].cast[0].name, 'Example');
  await handlers.enrich();
  await handlers['search-candidates']({ path, request: 1, query: 'PRIVATE' });
  await handlers['apply-candidate']({ path, id: 1 });
  assert.equal(run("outsideFile('/Private/NotIndexed.mp4')"), null);
  assert.deepEqual(urls, []);
  const catalog = JSON.parse(storage['@data/catalog.json']);
  catalog.sources['/Private'] = 'unavailable';
  storage['@data/catalog.json'] = JSON.stringify(catalog);
  const next = sourceFixture([path, nfo], storage);
  await next.handlers.ready();
  await next.handlers.scan();
  await next.handlers['source-match']({ folder: '/Private', codes: ['ABC-123'] });
  assert.equal(next.run('manualMeta[items[0].mediaKey].title'), 'Curated');
  assert.equal(next.run('sourceCode(items[0])'), '');
  assert.deepEqual(next.urls, []);
});

test('NFO rejects entity declarations, malformed XML, remote artwork and ambiguous directory defaults', async () => {
  const { handlers, run, urls } = sourceFixture(['/Private/a.mp4', '/Private/b.mp4', '/Private/movie.nfo',
    '/Private/poster.jpg', '/Private/Solo/one.mp4', '/Private/Solo/movie.NFO', '/Private/Solo/poster.jpg'],
    { '/Private/movie.nfo': '<movie><title>Ambiguous</title></movie>',
      '/Private/Solo/movie.NFO': '<movie><title>Single</title></movie>' });
  const parse = xml => run('parseMovieNFO(' + JSON.stringify(xml) + ')');
  for (const xml of ['<!DOCTYPE movie><movie/>', '<movie><title>x</movie>', '<html/>', '<movie/><movie/>'])
    assert.equal(parse(xml), null);
  for (const name of ['/tmp/key.jpg', '../private.jpg', 'https://bad.invalid/a.jpg', '..&#47;x.jpg'])
    assert.equal(parse('<movie><thumb>' + name + '</thumb></movie>').poster, '');
  await handlers['source-folder']({ id: 'nfo' });
  assert.equal(run('items.filter(f=>f.sidecar).length'), 1);
  assert.equal(run('items.find(f=>f.sidecar).sidecar.poster'), 'poster.jpg');
  assert.equal(run('items.find(f=>f.sidecar).sidecar.title'), 'Single');
  assert.deepEqual(urls, []);
});

test('refresh and offline ID review both filter exclusions, placeholders, nested sources and ambiguous filenames', async () => {
  const folder = '/Private';
  const files = ['Personal ABC-123.mkv', 'ABC-123.mp4', 'ＡＢＣ＿４５６.mp4', 'IMG_1234.mp4', 'holiday2025.mov',
    'Name.S02E03.mp4', 'ABC-001 DEF-002.mp4', 'Nested/DEF-333.mkv', '.ZZZ-888.mp4.icloud', 'Hidden/DEF-999.mp4'];
  const { handlers, run, urls, iina, events } = sourceFixture(files.map(s => folder + '/' + s), {
    '@data/cinema-excluded-folders.json': '["/Private/Hidden"]',
  });
  await handlers['adult-matching']({ on: true });
  await handlers['source-folder']();
  iina.utils.chooseFile = async () => folder + '/Nested';
  await handlers['source-folder']({ id: 'nfo' });
  await handlers.scan();
  assert.deepEqual(urls.splice(0).sort(), ['ABC-123', 'ABC-456'].map(code =>
    'https://r18.dev/videos/vod/movies/detail/-/dvd_id=' + code + '/json'));
  await handlers['source-review']({ folder });
  assert.deepEqual(events.at(-1)[1].codes.sort(), ['ABC-123', 'ABC-456']);
  assert.deepEqual(urls, []);
  await handlers['source-match']({ folder, codes: ['ABC-123', 'DEF-333', 'XYZ-999', '/Private/file'] });
  assert.deepEqual(urls, ['https://r18.dev/videos/vod/movies/detail/-/dvd_id=ABC-123/json']);
  assert.equal(run('items.every(f => f.kind === "films")'), true);
});

test('a complete NFO and local poster need no online lookup even with the switch on', async () => {
  const folder = '/Private', stem = folder + '/ABC-123';
  const files = [stem + '.mp4', stem + '.nfo', stem + '-poster.jpg'];
  const { handlers, run, events, urls } = sourceFixture(files, {
    [files[1]]: '<movie><title>Local</title><actor><name>Local cast</name></actor></movie>',
    [files[2]]: true,
  });
  await handlers['adult-matching']({ on: true });
  await handlers['source-folder']();
  await handlers['source-review']({ folder });
  assert.deepEqual(events.at(-1)[1].codes, []);
  await handlers['source-match']({ folder, codes: ['ABC-123'] });
  assert.deepEqual(urls, []);
  assert.equal(run('sourceRecord(items[0]).cast[0].name'), 'Local cast');
  assert(run('sourceArtwork(items[0]).src'));
});

test('two-step API matches only the reviewed ID, merges NFO first and caches approved covers', async () => {
  const folder = '/Private', path = folder + '/Personal [ABC-123].mp4', nfo = path.replace('.mp4', '.nfo');
  const { handlers, run, iina, urls, storage } = sourceFixture([path, nfo], {
    [nfo]: '<movie><title>Local title</title><thumb>https://untrusted.invalid/x.jpg</thumb></movie>',
    '@data/progress.json': JSON.stringify({ [path]: { position: 40, duration: 120 } }),
  });
  iina.http.get = async url => {
    urls.push(url);
    if (url.includes('dvd_id=')) return { statusCode: 200, data: { content_id: 'abc00123' } };
    return { statusCode: 200, data: JSON.stringify({ dvd_id: 'abc-123', title_ja: 'Remote',
      actresses: [{ name_kanji: 'Actor' }], jacket_full_url: 'https://pics.dmm.co.jp/mock/abc00123.jpg' }) };
  };
  await handlers['adult-matching']({ on: true });
  await handlers['source-folder']();
  await handlers['cinema-like']({ path, liked: true });
  await handlers['source-match']({ folder, codes: ['ABC-123'] });
  assert.deepEqual(urls, [
    'https://r18.dev/videos/vod/movies/detail/-/dvd_id=ABC-123/json',
    'https://r18.dev/videos/vod/movies/detail/-/combined=abc00123/json',
    'https://pics.dmm.co.jp/mock/abc00123.jpg',
  ]);
  assert.equal(run('sourceRecord(items[0]).title'), 'Local title');
  assert.equal(run('sourceRecord(items[0]).cast[0].name'), 'Actor');
  assert.equal(run('watchState[items[0].path].position'), 40);
  assert(run('cinemaLikes.has(items[0].path)'));
  const next = sourceFixture([path, nfo], storage);
  assert(next.run('sourceArtwork(items[0]).src'));
  await next.handlers.ready();
  await next.handlers.scan();
  assert.deepEqual(next.urls, []);
  await next.handlers['source-review']({ folder });
  assert.deepEqual(next.events.at(-1)[1], { folder, codes: [], cached: ['ABC-123'] });
  await next.handlers['source-match']({ folder, codes: ['ABC-123'] });
  assert.deepEqual(next.urls, []);
  await next.handlers['source-match']({ folder, codes: ['ABC-123'], includeCached: true });
  assert.deepEqual(next.urls, [urls[0]]);
  assert.equal(next.run('sourceRecord(items[0]).cast[0].name'), 'Actor');
});

test('the adult switch defaults off, persists and keeps opted-in folders separate from TMDB', async () => {
  const folder = '/Private', path = folder + '/ABC-123.mp4';
  const files = [path, folder + '/ABC-123.nfo'];
  const { handlers, storage, events, urls, run } = sourceFixture(files, {
    '@data/catalog.json': JSON.stringify({ roots: [folder], sources: { [folder]: 'jp' } }),
    [files[1]]: '<movie><title>Local</title></movie>',
  });
  await handlers.ready();
  await handlers.enrich();
  await handlers['source-review']({ folder });
  await handlers['source-match']({ folder, codes: ['ABC-123'] });
  assert.equal(events.some(([k]) => k === 'source-review'), false);
  assert.equal(run('sourceRecord(items[0]).title'), 'Local');
  assert.deepEqual(urls, []);
  await handlers['adult-matching']({ on: true });
  const next = sourceFixture(files, storage);
  await next.handlers.ready();
  assert.deepEqual(next.urls.splice(0), ['https://r18.dev/videos/vod/movies/detail/-/dvd_id=ABC-123/json']);
  await next.handlers['source-review']({ folder });
  assert.deepEqual(next.events.at(-1)[1].codes, ['ABC-123']);
  await next.handlers['adult-matching']({ on: false });
  await next.handlers['source-match']({ folder, codes: ['ABC-123'] });
  await next.handlers.scan();
  await next.handlers.enrich();
  const state = JSON.parse(next.storage['@data/catalog.json']);
  assert.equal(state.adultMatching, false);
  assert.equal(state.sources[folder], 'jp');
  assert.deepEqual(next.urls, []);
});

function automaticSourceFixture(files, storage = {}) {
  return sourceFixture(files, {
    '@data/access.json': '{}',
    '@data/catalog.json': JSON.stringify({ roots: ['/Media'], adultMatching: true,
      sources: { '/Media/A': 'jp', '/Media/B': 'jp', '/Media/A/Local': 'nfo' } }),
    ...storage,
  });
}

test('manual review rescans only the selected rule, reads new sidecars and presents new IDs first', async () => {
  const folder = '/Media/A', files = ['/Media/A/ABC-123.mp4', '/Media/A/OLD-234.mp4',
    '/Media/B/DEF-456.mkv', '/Media/A/Local/XYZ-345.mp4', '/Media/Other.mov'];
  const hub = automaticSourceFixture(files, { '@data/cinema-excluded-folders.json': '["/Media/A/Hidden"]' });
  const { handlers, run, events, urls, iina, storage } = hub;
  await run('scan()');
  const find = iina.utils.exec, calls = [];
  iina.utils.exec = async (cmd, args) => { calls.push([...args]); return find(cmd, args); };
  files.splice(1);
  files.push('/Media/A/New/ZZZ-789.mkv', '/Media/A/Hidden/BAD-222.mp4', '/Media/A/Local/DEF-333.mp4',
    '/Media/A/NEW-555.mp4', '/Media/A/NEW-555.nfo', '/Media/A/NEW-555.jpg');
  storage['/Media/A/NEW-555.nfo'] = '<movie><title>Local</title><actor><name>Cast</name></actor></movie>';
  events.length = 0;
  await handlers['source-review']({ folder });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], folder);
  assert(calls[0].includes('/Media/A/Hidden') && calls[0].includes('/Media/A/Local'));
  assert.deepEqual(events[0][1].folderStep, { folder, scanning: true });
  assert.deepEqual(events.at(-1), ['source-review', { folder, codes: ['ZZZ-789', 'ABC-123'], cached: [] }]);
  assert.deepEqual(urls, []);
  assert(run('items.every(f => f.root === "/Media")'));
  assert(run('items.find(f => f.path.endsWith("NEW-555.mp4")).sidecar.title === "Local"'));
  const expected = ['/Media/A/ABC-123.mp4', '/Media/A/Local/XYZ-345.mp4', '/Media/A/NEW-555.mp4',
    '/Media/A/New/ZZZ-789.mkv', '/Media/B/DEF-456.mkv', '/Media/Other.mov'];
  assert.deepEqual(JSON.parse(storage['@data/library-index.json']).items.map(f => f.path).sort(), expected);
  await handlers['source-match']({ folder, codes: ['ZZZ-789', 'OLD-234', 'DEF-456', 'ABC-123'] });
  assert.deepEqual(urls, ['ZZZ-789', 'ABC-123'].map(code =>
    'https://r18.dev/videos/vod/movies/detail/-/dvd_id=' + code + '/json'));
});

test('manual review finds the first video in an initially empty library and clears its warning', async () => {
  const files = [];
  const { run, handlers, events, urls } = automaticSourceFixture(files);
  await run('scan()');
  assert(run('errors.length === 1'));
  files.push('/Media/B/FIL-987.mp4');
  await handlers['source-review']({ folder: '/Media/B' });
  assert(run('errors.length === 0 && items.length === 1'));
  assert.deepEqual(events.at(-1)[1].codes, ['FIL-987']);
  assert.deepEqual(urls, []);
});

test('an incomplete or cancelled manual scan keeps the last inventory without offering stale IDs', async () => {
  const folder = '/Media/A';
  const { run, handlers, iina, events, urls, storage } = automaticSourceFixture(['/Media/A/ABC-123.mp4']);
  await run('scan()');
  const snapshot = storage['@data/library-index.json'];
  for (const action of ['partial', 'throw', 'cancel']) {
    events.length = 0;
    iina.utils.exec = async () => {
      if (action === 'throw') throw Error('offline');
      if (action === 'cancel') {
        await handlers['adult-matching']({ on: false });
        await handlers['adult-matching']({ on: true });
      }
      return { status: action === 'partial' ? 1 : 0, stdout: '/Media/A/DEF-456.mp4\0' };
    };
    await handlers['source-review']({ folder });
    assert.equal(storage['@data/library-index.json'], snapshot);
    assert(run('!sourceStep && items.length === 1 && items[0].path === "/Media/A/ABC-123.mp4"'));
    assert(!events.some(([k]) => k === 'source-review'));
    assert.equal(events.some(([k, v]) => k === 'source-result' && v.folder === folder && v.scanFailed),
      action !== 'cancel');
    assert.deepEqual(urls, []);
  }
});

test('manual lookups keep progress and partial failures with the folder even during library updates', async () => {
  const folder = '/Media/B', codes = ['ABC-123', 'DEF-456'];
  const { handlers, run, events, iina } = automaticSourceFixture(codes.map(code => folder + '/' + code + '.mp4'));
  await run('scan()');
  events.length = 0;
  iina.http.get = async url => {
    run('send()');
    if (url.includes('DEF-456')) throw Error('offline');
    return { statusCode: 200, data: { content_id: 'abc00123', dvd_id: 'ABC-123', title_en: 'Example' } };
  };
  await handlers['source-review']({ folder });
  await handlers['source-match']({ folder, codes });
  const updates = events.filter(([k]) => k === 'progress' || k === 'library').map(([, v]) => v);
  assert(updates.every(p => !p.busy && !p.refreshing && !p.loadingMeta && !p.metaStep && !p.metaProgress));
  assert.deepEqual(updates.filter(p => p.folderStep && !p.items).map(p => p.folderStep),
    [{ folder, scanning: true }, { folder, current: 1, total: 2 }, { folder, current: 2, total: 2 }]);
  assert(updates.some(p => p.items && p.folderStep?.folder === folder));
  assert(!updates.at(-1).folderStep);
  assert(!events.some(([k]) => k === 'source-note'));
  assert.deepEqual(events.at(-1), ['source-result', { folder, total: 2, groups: {
    matched: ['ABC-123'], missed: [], limited: [], failed: ['DEF-456'], unattempted: [],
  } }]);
});

test('startup checks the live inventory without a TMDB key, de-duplicates IDs and refresh finds new files', async () => {
  const files = ['/Media/A/Secret ABC-123.mp4', '/Media/B/ABC-123.mkv', '/Media/B/IMG_1234.mp4',
    '/Media/A/Local/NOX-111.mp4', '/Media/A/.TMP-456.mp4.icloud', '/Media/Normal/XYZ-999.mp4'];
  const { handlers, run, iina, events, urls, storage } = automaticSourceFixture(files);
  iina.http.get = async url => {
    urls.push(url);
    if (url.includes('dvd_id=')) return { statusCode: 200, data: { content_id: 'abc00123' } };
    return { statusCode: 200, data: { dvd_id: 'ABC-123', title_en: 'Found', actresses: [{ name_romaji: 'Cast' }],
      jacket_full_url: 'https://pics.dmm.co.jp/mock/abc00123.jpg' } };
  };
  await handlers.ready();
  assert.deepEqual(urls.splice(0), [
    'https://r18.dev/videos/vod/movies/detail/-/dvd_id=ABC-123/json',
    'https://r18.dev/videos/vod/movies/detail/-/combined=abc00123/json',
    'https://pics.dmm.co.jp/mock/abc00123.jpg',
  ]);
  assert.equal(run('items.filter(f => f.sourceId && sourceRecord(f).title === "Found").length'), 2);
  assert.equal(events.some(([k]) => k === 'source-review'), false);
  files.push('/Media/B/Another DEF-456.mkv');
  iina.http.get = async url => { urls.push(url); return { statusCode: 404 }; };
  events.length = 0;
  await handlers.scan();
  assert.deepEqual(urls.splice(0), ['https://r18.dev/videos/vod/movies/detail/-/dvd_id=DEF-456/json']);
  const steps = events.filter(([k]) => k === 'progress').map(([, v]) => v);
  assert(steps.some(p => p.refreshing && p.loadingMeta && p.metaStep?.total === 1));
  assert(steps.every(p => !p.folderStep));
  assert(!steps.at(-1).refreshing && !steps.at(-1).loadingMeta);
  delete storage[run('sourceCover("jp:ABC-123")')];
  await handlers.ready();
  assert.deepEqual(urls, ['https://r18.dev/videos/vod/movies/detail/-/dvd_id=ABC-123/json']);
});

test('startup honors the 14-day miss cache, refresh retries misses and outages do not become misses', async () => {
  const files = ['/Media/A/ABC-123.mp4'];
  const first = automaticSourceFixture(files);
  await first.handlers.ready();
  assert.equal(first.urls.length, 1);
  const warm = automaticSourceFixture(files, first.storage);
  await warm.handlers.ready();
  assert.deepEqual(warm.urls, []);
  await warm.handlers.scan();
  assert.deepEqual(warm.urls, first.urls);
  warm.run('sourceCache["jp:ABC-123"].missedAt -= 14 * day');
  await warm.handlers.ready();
  assert.equal(warm.urls.length, 2);
  const outage = automaticSourceFixture(files);
  outage.iina.http.get = async () => ({ statusCode: 503 });
  await outage.handlers.ready();
  assert.equal(outage.storage['@data/provider-titles.json'], undefined);
  const recovered = automaticSourceFixture(files, outage.storage);
  await recovered.handlers.ready();
  assert.deepEqual(recovered.urls, first.urls);
});

test('offline drives, disabled matching and stale snapshots do not authorize automatic lookups', async () => {
  const files = ['/Media/A/ABC-123.mp4'];
  const { run, handlers, storage } = automaticSourceFixture(files);
  await run('scan()');
  const offline = automaticSourceFixture(files, storage);
  offline.iina.utils.exec = async () => ({ status: 1, stdout: '' });
  await offline.handlers.ready();
  await offline.handlers.scan();
  assert.equal(offline.run('items.length'), 1);
  assert.deepEqual(offline.urls, []);
  const changed = automaticSourceFixture(['/Media/Normal/new.mp4'], storage);
  await changed.handlers.ready();
  assert.deepEqual(changed.urls, []);
  await handlers['adult-matching']({ on: false });
  const disabled = automaticSourceFixture(files, storage);
  await disabled.handlers.ready();
  await disabled.handlers.scan();
  assert.deepEqual(disabled.urls, []);
});

test('automatic matching is cancelled if the switch changes during a scan or a pending request', async () => {
  const files = ['/Media/A/ABC-123.mp4', '/Media/A/ABC-456.mp4'];
  const { iina, handlers, urls, storage } = automaticSourceFixture(files);
  const scan = iina.utils.exec;
  const toggle = async () => {
    await handlers['adult-matching']({ on: false });
    await handlers['adult-matching']({ on: true });
  };
  iina.utils.exec = async (...args) => { await toggle(); return scan(...args); };
  await handlers.ready();
  assert.deepEqual(urls, []);
  iina.utils.exec = scan;
  iina.http.get = async url => {
    urls.push(url);
    await toggle();
    return { statusCode: 200, data: { content_id: 'abc00123' } };
  };
  await handlers.scan();
  assert.equal(urls.length, 1);
  assert.equal(storage['@data/provider-titles.json'], undefined);
});

test('a full batch of prior misses cannot crowd out new IDs on refresh', async () => {
  const files = Array.from({ length: 160 }, (_, i) => '/Media/A/ABC-' + (100 + i) + '.mp4');
  const { handlers, urls } = automaticSourceFixture(files);
  await handlers.ready();
  assert.equal(urls.splice(0).length, 160);
  files.push('/Media/B/ZZZ-999.mp4');
  await handlers.scan();
  assert.equal(urls.length, 160);
  assert.match(urls[0], /dvd_id=ZZZ-999/);
});

test('the adult switch cancels stale folder picks and fails closed on a write error', async () => {
  const { handlers, iina, run, urls } = sourceFixture(['/Private/ABC-123.mp4']);
  let picks = 0;
  iina.utils.chooseFile = async () => {
    picks++;
    await handlers['adult-matching']({ on: false });
    await handlers['adult-matching']({ on: true });
    return '/Private';
  };
  await handlers['source-folder']();
  assert.equal(picks, 0);
  await handlers['adult-matching']({ on: true });
  await handlers['source-folder']();
  assert.equal(picks, 1);
  assert.equal(run('sourceFolders["/Private"]'), undefined);
  await handlers['adult-matching']({ on: false });
  iina.file.write = () => { throw Error('Disk full'); };
  await handlers['adult-matching']({ on: true });
  assert.equal(run('adultMatching'), false);
  assert.deepEqual(urls, []);
});

test('switching off and back on during lookup cancels the rest of the batch and discards late responses', async () => {
  const folder = '/Private';
  for (const stopAt of [1, 2, 3]) {
    const { handlers, run, urls, iina, storage } = sourceFixture(['/Private/ABC-123.mp4', '/Private/ABC-456.mp4']);
    await handlers['adult-matching']({ on: true });
    await handlers['source-folder']();
    const step = async url => {
      urls.push(url);
      if (urls.length === stopAt) {
        await handlers['adult-matching']({ on: false });
        await handlers['adult-matching']({ on: true });
      }
    };
    iina.http.get = async url => {
      await step(url);
      return { statusCode: 200, data: { content_id: 'abc00123', dvd_id: 'ABC-123', title_ja: 'Late',
        jacket_full_url: 'https://pics.dmm.co.jp/mock/abc00123.jpg' } };
    };
    iina.http.download = async (url, file) => { await step(url); storage[file] = true; };
    await handlers['source-match']({ folder, codes: ['ABC-123', 'ABC-456'] });
    assert.equal(urls.length, stopAt);
    assert.equal(run('sourceSettings().busy'), false);
    assert.equal(run('sourceRecord(items[0]).title'), 'ABC-123');
    assert.equal(storage[run('sourceCover("jp:ABC-123")')], undefined);
    assert.equal(storage['@data/provider-titles.json'], undefined);
  }
});

test('R18.dev rejects conflicting IDs, foreign images and does not send lookup errors to the page', async () => {
  const folder = '/Private', path = folder + '/Confidential ABC-123.mp4';
  const { handlers, iina, events, run, urls } = sourceFixture([path]);
  await handlers['adult-matching']({ on: true });
  await handlers['source-folder']();
  const item = { dvd_id: 'XYZ-555', content_id: 'abc00123', title_ja: 'Example',
    actresses: [{ name_kanji: 'Actor' }], jacket_full_url: 'https://example.org/img.jpg' };
  let error = false;
  iina.http.get = async url => {
    urls.push(url);
    if (error) throw Error(url);
    return { statusCode: 200, data: url.includes('dvd_id=') ? { content_id: 'abc00123' } : item };
  };
  const lookup = () => handlers['source-match']({ folder, codes: ['ABC-123'] });
  await lookup();
  assert.equal(run('sourceRecord(items[0]).title'), 'ABC-123');
  item.dvd_id = 'ABC-123';
  await lookup();
  assert.equal(run('sourceRecord(items[0]).cast[0].name'), 'Actor');
  error = true;
  await lookup();
  assert.equal(urls.length, 5);
  assert(urls.every(url => new URL(url).hostname === 'r18.dev'));
  assert.doesNotMatch(urls.join(' '), /Confidential|Private|\.mp4|example\.org/);
  assert.doesNotMatch(JSON.stringify(events), /dvd_id=|combined=/);
});

const r18Base = 'https://r18.dev/videos/vod/movies/detail/-/';
test('missing DVD IDs are verified by the two returned content IDs and jacket across series', async () => {
  const { run } = automaticSourceFixture([]);
  const provider = run('providers.get("jp")');
  const jacket = cid => 'https://pics.dmm.co.jp/digital/video/' + cid + '/' + cid + 'pl.jpg';
  for (const [code, cid] of [['ABC-042', 'abc00042'], ['DEF-1234', '1def01234'], ['OTHER-567', 'other567']]) {
    const entry = { content_id: cid, images: { jacket_image: { large: ' ', large2: jacket(cid) } } };
    const details = { content_id: cid, dvd_id: null, title_ja: 'Example', jacket_full_url: jacket(cid),
      actresses: [{ name_kanji: 'Actor' }] };
    const lookup = (first, second) => provider.lookup(code, (_, path) => path.includes('dvd_id=') ? first : second);
    for (const dvd_id of [undefined, null, '']) {
      const result = await lookup(entry, { ...details, dvd_id });
      assert.equal(result.title, 'Example');
      assert.equal(result.cast[0].name, 'Actor');
      assert.equal(result.cover, jacket(cid));
    }
    for (const change of [{ dvd_id: 'OTHER-999' }, { content_id: null }, { content_id: 'other999' },
      { jacket_full_url: jacket('other999') }, { jacket_full_url: jacket(cid).replace('pics.dmm.co.jp', 'example.org') }])
      assert.equal(await lookup(entry, { ...details, ...change }), null);
    for (const change of [{ dvd_id: 'OTHER-999' }, { maker_id: 45 }, { images: { jacket_image: { large: jacket('other999') } } }])
      assert.equal(await lookup({ ...entry, ...change }, details), null);
    assert.equal(await lookup({ ...entry, maker: { name: 'Studio A' } }, { ...details, maker_name_en: 'Studio B' }), null);
    assert.equal(await lookup({ ...entry, release_date: '2025-01-01' }, { ...details, release_date: '2026-01-01' }), null);
    for (const wrong of ['other999', 'abc0420', 'abc0042', 'zzz' + cid])
      assert.equal(await lookup({ content_id: wrong }, { ...details, content_id: wrong, jacket_full_url: jacket(wrong) }), null);
  }
});

test('startup retries previous unversioned misses once and leaves complete titles alone', async () => {
  const key = '@data/provider-titles.json';
  const files = ['/Media/A/ABC-123.mp4', '/Media/A/DEF-456.mp4'];
  const { handlers, urls, storage, run } = automaticSourceFixture(files, {
    [key]: JSON.stringify({ 'jp:ABC-123': { missedAt: Date.now() }, 'jp:DEF-456': {
      title: 'Saved', cast: [{ name: 'Actor' }], covered: true,
    } }),
  });
  storage[run('sourceCover("jp:DEF-456")')] = true;
  await handlers.ready();
  await handlers.ready();
  assert.deepEqual(urls, [r18Base + 'dvd_id=ABC-123/json']);
  assert.equal(JSON.parse(storage[key])['jp:DEF-456'].title, 'Saved');
});

test('lookups pace both stages and retry just the limited request, respecting both Retry-After forms', async () => {
  const { handlers, run, iina, events, urls } = automaticSourceFixture(['/Media/A/ABC-123.mp4']);
  run('sourceTime = 1700000000000');
  iina.http.get = async url => {
    urls.push(url);
    if (urls.length === 1) return { statusCode: 200, data: { content_id: 'abc123' } };
    if (urls.length === 2) throw { statusCode: 429, headers: { 'retry-after': '7' } };
    if (urls.length === 3) return { statusCode: '429', headers: { 'Retry-After': new Date(1700000021000).toUTCString() } };
    return { statusCode: 200, data: { dvd_id: 'ABC-123', title_en: 'Found' } };
  };
  await handlers.ready();
  assert.deepEqual(urls, [r18Base + 'dvd_id=ABC-123/json', ...Array(3).fill(r18Base + 'combined=abc123/json')]);
  assert.equal(run('sourceWaits.join()'), '1100,7000,12900');
  assert.deepEqual(events.filter(([, v]) => v?.metaStep?.retrySeconds).map(([, v]) => v.metaStep.retrySeconds), [7, 13]);
  assert.deepEqual(events.find(([name]) => name === 'source-result')[1].groups.matched, ['ABC-123']);
});

test('manual matching accounts for every ID on a sustained 429 and never caches an outage as a miss', async () => {
  const folder = '/Media/A', codes = ['AAA-100', 'BBB-200', 'CCC-300', 'DDD-400', 'EEE-500', 'FFF-600'];
  const { run, handlers, iina, storage, events, urls } = automaticSourceFixture(codes.map(id => folder + '/' + id + '.mp4'));
  await run('scan()');
  iina.http.get = async url => {
    urls.push(url);
    if (url.includes('AAA-100')) return { statusCode: 404 };
    if (url.includes('BBB-200')) throw Error('private error ' + url);
    if (url.includes('DDD-400')) throw { statusCode: 429 };
    return { statusCode: 200, data: { content_id: 'ccc300', dvd_id: 'CCC-300', title_en: 'Found' } };
  };
  await handlers['source-match']({ folder, codes });
  assert.equal(urls.length, 7);
  assert.equal(run('sourceWaits.slice(-2).join()'), '5000,10000');
  assert.deepEqual(events.at(-1), ['source-result', { folder, total: 6, groups: {
    matched: ['CCC-300'], missed: ['AAA-100'], failed: ['BBB-200'], limited: ['DDD-400'], unattempted: ['EEE-500', 'FFF-600'],
  } }]);
  assert.deepEqual(Object.keys(JSON.parse(storage['@data/provider-titles.json'])), ['jp:AAA-100', 'jp:CCC-300']);
  assert.doesNotMatch(JSON.stringify(events), /private error|dvd_id=|combined=/);
});

test('disabling matching interrupts a pending cooldown and never resumes that request', async () => {
  const { run, handlers, iina, urls, storage } = automaticSourceFixture(['/Media/A/ABC-123.mp4']);
  run('waitForSource = realWaitForSource');
  iina.http.get = async url => { urls.push(url); throw { statusCode: 429 }; };
  const pending = handlers.ready();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run('sourceStep.retrySeconds'), 5);
  await handlers['adult-matching']({ on: false });
  await handlers['adult-matching']({ on: true });
  await pending;
  assert(run('!sourceStep && !cancelSourceWait'));
  assert.equal(urls.length, 1);
  assert.equal(storage['@data/provider-titles.json'], undefined);
});

test('a long Retry-After releases the controls and prevents early retries in a new batch', async () => {
  const folder = '/Media/A', codes = ['ABC-123', 'DEF-456'];
  const { run, handlers, iina, urls, events } = automaticSourceFixture(codes.map(id => folder + '/' + id + '.mp4'));
  await run('scan()');
  iina.http.get = async url => {
    urls.push(url);
    return { statusCode: 429, headers: { 'Retry-After': '300' } };
  };
  await handlers['source-match']({ folder, codes });
  assert.deepEqual(events.at(-1)[1].groups.unattempted, ['DEF-456']);
  assert.deepEqual(events.at(-1)[1].groups.limited, ['ABC-123']);
  assert(run('!sourceStep'));
  await handlers['source-match']({ folder, codes });
  assert.equal(urls.length, 1);
  assert.equal(run('sourceWaits.length'), 0);
});

test('isolated failures do not stop later lookups, three consecutive failures leave the rest unattempted', async () => {
  const folder = '/Media/A', codes = Array.from({ length: 8 }, (_, n) => 'ABC-' + (100 + n));
  const { run, handlers, iina, events } = automaticSourceFixture(codes.map(id => folder + '/' + id + '.mp4'));
  await run('scan()');
  iina.http.get = async url => ({ statusCode: /ABC-10[13]/.test(url) ? 404 : 503 });
  await handlers['source-match']({ folder, codes });
  const { groups } = events.at(-1)[1];
  assert.deepEqual(groups.failed, [codes[0], codes[2], ...codes.slice(4, 7)]);
  assert.deepEqual(groups.missed, [codes[1], codes[3]]);
  assert.deepEqual(groups.unattempted, [codes[7]]);
});

const fallbackDetails = {
  dvd_id: null, content_id: '1nhdtc00042', maker_id: 40001, title_ja: 'Example',
  jacket_full_url: 'https://pics.dmm.co.jp/digital/video/1nhdtc00042/1nhdtc00042pl.jpg',
};

test('R18.dev uses one verified content ID after a returned or rejected 404 and reuses the result', async () => {
  const files = ['/Media/A/Private [nhdtc_042].mp4', '/Media/A/NHDTC-042.mkv'];
  for (const reject of [false, true]) {
    const { handlers, run, iina, urls, storage } = automaticSourceFixture(files);
    iina.http.get = async url => {
      urls.push(url);
      if (url.includes('dvd_id=')) {
        if (reject) throw { statusCode: 404 };
        return { statusCode: 404 };
      }
      return { statusCode: 200, data: JSON.stringify(fallbackDetails) };
    };
    await handlers.ready();
    assert.deepEqual(urls, [r18Base + 'dvd_id=NHDTC-042/json', r18Base + 'combined=1nhdtc00042/json',
      fallbackDetails.jacket_full_url]);
    assert(run('items.every(f => sourceRecord(f).title === "Example" && sourceArtwork(f).src)'));
    const cache = JSON.parse(storage['@data/provider-titles.json']);
    assert.deepEqual(Object.keys(cache), ['jp:NHDTC-042']);
    assert.equal(cache['jp:NHDTC-042'].covered, true);
    assert.deepEqual(cache['jp:NHDTC-042'].cast, []);
    const next = automaticSourceFixture(files, storage);
    await next.handlers.ready();
    assert.deepEqual(next.urls, []);
  }
});

test('R18.dev rejects inconsistent fallback details before downloading or replacing cached metadata', async () => {
  const folder = '/Media/A', codes = ['NHDTC-042'];
  const { handlers, iina, run, storage, urls } = automaticSourceFixture([folder + '/NHDTC-042.mp4'], {
    '@data/provider-titles.json': JSON.stringify({ 'jp:NHDTC-042': { title: 'Saved' } }),
  });
  await run('scan()');
  for (const change of [
    { content_id: '1nhdtc00043' }, { content_id: null }, { dvd_id: 'NHDTC-043' },
    { dvd_id: 'NHDTC-00042' }, { maker_id: 1 }, { maker_id: null },
    { jacket_full_url: fallbackDetails.jacket_full_url.replace('042pl', '043pl') },
    { jacket_full_url: fallbackDetails.jacket_full_url.replace('pics.dmm.co.jp', 'example.org') },
    { title_ja: '' },
  ]) {
    iina.http.get = async url => {
      urls.push(url);
      if (url.includes('dvd_id=')) throw { statusCode: 404 };
      return { statusCode: 200, data: { ...fallbackDetails, ...change } };
    };
    await handlers['source-match']({ folder, codes });
    assert.deepEqual(urls.splice(0), [r18Base + 'dvd_id=NHDTC-042/json', r18Base + 'combined=1nhdtc00042/json']);
    assert.equal(run('sourceRecord(items[0]).title'), 'Saved');
    assert.equal(JSON.parse(storage['@data/provider-titles.json'])['jp:NHDTC-042'].title, 'Saved');
  }
});

test('R18.dev does not guess on bad responses, competing IDs, unknown series or ambiguous digit widths', async () => {
  for (const response of [{ statusCode: 503 }, { statusCode: 429 }, Error('offline'),
    { statusCode: 200, data: 'null' }, { statusCode: 200, data: { dvd_id: 'OTHER-042', content_id: 'valid' } }]) {
    const { handlers, iina, urls, storage } = automaticSourceFixture(['/Media/A/NHDTC-042.mp4']);
    iina.http.get = async url => {
      urls.push(url);
      if (response instanceof Error || response.statusCode === 429) throw response;
      return response;
    };
    await handlers.ready();
    assert.deepEqual(urls, Array(response.statusCode === 429 ? 3 : 1).fill(r18Base + 'dvd_id=NHDTC-042/json'));
    if (response.statusCode !== 200) assert.equal(storage['@data/provider-titles.json'], undefined);
  }
  const codes = ['OTHER-042', 'NHDTC-0042', 'NHDTC-00042'];
  const { handlers, urls } = automaticSourceFixture(codes.map(code => '/Media/A/' + code + '.mp4'));
  await handlers.ready();
  assert.deepEqual(urls.sort(), codes.map(code => r18Base + 'dvd_id=' + code + '/json').sort());
});

test('adding a source preserves movie edits, uses a small pause snapshot and deletes temporary artwork', async () => {
  const path = '/Private/Sample 2021.mp4', cover = '/Private/Sample 2021.jpg';
  const { handlers, player, run, storage, urls } = sourceFixture([path, cover], { [cover]: true });
  await handlers['add-path']('/Private');
  await handlers['save-local-meta']({ path, title: 'Manual title' });
  await handlers['source-folder']({ id: 'nfo' });
  assert.equal(run('manualMeta[items[0].mediaKey].title'), 'Manual title');
  const id = 'examplecard0001', file = '@tmp/cinema-card-' + id + '.json';
  player['cinema-lookup']({ id, path, duration: 7200 });
  assert.equal(JSON.parse(storage[file]).card.title, 'Manual title');
  assert.doesNotMatch(storage[file], /Private|base64/);
  assert.match(storage[file + '.cover'], /^data:image\/jpeg;base64,/);
  player['cinema-clear']({ id });
  assert(!(file in storage) && !(file + '.cover' in storage));
  assert.deepEqual(urls, []);
});

test('excluding a folder during the first request prevents follow-up requests and writes', async () => {
  const folder = '/Private';
  const { handlers, iina, urls, run, storage } = sourceFixture(['/Private/ABC-123.mp4', '/Private/ABC-456.mp4']);
  await handlers['adult-matching']({ on: true });
  await handlers['source-folder']();
  iina.http.get = async url => {
    urls.push(url);
    run("excludePath('/Private')");
    return { statusCode: 200, data: { content_id: 'abc00123' } };
  };
  await handlers['source-match']({ folder, codes: ['ABC-123', 'ABC-456'] });
  assert.equal(urls.length, 1);
  assert.equal(storage['@data/provider-titles.json'], undefined);
  assert.equal(run('items.length'), 0);
});

test('an incomplete scan retains source information and malformed cache records cannot break the library', async () => {
  const path = '/Private/Example.mp4', sidecar = '/Private/Example.nfo';
  const hub = sourceFixture([path, sidecar], { [sidecar]: '<movie><title>Local</title></movie>' });
  await hub.handlers['adult-matching']({ on: true });
  await hub.handlers['source-folder']();
  hub.iina.utils.exec = async () => ({ status: 1, stdout: '' });
  await hub.handlers.ready();
  assert.equal(hub.run('sourceRecord(items[0]).title'), 'Local');
  const bad = JSON.parse(hub.storage['@data/library-index.json']);
  bad.items[0].sidecar.cast = 'invalid';
  hub.storage['@data/library-index.json'] = JSON.stringify(bad);
  const next = sourceFixture([path, sidecar], hub.storage);
  assert.equal(next.run('items.length'), 0);
  await next.handlers.ready();
  assert.equal(next.run('sourceRecord(items[0]).title'), 'Local');
});

test('explicit refresh invalidates a replaced local poster even with the same filename', async () => {
  const path = '/Private/Title.mp4', poster = '/Private/Title.jpg';
  const { handlers, run, events, iina, urls } = sourceFixture([path, poster], { [poster]: true });
  await handlers['source-folder']({ id: 'nfo' });
  const old = run('displayMeta()[items[0].mediaKey].id');
  await handlers['cinema-art']({ path, id: 1, mode: 'poster' });
  const image = events.at(-1)[1].src;
  iina.file.handle = () => ({ readToEnd: () => [137,80,...Array(24).fill(1)], close() {} });
  await handlers.scan();
  assert.notEqual(run('displayMeta()[items[0].mediaKey].id'), old);
  await handlers['cinema-art']({ path, id: 2, mode: 'poster' });
  assert.notEqual(events.at(-1)[1].src, image);
  assert.deepEqual(urls, []);
});

test('the provider cache uses the existing missing-file grace period and keeps the folder rule', async () => {
  const key = 'jp:ABC-123';
  const { handlers, run, storage } = sourceFixture(['/Private/ABC-123.mkv']);
  await handlers['adult-matching']({ on: true });
  await handlers['source-folder']();
  const file = run('sourceCover("jp:ABC-123")');
  storage[file] = true;
  run('sourceCache["jp:ABC-123"] = {title: "Sample", covered: true}; pruneMissingCache(Date.now())');
  assert(storage[file]);
  run('items = []; pruneMissingCache(Date.now()); pruneMissingCache(Date.now() + 13 * day)');
  assert(storage[file]);
  run('pruneMissingCache(Date.now() + 15 * day)');
  assert.equal(storage[file], undefined);
  assert.equal(JSON.parse(storage['@data/provider-titles.json'])[key], undefined);
  assert.equal(JSON.parse(storage['@data/catalog.json']).sources['/Private'], 'jp');
});

test('date added survives reclassification, iCloud hydration, manual folder scans and restart', async () => {
  const folder = '/Media/A', files = [folder + '/.Movie.mp4.icloud', '/Media/B/Other.mp4'];
  const { run, storage, handlers } = automaticSourceFixture(files);
  run('Date.now = () => 10000');
  await run('scan()');
  files[0] = folder + '/Movie.mp4';
  run('Date.now = () => 20000');
  await run('scan()');
  await handlers['category-add']({ name: 'Test' });
  await handlers['item-category']({ category: run('categories.at(-1).id'), paths: [files[0]] });
  assert(run('items.every(f => f.addedAt === 10000 && !f.icloud)'));
  files.push(folder + '/New.mp4');
  await handlers['source-review']({ folder });
  const next = automaticSourceFixture(files, storage);
  const dates = () => next.run('items.map(f => f.addedAt).sort().join(",")');
  assert.equal(dates(), '10000,10000,20000');
  next.iina.utils.exec = async () => ({ status: 1, stdout: '' });
  await next.handlers.ready();
  assert.equal(dates(), '10000,10000,20000');
});

test('separate imports on an online drive keep their dates while another drive is offline', async () => {
  const { iina, run, handlers, storage } = setup();
  const files = [];
  let offline = false;
  iina.utils.exec = async (_, [root]) => root === '/Drive'
    ? { status: Number(offline), stdout: offline ? '' : '/Drive/Original.mp4\0' }
    : { status: 0, stdout: files.join('\0') + '\0' };
  run('Date.now = () => 1000');
  await handlers['add-path']('/Drive');
  offline = true;
  run('Date.now = () => 2000');
  files.push('/Local/First.mp4');
  await handlers['add-path']('/Local');
  run('Date.now = () => 3000');
  files.push('/Local/Second.mp4');
  await handlers.scan();
  const next = setup(storage);
  next.iina.utils.exec = iina.utils.exec;
  await next.handlers.ready();
  assert.equal(next.run('indexed("/Drive/Original.mp4").addedAt'), 1000);
  assert.equal(next.run('indexed("/Local/First.mp4").addedAt'), 2000);
  assert.equal(next.run('indexed("/Local/Second.mp4").addedAt'), 3000);
});

test('creation dates break ties within a new batch and migrate old indexes just once', async () => {
  const files = ['/Demo/雪 $1.mkv', '/Demo/Second.mp4', '/Demo/.Cloud.mov.icloud'];
  const key = '@data/library-index.json', stat = '/usr/bin/stat', calls = [];
  function fixture(storage) {
    const hub = sourceFixture(files, { [stat]: true, ...storage });
    const find = hub.iina.utils.exec;
    hub.iina.utils.exec = async (cmd, args) => {
      if (cmd !== stat) return find(cmd, args);
      calls.push([...args]);
      return { status: 0, stdout: '2\n3\n' };
    };
    return hub;
  }
  const first = fixture();
  first.run('Date.now = () => 10000');
  await first.handlers['add-path']('/Demo');
  assert.deepEqual(calls.splice(0), [['-q', '-f', '%B', ...files.slice(0, 2)]]);
  assert(first.run('items.every(f => f.addedAt === 10000)'));
  assert.equal(first.run('indexed("/Demo/雪 $1.mkv").createdAt'), 2000);
  const snapshot = JSON.parse(first.storage[key]);
  for (const f of snapshot.items) { delete f.addedAt; delete f.createdAt; }
  const legacy = fixture({ ...first.storage, [key]: JSON.stringify(snapshot) });
  await legacy.handlers.ready();
  assert.equal(calls.length, 1);
  const next = fixture(legacy.storage);
  assert.equal(next.run('indexed("/Demo/雪 $1.mkv").addedAt'), 2000);
  assert.equal(next.run('indexed("/Demo/Second.mp4").addedAt'), 3000);
  assert.equal(next.run('items.find(f => f.icloud).addedAt'), 0);
  files.push('/Demo/New.mkv');
  await next.handlers.ready();
  assert(next.run('indexed("/Demo/New.mkv").addedAt > 3000'));
  assert.equal(calls.length, 1);
});

test('creation time batches stay bounded and ignore partial or failed stat results', async () => {
  const files = Array.from({ length: 600 }, (_, i) => '/Demo/Movie-' + i + '.mkv');
  const { run, handlers, iina } = sourceFixture(files, { '/usr/bin/stat': true });
  const find = iina.utils.exec, sizes = [];
  iina.utils.exec = async (cmd, args) => {
    if (cmd !== '/usr/bin/stat') return find(cmd, args);
    sizes.push(args.length - 3);
    if (sizes.length === 1) return { status: 0, stdout: '2\n3\n' };
    throw Error('stat unavailable');
  };
  await handlers['add-path']('/Demo');
  assert.deepEqual(sizes, [512, 88]);
  assert(run('items.length === 600 && items.every(f => f.addedAt > 0 && !f.createdAt)'));
  await run('scan()');
  assert.equal(sizes.length, 2);
});

function quarkFixture(storage = {}) {
  const hub = setup(storage, { cinemaLanguage: 'zh' });
  const { run, iina, handlers, commands } = hub;
  const url = 'https://example.invalid/dav/synthetic-secret';
  const id = 'b'.repeat(24), relay = 'http://127.0.0.1:54321/' + 'c'.repeat(32) + '/video.mp4';
  const mock = { files: ['电影/海岸线.2026.mp4', '电影/Show.S01E01.mkv'], requests: [], network: [],
    listing: new Map(), folders: new Map(), scans: [] };
  iina.http.get = async url => { mock.network.push(url); throw Error('offline'); };
  iina.file.showInFinder = () => assert.fail('unexpected reveal');
  storage[run('quarkScript')] = 'ruby';
  storage['/usr/bin/stat'] = true;
  iina.utils.resolvePath = name => name.startsWith('@') ? '/mock/' + name : name;
  const key = name => name.replace(/^\/mock\//, '');
  iina.utils.exec = async (cmd, args) => {
    commands.push([cmd, ...args]);
    if (cmd === '/usr/bin/install') {
      assert.deepEqual([...args.slice(0, 2)], ['-m', '600']);
      if (mock.writeFail) return { status: 1 };
      storage[key(args[3])] = storage[key(args[2])];
    } else if (cmd === '/bin/sh') {
      storage[key(args[3])] = '/Local/Local.mp4\0';
    } else {
      assert.equal(cmd, '/usr/bin/ruby');
      const file = key(args.at(-1));
      const request = JSON.parse(storage[file]);
      assert.equal(request.url, url);
      mock.requests.push(request.action);
      if (request.action === 'scan') mock.scans.push(request.path);
      const error = mock.error || (request.action === 'scan' && mock.offline === request.path && 'network');
      const result = error ? { ok: false, error } :
        request.action === 'play' ? { ok: true, url: mock.relay || relay, transcoded: mock.transcoded } :
        request.action === 'browse' ? { ok: true, id, folders: mock.folders.get(request.path) ?? (request.path ? [] : ['电影']) } :
        { ok: true, files: mock.listing.get(request.path) ?? mock.files };
      storage[file] = JSON.stringify(result);
    }
    return { status: 0 };
  };
  async function attach() {
    await handlers['quark-browse']({ path: '', url });
    await handlers['quark-browse']({ path: '电影' });
    await handlers['quark-connect']({ path: '电影' });
  }
  return { ...hub, url, id, relay, mock, attach };
}

test('a Quark folder works without local roots, stays private, and preserves progress on reconnect', async () => {
  const h = quarkFixture();
  await h.attach();
  assert.deepEqual(h.mock.requests, ['browse', 'browse', 'scan']);
  const mount = h.events.at(-1)[1];
  assert.deepEqual(mount, { connected: true, folder: '电影', folders: ['电影'], offline: false, count: 2 });
  const path = h.run('items.find(f => f.kind === "films").path');
  assert.equal(path, 'quark://' + h.id + '/电影/海岸线.2026.mp4');
  assert.equal(h.run('roots.length'), 0);
  assert.equal(h.run('items.find(f=>f.kind==="series").episode'), 'S01E01');
  await h.handlers.reveal({ path });
  await h.run('frameFor(items[0])');
  assert.equal(h.run('mp4Minutes(items[0])'), null);
  assert.ok(!h.commands.some(args => args[0] === '/usr/bin/stat'));
  assert.equal(h.run('items.length'), 2);
  h.player['watch-progress']({ path, session: 'one', event: 'loaded', position: 183, duration: 2000 });
  await h.handlers.play({ path });
  assert.equal(h.players[0].url, h.relay);
  assert.match(h.players[0].label, /^hub:180:quark:/);
  assert.ok(!JSON.stringify([h.events, h.commands, h.players, h.replies]).includes('synthetic-secret'));
  for (const [name, text] of Object.entries(h.storage))
    if (name !== '@data/quark.json') assert.ok(!String(text).includes('synthetic-secret'), name);
  assert.ok(!Object.keys(h.storage).some(s => s.startsWith('@tmp/mediahub-quark-')));
  await h.handlers['quark-disconnect']({});
  assert.equal(h.run('items.length'), 0);
  assert.equal(h.storage['@data/quark.json'], undefined);
  assert.ok(!h.storage['@data/library-index.json'].includes(h.id));
  await h.attach();
  assert.equal(h.run('watchState[items.find(f=>f.kind==="films").path].position'), 183);
});

test('Quark playback binds only the requested relay to its persistent path and resumes by that path', async () => {
  const h = quarkFixture();
  await h.attach();
  const path = h.run('items[0].path');
  h.player['watch-progress']({ path, event: 'loaded', session: 'one', duration: 2000, position: 103 });
  await h.handlers.play({ path });
  assert.equal(JSON.parse(h.players[0].label.split(':quark:')[1])[2], false);
  const t = playback(h.players[0].label, true, false);
  t.status.url = h.relay;
  t.hooks['mpv.file-loaded']();
  assert.deepEqual(t.seeks, [100]);
  t.tick(120);
  t.hooks['mpv.pause.changed']();
  const watch = () => t.sent.filter(([name]) => name === 'watch-progress');
  assert.equal(watch().at(-1)[1].path, path);
  assert.equal(t.sent.find(([name]) => name === 'cinema-lookup')[1].path, path);
  assert.ok(!JSON.stringify(t.sent).includes('127.0.0.1'));
  t.status.url = h.relay.replace('54321', '54322');
  t.hooks['mpv.file-loaded']();
  const before = watch().length;
  t.tick(700);
  t.hooks['mpv.pause.changed']();
  assert.equal(watch().length, before);
  h.player['quark-opened'](t.sent.find(([name]) => name === 'quark-opened')[1]);
  assert.deepEqual(h.events.at(-1), ['quark-wait', false]);
  h.mock.relay = 'https://example.invalid/invalid';
  await h.handlers.play({ path });
  assert.equal(h.players.length, 1);
  assert.equal(h.events.at(-2)[0], 'play-error');
  assert.deepEqual(h.events.at(-1), ['quark-wait', false]);
});

test('Quark waits for its own player, never leaks relay URLs, and stops waiting on close', async () => {
  const h = quarkFixture();
  await h.attach();
  const paths = h.run('items.map(f => f.path)');
  const waits = () => h.events.filter(([name]) => name === 'quark-wait').map(([, value]) => value);
  await h.handlers.play({ path: paths[0] });
  const first = waits().at(-1);
  assert.ok(first.id && first.opening);
  assert.deepEqual(waits()[0], { id: first.id, path: paths[0], offset: 0 });
  assert.ok(!JSON.stringify(waits()).includes('127.0.0.1'));
  const player = playback(h.players[0].label, true, false);
  player.status.url = h.relay;
  player.hooks['mpv.file-loaded']();
  const signals = () => player.sent.filter(([name]) => name === 'quark-opened');
  assert.equal(signals().length, 0);
  await h.handlers.play({ path: paths[0] });
  assert.equal(h.players.length, 1, 'no duplicate player while opening');
  await h.handlers.play({ path: paths[1] });
  const second = waits().at(-1);
  assert.notEqual(second.id, first.id);
  player.hooks['mpv.playback-restart']();
  player.tick(2);
  player.hooks['mpv.end-file']();
  assert.equal(signals().length, 1);
  assert.equal(signals()[0][1].id, first.id);
  h.player['quark-opened'](signals()[0][1]);
  await h.handlers['quark-dismiss-opening']({ id: first.id });
  assert.equal(waits().at(-1), second);
  const next = playback(h.players[1].label, true, false);
  next.hooks['iina.window-will-close']();
  h.player['quark-opened'](next.sent.find(([k]) => k === 'quark-opened')[1]);
  assert.equal(waits().at(-1), false);
});

test('Quark cancellation discards a late response and suppresses a duplicate play', async () => {
  const h = quarkFixture();
  await h.attach();
  const path = h.run('items[0].path');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const exec = h.iina.utils.exec;
  h.iina.utils.exec = async (...args) => { await gate; return exec(...args); };
  const play = h.handlers.play({ path });
  await h.handlers.play({ path });
  const id = h.events.at(-1)[1].id;
  assert.ok(id);
  await h.handlers['quark-dismiss-opening']({ id });
  release();
  await play;
  assert.equal(h.mock.requests.filter(x => x === 'play').length, 1);
  assert.equal(h.players.length, 0);
  assert.deepEqual(h.events.at(-1), ['quark-wait', false]);
});

test('Quark transcoded HLS keeps the same library identity and resume position', async () => {
  const h = quarkFixture();
  await h.attach();
  const path = h.run('items[0].path');
  h.mock.relay = h.relay.replace('video.mp4', 'video.m3u8');
  h.mock.transcoded = true;
  h.player['watch-progress']({ path, event: 'loaded', session: 'old', duration: 2000, position: 123 });
  await h.handlers.play({ path });
  const [player] = h.players;
  const opening = h.events.findLast(([k]) => k === 'quark-wait')[1];
  assert.equal(opening.offset, 120);
  assert.deepEqual(JSON.parse(player.label.split(':quark:')[1]), [h.mock.relay, path, true, opening.id]);
  const t = playback(player.label, true, false);
  t.status.url = player.url;
  t.hooks.on_preloaded();
  assert.deepEqual(t.calls, [
    ['file-local-options/force-media-title', path.split('/').pop()],
    ['file-local-options/hr-seek-demuxer-offset', '4'],
  ]);
  t.hooks['mpv.file-loaded']();
  assert.deepEqual(t.seeks, [120]);
  t.tick(181);
  t.hooks['mpv.pause.changed']();
  assert.equal(t.sent.findLast(([k]) => k === 'watch-progress')[1].path, path);
  assert.ok(!JSON.stringify(t.sent).includes('127.0.0.1'));
});

test('Quark keeps just the current player route alive during long pauses, independent of progress', async () => {
  assert.equal(playback().intervals.size, 0);
  for (const ext of ['mkv', 'mp4', 'm3u8']) {
    const url = 'http://127.0.0.1:54892/' + 'd'.repeat(32) + '/video.' + ext;
    const path = 'quark://' + 'a'.repeat(24) + '/private/movie.mkv';
    const t = playback('hub:0:quark:' + JSON.stringify([url, path, ext !== 'mkv']), true, false);
    assert.equal(t.intervals.size, 0);
    t.status.url = url;
    t.status.paused = true;
    // This also needs to work for clips below the watch-history threshold.
    if (ext === 'mp4') t.mpv.getNumber = key => key === 'duration' ? 60 : 0;
    t.hooks['mpv.file-loaded']();
    t.hooks['iina.file-loaded']();
    t.hooks['mpv.pause.changed']();
    assert.equal(t.intervals.size, 1);
    const [{ fn, ms }] = t.intervals.values();
    assert(ms > 0 && ms < 15 * 60000 / 2);
    const sent = t.sent.length;
    const get = t.http.get;
    t.http.get = async () => { throw Error('one missed heartbeat'); };
    await fn();
    t.http.get = get;
    const ticks = Math.ceil(60 * 60000 / ms);
    for (let i = 0; i < ticks; i++) await fn();
    assert.deepEqual(t.requests, Array(ticks).fill(url + '/keepalive'));
    assert.equal(t.sent.length, sent);
    assert.equal(t.seeks.length, 0);
    t.status.paused = false;
    t.hooks['mpv.pause.changed']();
    if (ext === 'mp4') {
      t.status.url = t.next;
      t.hooks['mpv.file-loaded']();
    } else t.hooks[ext === 'mkv' ? 'mpv.end-file' : 'iina.window-will-close']();
    assert.equal(t.intervals.size, 0);
    await fn();
    assert.equal(t.requests.length, ticks);
  }
});

test('Quark uses the literal original filename on this stream only, with or without preloading', () => {
  const url = 'http://127.0.0.1:54892/' + 'd'.repeat(32) + '/video.mp4';
  const name = '第 1 集 # %20 + [1080p].MKV';
  const path = 'quark://' + 'a'.repeat(24) + '/私人目录/' + name;
  for (const preload of [true, false]) {
    const t = playback('hub:70:quark:' + JSON.stringify([url, path, true]), preload, false);
    t.status.url = url;
    t.hooks.on_preloaded?.();
    t.hooks['mpv.file-loaded']();
    t.hooks['iina.file-loaded']();
    t.hooks['mpv.end-file']();
    t.status.url = t.next;
    t.hooks.on_preloaded?.();
    t.hooks['mpv.file-loaded']();
    assert.deepEqual(t.calls.filter(([k]) => k.includes('title')), [['file-local-options/force-media-title', name]]);
  }
});

test('Quark migrates a single folder and scans multiple roots without indexing descendants twice', async () => {
  const prev = quarkFixture();
  await prev.attach();
  const old = { id: prev.id, url: prev.url, folder: '电影' };
  prev.storage['@data/quark.json'] = JSON.stringify(old);
  const h = quarkFixture(prev.storage);
  assert.equal(h.run('quarkState().count'), 2);
  assert.equal(h.run('quarkState().folders[0]'), '电影');
  const first = h.run('items[0].path');
  h.player['watch-progress']({ path: first, session: 'old', event: 'loaded', duration: 2000, position: 90 });
  h.mock.folders.set('', ['电影', '电影短片', '剧集']);
  h.mock.folders.set('电影', ['合集']);
  h.mock.folders.set('剧集', ['新剧']);
  h.mock.listing.set('剧集/新剧', ['剧集/新剧/Show.S02E01.mkv']);
  h.mock.listing.set('电影短片', ['电影短片/海边.mp4']);
  for (const path of ['', '电影', '剧集']) await h.handlers['quark-browse']({ path });
  await h.handlers['quark-connect']({ folders: ['电影/合集', '电影短片', '电影', '剧集/新剧', '电影'] });
  assert.deepEqual(h.mock.scans, ['电影短片', '电影', '剧集/新剧']);
  assert.deepEqual(JSON.parse(h.storage['@data/quark.json']).folders, h.mock.scans);
  assert.equal(h.run('quarkState().count'), 4);
  assert.equal(h.run('items.length'), 4);
  await h.handlers.play({ path: first });
  assert.match(h.players[0].label, /^hub:87:quark:/);
  await h.handlers.play({ path: 'quark://' + h.id + '/剧集/新剧/Show.S02E01.mkv' });
  assert.equal(h.players.length, 2);
  assert.ok(!JSON.stringify(h.events).includes('synthetic-secret'));
  const warm = quarkFixture(h.storage);
  assert.equal(warm.run('items.length'), 4);
  warm.mock.offline = '剧集/新剧';
  warm.mock.listing.set('电影短片', []);
  await warm.handlers.ready({});
  assert.equal(warm.run('quarkState().offline'), true);
  assert.equal(warm.run('quarkState().count'), 3);
  assert.ok(warm.run('items.some(f => f.path.includes("剧集/新剧/"))'));
  assert.ok(!warm.run('items.some(f => f.path.includes("电影短片/"))'));
  const saved = warm.storage['@data/quark.json'];
  await warm.handlers['quark-browse']({ path: '' });
  await warm.handlers['quark-connect']({ folders: ['电影', '剧集/新剧'] });
  assert.equal(warm.events.at(-1)[0], 'quark-error');
  assert.equal(warm.storage['@data/quark.json'], saved);
  await warm.handlers['quark-connect']({ folders: ['电影'] });
  assert.equal(warm.run('quarkState().offline'), false);
  assert.equal(warm.run('quarkState().count'), 2);
  assert.ok(!warm.run('items.some(f => f.path.includes("剧集/新剧/"))'));
});

test('Quark rejects an empty or unseen selection, and root covers all children', async () => {
  const h = quarkFixture();
  await h.handlers['quark-browse']({ path: '', url: h.url });
  for (const folders of [[], null, ['电影','../../'], ['未浏览'], ['电影', 4]]) {
    await h.handlers['quark-connect']({ folders });
    assert.equal(h.events.at(-1)[0], 'quark-error');
    assert.equal(h.run('quarkMount'), null);
  }
  await h.handlers['quark-connect']({ folders: ['电影', '', '电影'] });
  assert.deepEqual(h.mock.scans, ['']);
  assert.deepEqual(JSON.parse(h.storage['@data/quark.json']).folders, ['']);
});

test('Quark root files never use the mount ID as a title and duplicate clicks share a pending launch', async () => {
  const h = quarkFixture();
  h.mock.files = ['S01E01.mp4', '01.mp4', '02.mp4', '03.mp4', '04.mp4', '05.mp4'];
  await h.handlers['quark-browse']({ path: '', url: h.url });
  await h.handlers['quark-connect']({ path: '' });
  assert.equal(h.run('items.length'), h.mock.files.length);
  for (const f of h.run('items')) assert.ok(![f.title, ...f.searchHints].includes(h.id));
  const path = h.run('items[0].path');
  await Promise.all([h.handlers.play({ path }), h.handlers.play({ path })]);
  assert.equal(h.players.length, 1);
  assert.equal(h.mock.requests.filter(op => op === 'play').length, 1);
});

test('offline Quark retains cached entries alongside local files and never searches cloud titles on refresh', async () => {
  const h = quarkFixture();
  await h.attach();
  await h.handlers['add-path']({ path: '/Local' });
  assert.equal(h.run('items.length'), 3);
  const warm = quarkFixture(h.storage);
  assert.equal(warm.run('items.length'), 3);
  warm.mock.error = 'network';
  await warm.handlers.ready({});
  assert.equal(warm.run('quarkState().offline'), true);
  assert.equal(warm.events.filter(([name]) => name === 'progress' || name === 'library').at(-1)[1].quark.offline, true);
  assert.equal(warm.run('items.length'), 3);
  warm.mock.error = null;
  warm.mock.files = ['电影/Updated.2026.mp4'];
  await warm.run('tmdbKey="dummy"; meta={};');
  await warm.handlers.scan({});
  assert.equal(warm.run('quarkState().count'), 1);
  assert.equal(warm.run('quarkState().offline'), false);
  assert.equal(warm.run('items.length'), 2);
  assert.ok(warm.mock.network.every(url => !url.includes('Updated')));
  await warm.handlers['quark-disconnect']({});
  assert.equal(warm.run('items[0].path'), '/Local/Local.mp4');
});

test('bad URLs, cancelled selection, traversal and a failed replacement cannot change a good mount', async () => {
  const h = quarkFixture();
  for (const url of ['http://cloud.invalid/dav/bad-key','https://u:p@a.invalid/dav/secret','file:///dav/test','https://x.invalid/dav/a?b'])
    await h.handlers['quark-browse']({ url, path: '' });
  assert.equal(h.mock.requests.length, 0);
  await h.handlers['quark-browse']({ url: h.url, path: '' });
  await h.handlers['quark-cancel']({});
  await h.handlers['quark-connect']({ path: '' });
  assert.equal(h.run('quarkMount'), null);
  await h.attach();
  const before = h.storage['@data/quark.json'];
  await h.handlers['quark-browse']({ path: '' });
  h.mock.files = ['../other.mp4'];
  await h.handlers['quark-connect']({ path: '' });
  assert.equal(h.events.at(-1)[0], 'quark-error');
  h.mock.files = ['Other.mp4'];
  h.mock.writeFail = true;
  await h.handlers['quark-connect']({ path: '' });
  assert.equal(h.events.at(-1)[0], 'quark-error');
  assert.equal(h.storage['@data/quark.json'], before);
  assert.equal(h.run('quarkState().count'), 2);
});

function quarkLoginFixture(storage = {}) {
  const h = quarkFixture(storage);
  const state = { account: '1'.repeat(64), session: 'e'.repeat(48), status: 'ready', calls: [],
    listing: { '': ['One.mp4', 'Two.mp4'], '电影': ['电影一.mp4', '电影二.mkv'] } };
  const exec = h.iina.utils.exec;
  h.iina.utils.exec = async (cmd, args) => {
    if (cmd !== '/usr/bin/ruby') return exec(cmd, args);
    h.commands.push([cmd, ...args]);
    const file = args.at(-1).replace(/^\/mock\//, '');
    const data = JSON.parse(storage[file]);
    state.calls.push(data);
    let result = { ok: true };
    switch (data.action) {
      case 'restore':
      case 'login':
        assert.equal(data.controller, h.run('controllerId'));
        result.session = state.session;
        break;
      case 'status':
        if (state.paused) await state.paused;
        if (['expired', 'keychain', 'network', 'auth'].includes(state.status)) result = { ok: false, error: state.status };
        else if (state.status === 'qr') result = { ...result, state: 'qr', image: 'data:image/png;base64,YQ==' };
        else result = { ...result, state: state.status, account: state.account, identified: state.identified !== false };
        break;
      case 'browse':
        result = { ...result, folders: data.path ? [] : ['电影'], files: state.listing[data.path] || [] };
        break;
      case 'scan':
        result.files = state.listing[data.path].map(f => data.path + '/' + f);
        break;
      case 'play':
        result = state.authError ? { ok: false, error: 'auth' } : { ...result, url: h.relay };
        break;
      case 'remember': case 'forget':
        if (state.denied) result = { ok: false, error: 'keychain' };
        break;
      case 'activate': case 'close': break;
      default: assert.fail('unexpected QR action');
    }
    storage[file] = JSON.stringify(result);
    return { status: 0 };
  };
  const login = (attempt, remember) => h.handlers['quark-login']({ attempt, remember });
  const browse = path => h.handlers['quark-browse']({ path });
  const save = (folders, files) => h.handlers['quark-connect']({ folders, files });
  return { ...h, state, login, browse, save };
}

test('Keychain opt-in is bound to a QR attempt and a confirmed selection', async () => {
  const h = quarkLoginFixture();
  h.state.identified = false;
  await h.login(1, true);
  await h.browse('');
  await h.handlers['quark-cancel']({});
  assert(!h.state.calls.some(x => x.action === 'remember'));
  h.state.status = 'qr';
  await h.login(2);
  await h.handlers['quark-remember']({ attempt: 2, remember: true });
  await h.handlers['quark-remember']({ attempt: 1, remember: false });
  h.state.status = 'ready';
  await h.run('pollQuarkLogin(quarkLoginTask)');
  await h.browse('');
  assert(!h.state.calls.some(x => x.action === 'remember'));
  await h.save(['电影'], ['One.mp4']);
  const saved = JSON.parse(h.storage['@data/quark.json']);
  assert.deepEqual(saved, { account: h.state.account, id: h.state.account.slice(0, 24),
    folders: ['电影'], files: ['One.mp4'], unverified: true, remembered: true });
  assert.deepEqual(h.state.calls.filter(x => x.action === 'remember'), [{ action: 'remember', session: h.state.session }]);
  const warm = quarkLoginFixture(h.storage);
  warm.state.identified = false;
  warm.state.session = 'b'.repeat(48);
  const path = warm.run('items[0].path');
  let release;
  warm.state.paused = new Promise(r => { release = r; });
  const ready = warm.handlers.ready({});
  await new Promise(r => setImmediate(r));
  assert.equal(warm.run('quarkState().restoring'), true);
  const play = warm.handlers.play({ path });
  release();
  await Promise.all([ready, play]);
  assert.equal(warm.state.calls.filter(x => x.action === 'restore').length, 1);
  assert.equal(warm.state.calls[0].account, saved.account);
  assert.equal(warm.players.length, 1);
  assert.equal(warm.run('quarkState().needsLogin'), false);
  assert.equal(warm.run('quarkState().count'), 3);
  assert(!warm.events.some(([k]) => k === 'quark-request-login'));
  assert(!JSON.stringify([warm.events, warm.commands, warm.storage]).includes(warm.state.session));
  await warm.handlers['quark-remove']({ kind: 'files', path: 'One.mp4' });
  assert.equal(JSON.parse(h.storage['@data/quark.json']).remembered, true);
  await warm.handlers['quark-forget']({});
  assert.deepEqual(warm.state.calls.at(-1), { action: 'forget', account: saved.account });
  assert.equal(warm.run('quarkState().needsLogin'), false);
  assert.equal(warm.run('quarkState().count'), 2);
  assert.equal(JSON.parse(h.storage['@data/quark.json']).remembered, undefined);
  const cold = quarkLoginFixture(h.storage);
  await cold.handlers.ready({});
  assert.equal(cold.state.calls.length, 0);
  assert.equal(cold.run('quarkState().needsLogin'), true);
});

test('unchecking, denied writes and a failed selection save do not opt in', async () => {
  const h = quarkLoginFixture();
  h.state.status = 'scanned';
  await h.login(1, true);
  await h.handlers['quark-remember']({ attempt: 1, remember: false });
  h.state.status = 'ready';
  await h.run('pollQuarkLogin(quarkLoginTask)');
  await h.browse('');
  await h.save(['电影'], []);
  assert(!h.state.calls.some(x => x.action === 'remember'));
  const denied = quarkLoginFixture(h.storage);
  denied.state.denied = true;
  await denied.login(1, true);
  assert.equal(denied.run('quarkState().saveFailed'), true);
  assert.equal(denied.run('quarkState().needsLogin'), false);
  assert.equal(JSON.parse(h.storage['@data/quark.json']).remembered, undefined);
  const failed = quarkLoginFixture();
  failed.mock.writeFail = true;
  await failed.login(1, true);
  await failed.browse('');
  await failed.save(['电影'], []);
  assert.deepEqual(failed.state.calls.slice(-2).map(x => x.action), ['remember', 'forget']);
  assert.equal(failed.storage['@data/quark.json'], undefined);
});

test('temporary Keychain failures keep the index and retry only on user action, disconnect deletes offline', async () => {
  const h = quarkLoginFixture();
  await h.login(1, true);
  await h.browse('');
  await h.save(['电影'], ['One.mp4']);
  const warm = quarkLoginFixture(h.storage);
  warm.state.status = 'keychain';
  await warm.handlers.ready({});
  assert.equal(warm.run('items.length'), 3);
  assert.match(warm.run('quarkState().restoreError'), /钥匙串/);
  assert.equal(warm.state.calls.filter(x => x.action === 'restore').length, 1);
  assert(!warm.state.calls.some(x => x.action === 'forget'));
  warm.state.status = 'ready';
  await warm.handlers.scan({});
  assert.equal(warm.run('quarkState().needsLogin'), false);
  const cold = quarkLoginFixture(h.storage);
  cold.state.status = 'network';
  await cold.handlers.ready({});
  cold.state.denied = true;
  await cold.handlers['quark-disconnect']({});
  assert.match(cold.events.at(-1)[1], /钥匙串/);
  assert.equal(cold.run('quarkState().remembered'), true);
  cold.state.denied = false;
  await cold.handlers['quark-disconnect']({});
  assert.deepEqual(cold.state.calls.at(-1), { action: 'forget', account: h.state.account });
  assert.equal(cold.storage['@data/quark.json'], undefined);
});

test('invalid or mismatched saved sessions never resume, a verified rescan honors the new preference', async () => {
  const h = quarkLoginFixture();
  await h.login(1, true);
  await h.browse('');
  await h.save(['电影'], []);
  for (const mismatch of [false, true]) {
    const warm = quarkLoginFixture({ ...h.storage });
    if (mismatch) warm.state.account = 'a'.repeat(64);
    else warm.state.status = 'auth';
    await warm.handlers.ready({});
    await warm.handlers.play({ path: warm.run('items[0].path') });
    assert(warm.events.some(([k]) => k === 'quark-request-login'));
    assert.equal(warm.players.length, 0);
    assert.equal(warm.state.calls.filter(x => x.action === 'restore').length, 1);
    assert(!warm.state.calls.some(x => x.action === 'activate'));
    warm.state.status = 'ready';
    warm.state.account = h.state.account;
    await warm.login(2, mismatch);
    assert.equal(warm.players.length, 1);
    assert(warm.state.calls.some(x => x.action === (mismatch ? 'remember' : 'forget')));
    assert.equal(!!JSON.parse(warm.storage['@data/quark.json']).remembered, mismatch);
  }
});

test('QR login signs in, stores only the account fingerprint and selection, and releases on disconnect', async () => {
  const h = quarkLoginFixture();
  h.state.status = 'qr';
  await h.login(1);
  assert.equal(h.events.at(-1)[1].state, 'qr');
  h.state.status = 'scanned';
  await h.run('pollQuarkLogin(quarkLoginTask)');
  assert.deepEqual(h.events.at(-1)[1], { attempt: 1, state: 'scanned' });
  h.state.status = 'ready';
  await h.run('pollQuarkLogin(quarkLoginTask)');
  assert.deepEqual(h.events.at(-1)[1], { attempt: 1, state: 'select' });
  await h.browse('');
  await h.browse('电影');
  await h.save(['电影'], ['电影/电影一.mp4', 'One.mp4', 'One.mp4']);
  assert.deepEqual(JSON.parse(h.storage['@data/quark.json']), {
    id: h.state.account.slice(0, 24), account: h.state.account, folders: ['电影'], files: ['One.mp4']
  });
  assert.equal(h.run('quarkState().count'), 3);
  assert.equal(h.run('quarkState().needsLogin'), false);
  assert.equal(h.run('items.some(f => f.path.endsWith("/Two.mp4"))'), false);
  assert(!h.state.calls.some(d => d.action === 'close'));
  await h.handlers.play({ path: h.run('items[0].path') });
  assert.equal(h.players.length, 1);
  assert.ok(!JSON.stringify([h.storage, h.commands, h.events, h.players]).includes(h.state.session));
  assert.ok(!JSON.stringify(h.events).includes(h.state.account));
  await h.handlers['quark-disconnect']({});
  assert.deepEqual(h.state.calls.at(-1), { action: 'close', session: h.state.session });
  assert.equal(h.run('quarkState().connected'), false);
});

test('individual files are validated, listed shallowly, cached and restored only for the same account', async () => {
  const h = quarkLoginFixture();
  await h.login(1);
  for (const folder of ['', '电影']) await h.browse(folder);
  for (const files of [['Unseen.mp4'], ['.hidden.mp4'], ['../One.mp4'], ['电影'], ['Other.nfo']]) {
    await h.save([], files);
    assert.equal(h.events.at(-1)[0], 'quark-error');
    assert.equal(h.run('quarkMount'), null);
  }
  await h.save([], ['电影/电影二.mkv']);
  assert.equal(h.run('items.length'), 1);
  const path = h.run('items[0].path');
  assert(path.endsWith('/电影/电影二.mkv'));
  assert(!h.state.calls.some(d => d.action === 'scan'));
  assert.equal(h.run('quarkAllowed(quarkMount,items[0].root,items[0].root+"/电影一.mp4")'), false);
  h.player['watch-progress']({ path, session: 'old', event: 'loaded', duration: 1500, position: 300 });
  const warm = quarkLoginFixture(h.storage);
  await warm.handlers.ready({});
  assert.equal(warm.run('quarkState().needsLogin'), true);
  assert.equal(warm.run('items[0].path'), path);
  assert.equal(warm.state.calls.length, 0);
  await warm.handlers.play({ path });
  assert(warm.events.some(([name]) => name === 'quark-request-login'));
  warm.state.account = '2'.repeat(64);
  await warm.login(1);
  assert.match(warm.events.at(-1)[1].message, /原账号/);
  assert.equal(warm.state.calls.at(-1).action, 'close');
  assert.equal(warm.players.length, 0);
  warm.state.account = h.state.account;
  warm.state.session = 'd'.repeat(48);
  await warm.login(2);
  assert.equal(warm.players.length, 1);
  assert.match(warm.players[0].label, /^hub:297:quark:/);
  assert.equal(warm.run('quarkState().needsLogin'), false);
  warm.player['quark-opened']({ id: JSON.parse(warm.players[0].label.split(':quark:')[1])[3] });
  warm.state.authError = true;
  await warm.handlers.play({ path });
  assert.equal(warm.run('quarkState().needsLogin'), true);
  await warm.handlers['quark-cancel']({});
  assert.equal(warm.run('quarkResume'), null);
});

test('legacy local switch only takes effect after a complete scan and keeps the same video identity', async () => {
  const local = { id: 'b'.repeat(24), url: 'http://127.0.0.1:12345/dav/legacy-test-key', folder: '电影' };
  const h = quarkLoginFixture({ '@data/quark.json': JSON.stringify(local) });
  assert.equal(h.run('quarkState().local'), true);
  await h.login(1);
  await h.browse('');
  await h.handlers['quark-cancel']({});
  assert.equal(h.state.calls.at(-1).action, 'close');
  assert.equal(h.run('quarkMount.url'), local.url);
  await h.login(2);
  await h.browse('');
  await h.save(['电影'], []);
  assert.equal(h.run('quarkMount.id'), local.id);
  assert.equal(h.run('quarkMount.url'), undefined);
  assert(h.run('items.every(f => f.path.startsWith("quark://" + quarkMount.id + "/电影/"))'));
  assert(!JSON.stringify(h.storage).includes('legacy-test-key'));
});

test('cancelling or refreshing a QR request cannot revive a late service response', async () => {
  const h = quarkLoginFixture();
  let release;
  h.state.paused = new Promise(r => { release = r; });
  const late = h.login(1);
  await new Promise(r => setImmediate(r));
  await h.handlers['quark-cancel']({});
  release();
  await late;
  assert.equal(h.run('quarkDraft'), null);
  assert.equal(h.events.length, 0);
  h.state.status = 'expired';
  await h.login(2);
  assert.equal(h.events.at(-1)[1].state, 'expired');
  assert.equal(h.state.calls.filter(c => c.action === 'close').length, 2);
  assert.equal(h.storage['@data/quark.json'], undefined);
});

test('a valid QR session without a stable ID requires a selection, never silently resumes or overwrites', async () => {
  const legacy = { id: 'a'.repeat(24), url: 'http://127.0.0.1:12345/dav/legacy-test-key', folders: ['电影'] };
  const h = quarkLoginFixture({ '@data/quark.json': JSON.stringify(legacy) });
  h.state.identified = false;
  await h.login(1);
  assert.deepEqual(h.events.at(-1)[1], { attempt: 1, state: 'select', confirmAccount: true });
  assert.deepEqual(JSON.parse(h.storage['@data/quark.json']), legacy);
  await h.browse('');
  await h.save(['电影'], []);
  const saved = JSON.parse(h.storage['@data/quark.json']);
  assert.equal(saved.unverified, true);
  assert.equal(saved.id, legacy.id);
  const next = quarkLoginFixture(h.storage);
  next.state.account = '2'.repeat(64);
  await next.handlers.play({ path: next.run('items[0].path') });
  await next.login(1);
  assert.deepEqual(next.events.at(-1)[1], { attempt: 1, state: 'select', confirmAccount: true });
  assert.equal(next.players.length, 0);
  await next.handlers['quark-cancel']({});
  assert.deepEqual(JSON.parse(next.storage['@data/quark.json']), saved);
  await next.login(2);
  await next.browse('');
  await next.save(['电影'], []);
  assert.equal(JSON.parse(next.storage['@data/quark.json']).unverified, undefined);
  assert.equal(next.run('quarkMount.id'), legacy.id);
});

test('seven offline Quark folders show one warning, retain seven roots and do not suppress other errors', async () => {
  const h = quarkFixture();
  const folders = Array.from({ length: 7 }, (_, i) => '电影' + i);
  h.mock.folders.set('', folders);
  for (const folder of folders) h.mock.listing.set(folder, [folder + '/短片.mp4']);
  await h.handlers['quark-browse']({ path: '', url: h.url });
  await h.handlers['quark-connect']({ folders });
  const warm = quarkFixture(h.storage);
  warm.mock.error = 'network';
  await warm.handlers.ready({});
  assert.equal(warm.run('items.length'), 7);
  assert.equal(warm.run('unavailableRoots.size'), 7);
  assert.equal(warm.run('errors.length'), 1);
  assert.equal(warm.run('report.filter(line=>line.includes("quarkDav")).length'), 7);
  warm.run('fail("Different warning");fail("Different warning");send()');
  assert.deepEqual(warm.events.at(-1)[1].errors, [warm.run('quarkMessage("network")'), 'Different warning']);
  warm.mock.error = null;
  warm.mock.listing = h.mock.listing;
  await warm.handlers.scan({});
  assert.equal(warm.run('errors.length'), 0);
});

test('removing saved Quark chips is local, retains sibling files and keeps the login after the last one', async () => {
  const h = quarkLoginFixture();
  await h.login(1);
  await h.browse('');
  await h.save(['电影'], ['One.mp4', 'Two.mp4']);
  const remove = (kind, path) => h.handlers['quark-remove']({ kind, path });
  const path = h.run('items.find(f => f.path.endsWith("/One.mp4")).path');
  h.player['watch-progress']({ path, session: 'one', event: 'loaded', duration: 1200, position: 320 });
  await h.handlers['cinema-like']({ path, liked: true });
  await h.handlers['save-local-meta']({ path, title: 'Custom title' });
  const snapshot = { ...h.storage }, requests = h.state.calls.length;
  await remove('files', 'One.mp4');
  assert.equal(h.run('items.length'), 3);
  assert.equal(h.run('items.some(f=>f.path.endsWith("/One.mp4"))'), false);
  assert.equal(h.run('items.some(f=>f.path.endsWith("/Two.mp4"))'), true);
  assert.equal(h.run('cinemaLikes.has(' + JSON.stringify(path) + ')'), true);
  assert.equal(h.storage['@data/progress.json'], snapshot['@data/progress.json']);
  assert.equal(h.storage['@data/edits.json'], snapshot['@data/edits.json']);
  await h.run('scan()');
  assert.equal(h.run('items.length'), 3);
  await remove('folders', '电影');
  assert.equal(h.run('items.length'), 1);
  assert.deepEqual(h.events.at(-1)[1].files, ['Two.mp4']);
  assert.equal(quarkLoginFixture({ ...h.storage }).run('items.length'), 1);
  await remove('files', 'Two.mp4');
  assert.equal(h.run('quarkState().connected && !quarkState().needsLogin'), true);
  assert.equal(h.run('quarkMount.session'), h.state.session);
  assert.equal(h.run('items.length'), 0);
  assert.equal(h.state.calls.length, requests);
  assert(!JSON.stringify(h.storage).includes(h.state.session));
  const empty = quarkLoginFixture({ ...h.storage });
  await empty.handlers.ready({});
  assert.equal(empty.run('items.length'), 0);
  assert.equal(empty.run('errors.length'), 0);
  assert.equal(empty.run('quarkState().connected'), true);
  await h.browse('');
  await h.save([], ['One.mp4']);
  assert.equal(h.run('items[0].path'), path);
  assert.equal(h.run('watchState[items[0].path].position'), 320);
});

test('Quark removal while signed out retains only the selected files in the offline index', async () => {
  const h = quarkLoginFixture();
  await h.login(1);
  await h.browse('');
  await h.save(['电影'], ['One.mp4', 'Two.mp4']);
  const offline = quarkLoginFixture(h.storage);
  await offline.handlers.ready({});
  await offline.handlers['quark-remove']({ kind: 'files', path: 'Two.mp4' });
  await offline.handlers['quark-remove']({ kind: 'folders', path: '电影' });
  assert.equal(offline.run('unavailableRoots.size'), 1);
  assert.equal(offline.run('items.length'), 1);
  assert.equal(offline.state.calls.length, 0);
  const warm = quarkLoginFixture(offline.storage);
  assert.equal(warm.run('items.length'), 1);
  assert(warm.run('items[0].path.endsWith("/One.mp4")'));
});

test('invalid removal or write failure cannot change the existing Quark selection', async () => {
  const h = quarkFixture();
  await h.attach();
  const before = h.storage['@data/quark.json'];
  for (const [kind, path] of [['folders', '电'], ['files', '电影'], ['folders', ''], ['url', '电影']]) {
    await h.handlers['quark-remove']({ kind, path });
    assert.equal(h.events.at(-1)[0], 'quark-error');
  }
  h.mock.writeFail = true;
  await h.handlers['quark-remove']({ kind: 'folders', path: '电影' });
  assert.equal(h.events.at(-1)[0], 'quark-error');
  assert.equal(h.storage['@data/quark.json'], before);
  assert.equal(h.run('items.length'), 2);
  assert.equal(h.run('quarkState().count'), 2);
});

function collectionFilm(path, category = 'films') {
  const name = path.split('/').pop();
  return { path, category, name, kind: 'films', mediaKey: 'movie:' + path, title: name.replace(/\.mp4$/, '') };
}

test('a numbered movie collection collapses 105 paths without changing their identity, order or visibility', () => {
  const h = setup();
  const numbered = Array.from({ length: 105 }, (_, i) => collectionFilm('/Demo/Travel (' + (i + 1) + ').mp4', 'personal'));
  const files = [...numbered].reverse().concat(
    Array.from({ length: 36 }, (_, i) => collectionFilm('/Other/Photo' + i + '.mp4', 'personal')));
  h.run('items=' + JSON.stringify(files) + '; send()');
  const data = h.events.at(-1)[1];
  assert.equal(data.movieCollections.length, 1);
  const [set] = data.movieCollections;
  assert.equal(set.name, 'Travel');
  assert.equal(set.automatic, true);
  assert.deepEqual(set.paths, numbered.map(f => f.path));
  assert.deepEqual(data.items, files);
  const search = { value: '' };
  const run = libraryView({ document: { addEventListener() {}, getElementById: () => search } });
  run('items=' + JSON.stringify(data.items) + ';categories=[{id:"personal",showOnHome:false}];' +
    'buildGroups();indexMovieCollections(' + JSON.stringify(data.movieCollections) + ')');
  assert.equal(run('visibleCards().length'), 0);
  assert.equal(run('active="personal";visibleCards().length'), 37);
  assert.equal(run('const set=[...filmSets.values()][0]; currentSet=set; visibleCards().length'), 105);
  assert.equal(run('visibleCards()[9].path'), numbered[9].path);
  run('watch[set.paths[2]]={completed:true, updatedAt:200};watch[set.paths[3]]={duration:300,position:51,updatedAt:100}');
  assert.equal(run('collectionDestination(set).path'), numbered[3].path);
  assert.equal(run('groupFor(set.files[0]).length'), 1);
  run('currentSet=null');
  search.value = 'Travel (12)';
  assert.equal(run('visibleCards().map(f=>f.path).join()'), numbered[11].path);
  search.value = 'Travel';
  assert.equal(run('visibleCards()[0].movieSet.name'), 'Travel');
  run("likes.add(set.paths[1]); active='saved'");
  assert.equal(run('visibleCards().length'), 0);
  run('categories[0].showOnHome=true;buildGroups()');
  assert.equal(run('visibleCards().map(uid).join()'), numbered[1].path);
});

test('automatic collections reject gaps, duplicates, camera labels, dates, series and split categories or folders', () => {
  const { run } = setup();
  const batch = (base, nums) => nums.map(i => collectionFilm('/Movies/' + base + ' (' + i + ').mp4'));
  const files = [
    ...batch('Short', [1, 2]), ...batch('Gaps', [1, 2, 4]), ...batch('Year', [2001, 2002, 2003]),
    ...batch('Duplicate', [1, 2, '02', 3]), ...batch('IMG', [1, 2, 3]),
    ...batch('Folder', [1, 2]), collectionFilm('/Other/Folder (3).mp4'),
    ...batch('Hidden', [1, 2]), collectionFilm('/Movies/Hidden (3).mp4', 'hidden'),
    ...batch('Serial', [1, 2, 3]).map(f => ({ ...f, kind: 'series' })),
    ...[3, 1, 2].map(i => collectionFilm('quark://drive/旅行/日记（' + i + '）.mp4')),
  ];
  run('items=' + JSON.stringify(files));
  assert.equal(run('movieCollections().map(c=>c.name).join()'), '日记');
  assert.equal(run('movieCollections()[0].paths[0]'), 'quark://drive/旅行/日记（1）.mp4');
  run('excluded=["/Movies"];items.push(...' + JSON.stringify(batch('Private', [1, 2, 3])) + ')');
  assert.equal(run('movieCollections().length'), 1);
});

test('manual movie collections survive reload and offline members, refuse stale changes and preserve unrelated stores', async () => {
  const storage = { '@data/progress.json': '{"/Demo/A.mp4":{"position":81}}',
    '@data/edits.json': '{"movie:/Demo/A.mp4":{"title":"Local title"}}',
    '@data/catalog.json': '{"roots":["/Demo"]}' };
  const before = { ...storage };
  const files = ['A', 'B', 'C', 'D'].map(n => collectionFilm('/Demo/' + n + '.mp4'));
  const paths = files.map(f => f.path);
  const load = (visible) => {
    const h = setup(storage);
    h.run('items=' + JSON.stringify(visible));
    return h;
  };
  let h = load(files);
  await h.handlers['save-collection']({ name: 'Archive', paths: paths.slice(0, 3) });
  assert.equal(h.events.at(-1)[1].movieCollections.length, 1);
  h = load([files[0], files[1], files[3]]);
  const [set] = JSON.parse(h.run('JSON.stringify(movieCollections())'));
  assert.equal(set.name, 'Archive');
  assert.deepEqual(set.paths, paths.slice(0, 2));
  await h.handlers['save-collection']({ ...set, previous: paths, dissolve: true });
  assert.ok(h.events.at(-1)[1].error);
  await h.handlers['save-collection']({ id: set.id, previous: set.paths, name: 'New', paths: [paths[0], paths[3]] });
  h = load(files);
  const [updated] = JSON.parse(h.run('JSON.stringify(movieCollections())'));
  assert.equal(updated.name, 'New');
  assert.deepEqual(updated.paths, [paths[0], paths[3], paths[2]]);
  await h.handlers['save-collection']({ id: set.id, previous: updated.paths, dissolve: true });
  assert.equal(load(files).run('movieCollections().length'), 0);
  for (const [key, content] of Object.entries(before)) assert.equal(storage[key], content);
});

test('dissolving an automatic collection persists and editing one does not regenerate its old membership', async () => {
  for (const edit of [false, true]) {
    const storage = {};
    const files = [1, 2, 3, 4, 5].map(n => collectionFilm('/Movies/Trip ' + n + '.mp4'));
    const init = 'items=' + JSON.stringify(files);
    const h = setup(storage);
    h.run(init);
    const [set] = JSON.parse(h.run('JSON.stringify(movieCollections())'));
    let { id, paths } = set;
    if (edit) {
      await h.handlers['save-collection']({ id, previous: paths, name: 'Edited', paths: paths.slice(3) });
      const [changed] = h.events.at(-1)[1].movieCollections;
      assert.equal(changed.name, 'Edited');
      assert.equal(h.run('movieCollections().length'), 1);
      ({ id, paths } = changed);
    }
    await h.handlers['save-collection']({ id, previous: paths, dissolve: true });
    const next = setup(storage);
    next.run(init);
    assert.equal(next.run('movieCollections().length'), 0);
    assert.equal(next.run('items.length'), files.length);
  }
});

test('invalid movie selection and failed writes leave collections unchanged', async () => {
  const files = [collectionFilm('/a'), collectionFilm('/b'), collectionFilm('/c', 'private'),
    { ...collectionFilm('/d'), kind: 'series' }];
  const h = setup();
  h.run('items=' + JSON.stringify(files));
  for (const paths of [['/a'], ['/a', '/a'], ['/a', '/c'], ['/a', '/d'], ['/a', '/missing']]) {
    await h.handlers['save-collection']({ name: 'Invalid', paths });
    assert.ok(h.events.at(-1)[1].error);
  }
  h.iina.file.write = () => { throw Error('full'); };
  await h.handlers['save-collection']({ name: 'Valid', paths: ['/a', '/b'] });
  assert.ok(h.events.at(-1)[1].error);
  assert.equal(h.run('movieCollections().length'), 0);
  const broken = setup({ '@data/movie-collections.json': '{' });
  broken.run('items=' + JSON.stringify(files));
  await broken.handlers['save-collection']({ name: 'Valid', paths: ['/a', '/b'] });
  assert.equal(broken.storage['@data/movie-collections.json'], '{');
});

test('moving an automatic collection keeps movie identities, order and watch state through a cold scan', async () => {
  const paths = Array.from({length: 12}, (_, i) => '/Demo/Travel/Travel (' + (i + 1) + ').mp4');
  const storage = {
    '@data/catalog.json': JSON.stringify({roots:['/Demo'], categories:[{id:'archive', name:'Archive', showOnHome:false}],
      overrides:Object.fromEntries(paths.map(p => [p, 'films']))}),
    '@data/progress.json': JSON.stringify({[paths[0]]:{completed:true}, [paths[1]]:{position:80,duration:180}}),
  };
  const scan = async h => {
    h.iina.utils.exec = async cmd => ({status:0, stdout:cmd === '/usr/bin/find' ? [...paths,'/Demo/Other.mp4'].join('\0') : ''});
    await h.run('scan()');
  };
  const h = setup(storage);
  await scan(h);
  const [set] = JSON.parse(h.run('JSON.stringify(movieCollections())'));
  assert.deepEqual(set.paths, paths);
  const before = h.run('JSON.stringify(items.map(f=>[f.path,f.kind,f.mediaKey]))');
  const progress = storage['@data/progress.json'];
  await h.handlers['collection-category']({id:set.id, from:'films', previous:paths, category:'archive'});
  assert.equal(h.run('movieCollections()[0].category'), 'archive');
  assert.equal(h.run('items.filter(f=>f.category==="films").length'), 1);
  assert.equal(storage['@data/progress.json'], progress);
  delete storage['@data/library-index.json'];
  const cold = setup(storage);
  await scan(cold);
  assert.equal(cold.run('JSON.stringify(items.map(f=>[f.path,f.kind,f.mediaKey]))'), before);
  const [moved] = JSON.parse(cold.run('JSON.stringify(movieCollections())'));
  assert.equal(moved.category, 'archive');
  assert.deepEqual(moved.paths, paths);
  await cold.handlers['collection-category']({id:moved.id, from:'archive', previous:paths, category:'films'});
  assert.equal(cold.run('movieCollections()[0].category'), 'films');
  assert.equal(JSON.parse(storage['@data/catalog.json']).collectionFilms, undefined);
});

test('a manual collection changes category together, keeps its identity and rejects stale or failed moves', async () => {
  const storage = {};
  const h = setup(storage);
  const paths = ['/Demo/B.mp4','/Demo/A.mp4'];
  h.run('items=' + JSON.stringify(paths.map(p => collectionFilm(p))) +
    ';categories.push({id:"other", name:"Other"})');
  await h.handlers['save-collection']({name:'Manual',paths});
  const [set] = h.events.at(-1)[1].movieCollections;
  const move = overrides => h.handlers['collection-category']({id:set.id,from:'films',category:'other',previous:paths,...overrides});
  for (const invalid of [{previous:paths.slice(1)}, {from:'other'}, {category:'missing'}, {category:'series'}]) {
    await move(invalid);
    assert.equal(h.events.at(-1)[0], 'collection-error');
  }
  const write = h.iina.file.write;
  h.iina.file.write = (path,value) => {
    if (path === '@data/catalog.json') throw Error('read only');
    write(path,value);
  };
  await move({});
  assert.equal(h.events.at(-1)[0], 'collection-error');
  assert.equal(h.run('movieCollections()[0].category'), 'films');
  assert.equal(JSON.parse(storage['@data/movie-collections.json']).manual[0].category, 'films');
  h.iina.file.write = write;
  await move({});
  assert.deepEqual(h.events.at(-1)[1].movieCollections,[{...set,category:'other'}]);
  assert.deepEqual(JSON.parse(storage['@data/movie-collections.json']).manual,[{...set,category:'other'}]);
  assert.deepEqual(JSON.parse(storage['@data/catalog.json']).overrides, Object.fromEntries(paths.map(p=>[p,'other'])));
});
