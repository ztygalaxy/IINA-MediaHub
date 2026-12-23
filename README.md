<h1 align="center">IINA-MediaHub</h1>

<p align="center">
  A local movie and TV library for <a href="https://iina.io/">IINA</a> on macOS.<br>
  Browse by poster, pick an episode, and resume from the scene where you stopped.
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

![MediaHub home with a featured title, Continue Watching and TV picks](./docs/screenshots/en/home.png)

## What you can do

- **Find something to watch.** Browse movies and shows, search by title, filter by decade, or sort by rating. Keep favorites and create your own categories.
- **See your progress on each poster.** A blue bar shows movie progress. Shows display how many episodes you’ve watched. A blue check means you’ve finished the movie or all episodes in your library. Hover over a poster and click Play to resume.
- **Pick up where you left off.** Continue Watching shows the time remaining. With local artwork enabled, the thumbnail shows the scene you left.
- **Jump to an episode.** Browse seasons, scan the stills, or use the episode picker. Pause during playback to see the episode summary and cast.
- **Find your episode.** Open Episodes from the Home banner to jump to your current or next episode. Use an episode’s ⋯ menu to mark earlier episodes in the same season as watched.
- **Smart Autoplay** shows the next episode in the final 10 seconds. Play it early, cancel once, or turn the feature off in library settings. It’s on by default.
- **Fill in missing details.** Add posters and descriptions with an optional TMDB key. You can correct a match or edit the title, year and summary yourself.

## Install

You need macOS 13 or later and [IINA](https://iina.io/) with plugins enabled. Optional local frame capture uses macOS system Ruby, Core Graphics and the decoder in `/Applications/IINA.app`. If these are unavailable, you can still browse, play videos and use cached artwork.

1. Download the `.iinaplgz` file from [the latest release](https://github.com/ztygalaxy/IINA-MediaHub/releases/latest) under **Assets**, or [build it from source](#build-from-source).
2. In **IINA → Settings → Plugins**, click **+** and choose the local package. Review the requested permissions and enable **IINA-MediaHub**.
3. Quit IINA with **⌘Q**, then open it again. Press **⌥⌘L** or choose **Plugins → Open Media Hub**.

## Set up your library

1. Open **Settings** in the top-right corner of the library. Under **Media Folders**, choose **Add Folder**. Use **Excluded Folders** to skip specific subfolders.
2. For best results, include the year in movie filenames and the season and episode numbers in TV filenames. For example, `Arrival (2016).mkv` and `Friends S02E03.mkv`.
3. For online artwork, save your [TMDB API key](https://www.themoviedb.org/settings/api) under **Artwork & Metadata**, then choose **Find Missing Details & Artwork**. Local browsing and playback work without a key.

To keep a category off Home and out of Favorites, select it in **Settings → Categories** and turn off **Show on Home**. Its titles are still available in that category’s tab. Favorites and playback progress are preserved. Use **Edit Details** to move a title into the category.

Choose **Filter → Sort by → Recently added** to see new additions first. A show moves up when a new episode appears in the current tab. For older libraries, MediaHub estimates missing dates from file creation times and lists titles with unknown dates last.

For adult videos, enable **Settings → Adult Content → Automatically match artwork and cast** and click **Add Folder** for each folder. At startup and on refresh, MediaHub checks local NFO files and posters first, then looks up missing details on R18.dev by ID. These folders skip TMDB. Use **Match Manually** to retry specific IDs. See the [folder setup guide](./providers/README.md).

The interface follows your system language by default. You can choose English or Chinese in Settings. This also changes the language of TMDB metadata and the pause overlay. Local NFO text keeps its original language.

Drag an empty part of the top bar to move the library window. Double-click there to fill the available screen area. Double-click again to restore the previous window size and position.

## Screenshots

| TV library | Seasons and episodes |
| :---: | :---: |
| [![TV shows organized by poster](./docs/screenshots/en/shows.png)](./docs/screenshots/en/shows.png) | [![Series details with cast, stills and episode list](./docs/screenshots/en/series.png)](./docs/screenshots/en/series.png) |
| **Pause overlay** | **Library settings** |
| [![Episode information over paused video](./docs/screenshots/en/pause.png)](./docs/screenshots/en/pause.png) | [![Language, folder exclusions, local artwork and pause settings](./docs/screenshots/en/settings.png)](./docs/screenshots/en/settings.png) |

## Privacy and permissions

- **File system** access lets MediaHub scan selected folders and store progress, edits and artwork on this Mac. Excluded folders are skipped during indexing, frame capture and automatic lookups.
- **Network** access lets MediaHub query TMDB by title, year or ID and download artwork. When adult matching is on, MediaHub extracts catalog numbers from filenames in the selected folders. It sends only these numbers and their content IDs to R18.dev. Covers can load from its listed image hosts. Videos, paths and NFO files stay on your Mac. The TMDB key is stored in plain text in `access.json`. Keep this file private.
- **Video overlay** access displays details when you pause. You can change the delay or disable the overlay. Automatic identification of videos outside the library has its own switch.

> If you enable **Show only the library when IINA starts**, turn it off before disabling or uninstalling MediaHub. This restores your previous IINA startup action.

## Build from source

Install Python 3.9+ and Node.js 18+. Run the following from the repository root.

```sh
python3 build.py
node --test tests/runtime.cjs
```

The installable package is in `dist/`. Tests use simulated IINA APIs and require no TMDB key. On a Mac with IINA in Applications, run `bash scripts/build-release.sh` to test the packaged frame capture code with synthetic videos.

## Credits

- [Episode Info](https://github.com/Zain-Imam/iina-episode-info) by Zain Imam inspired the layout of the pause overlay.
- [IINA Library](https://github.com/monroedb/IINA-library) by monroedb provided the foundation for the local media library.
- [TMDB](https://www.themoviedb.org/) provides movie and TV metadata, posters and stills.

This product uses the TMDB API but is not endorsed or certified by TMDB.

[Third-party notice](./notices/third-party-LICENSE) · [mpv notice](./notices/mpv-LICENSE) · [简体中文](./README.zh-CN.md)
