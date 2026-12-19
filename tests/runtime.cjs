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
    global: { onMessage: (k, f) => (player[k] = f), createPlayerInstance: (p) => players.push(p) },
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
  const ctx = vm.createContext({ iina, setTimeout: () => 0, clearTimeout() {} });
  const run = (code) => vm.runInContext(code, ctx);
  run(read(info.globalEntry));
  return { storage, settings, iina, handlers, events, player, players, run, commands };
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
  assert(run('helperLocation').endsWith(info.identifier + '.iinaplugin/cinema-still'));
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
test('session progress ignores stale close, accepts explicit backward seek and dismisses a title', async () => {
  const { run, handlers, player, players } = setup();
  await handlers['add-path']({ path: '/Demo' });
  const path = run('items[0].path');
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
  assert(run('watchState[items[0].path].dismissed'));
  await handlers.play({ path });
  assert.equal(players.at(-1).label, 'hub:0');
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
      seekTo: (t) => seeks.push(t),
    },
    mpv: { getNumber: (key) => (key === 'duration' ? 2000 : 13) },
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
  assert.equal(sent[0][1].path, '/Demo/One # 1.mp4');
  hooks['mpv.end-file']();
  url = 'https://invalid.example/Video.mp4?opaque=test-only';
  hooks['iina.file-loaded']();
  assert.deepEqual(seeks, [217]);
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
