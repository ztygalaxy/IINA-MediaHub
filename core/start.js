async function reveal({ path }) {
  if (!indexed(path) || isQuark(path)) return;
  try {
    iina.file.showInFinder(path);
  } catch (_) {
    if ((await iina.utils.exec('/usr/bin/open', ['-R', path])).status)
      throw Error(tr('无法在访达中显示文件。'));
  }
}
function startHub() {
  registerController();
  quarkMount = loadQuark();
  initializeLibrary();
  loadMovieCollections();
  orderSources();
  restoreIndex();
  win.setFrame(1280, 800);
  requestHiddenTitleBar();
  win.loadFile('library.html');
  bindCinemaWindow();
  registerCards();
  bindExclusions();
  iina.global.onMessage('watch-progress', (sample) => updateWatch(sample));
  iina.global.onMessage('quark-opened', finishQuarkOpening);
  iina.global.onMessage('next-query', respondNext);
  const handlers = {
    ready: libraryReady,
    'language-mode': changeLanguage,
    season: getSeason,
    scan: refreshLibrary,
    enrich: () => enrich(true, true),
    add: async () => addPath(await iina.utils.chooseFile(tr('选择影片文件夹'), { chooseDir: true })),
    'add-path': addPath,
    'quark-login': startQuarkLogin,
    'quark-remember': setQuarkRemember,
    'quark-forget': forgetQuarkLogin,
    'quark-browse': browseQuark,
    'quark-cancel': cancelQuark,
    'quark-dismiss-opening': ({ id }) => {
      if (id === quarkPending?.id) clearQuarkPlayback();
    },
    'quark-connect': connectQuark,
    'quark-remove': removeQuarkItem,
    'quark-disconnect': disconnectQuark,
    remove: ({ path }) => {
      roots = roots.filter((p) => p !== path);
      save();
      return scan();
    },
    'category-add': (d) => updateCategory('add', d),
    'category-rename': (d) => updateCategory('rename', d),
    'category-home': (d) => updateCategory('home', d),
    'category-delete': (d) => updateCategory('delete', d),
    'item-category': (d) => updateCategory('assign', d),
    'save-collection': saveMovieCollection,
    'collection-category': moveMovieCollection,
    'save-local-meta': (d) => editTitle(d),
    'reset-local-meta': (d) => editTitle(d, true),
    'set-key': setKey,
    'source-folder': setSourceFolder,
    'adult-matching': setAdultMatching,
    'source-review': reviewSourceFolder,
    'source-match': matchSourceFolder,
    reveal,
    play: playMedia,
    'watch-action': watchAction,
    'set-launch-mode': ({ on }) => {
      if (typeof on === 'boolean') {
        setLaunchPreference(on);
        return syncLaunch(on);
      }
    },
    'search-candidates': searchCandidates,
    'apply-candidate': applyCandidate,
    'open-url': ({ url }) => {
      if (publicLinks.includes(url)) iina.utils.open(url);
    },
    diagnose: () => {
      log(
        tr('影片文件夹') +
          ' ' +
          roots.length +
          ' · ' +
          tr('视频') +
          ' ' +
          items.length +
          ' · TMDB ' +
          Object.keys(meta).length,
      );
      send();
    },
  };
  for (const [name, fn] of Object.entries(handlers)) {
    win.onMessage(name, (data) =>
      Promise.resolve()
        .then(() => fn(data || {}))
        .catch((e) => {
          fail(redact(e.message || e));
          send();
        }),
    );
  }
  updateMenu();
  monitorPreferences();
  if (launchOn) win.open();
}
startHub();
