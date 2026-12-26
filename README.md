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
- **Discover unwatched titles.** The home banner features up to five picks, prioritizing additions from the last 30 days, titles rated 8 or higher, and favorites. If there are no eligible unwatched titles, it favors shows and movies you can resume. The title glow uses darker colors sampled from the artwork on your device.
- **Browse the banner.** Picks rotate about every six seconds. Use the arrows or dots to switch manually. Rotation pauses when you hover, scroll down, open details or settings, or switch windows. With Reduce Motion enabled, the banner advances only on request.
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

## Movie collections

In Movies and custom categories, at least three movies in the same folder with a shared prefix and consecutive numbers starting at 1 appear as a single poster. For example, `Travel (1).mp4` through `Travel (12).mp4` form one collection. Open it to browse in numeric order or resume the most recent unfinished movie. Favorites and searches for a specific title still open individual movies.

Choose **New Collection** to name a collection and select movies from the same category. You can also right-click a movie and choose **Add to Collection…**. Right-click a collection to rename it, change its members or dissolve it. Saving changes to an automatic collection turns off automatic grouping for that set. Dissolving it preserves files, favorites, watch history and edits, and prevents the same set from regrouping automatically.

Right-click the collection poster or open the collection and choose **Change Category** to move the entire collection to Movies or a custom category. This keeps the original file locations, member order and individual watch progress. Right-click a movie inside the collection to move just that movie.

## Screenshots

| TV library | Seasons and episodes |
| :---: | :---: |
| [![TV shows organized by poster](./docs/screenshots/en/shows.png)](./docs/screenshots/en/shows.png) | [![Series details with cast, stills and episode list](./docs/screenshots/en/series.png)](./docs/screenshots/en/series.png) |
| **Pause overlay** | **Library settings** |
| [![Episode information over paused video](./docs/screenshots/en/pause.png)](./docs/screenshots/en/pause.png) | [![Language, folder exclusions, local artwork and pause settings](./docs/screenshots/en/settings.png)](./docs/screenshots/en/settings.png) |

## Quark Drive (beta)

1. Open **Media Hub Settings → Quark Drive → Connect Quark Drive**. To reconnect when IINA restarts, select **Save sign-in to macOS Keychain** before scanning. Scan the code with the Quark mobile app and approve the web sign-in. The dialog closes automatically. If you're using the previous local helper, click **Switch to QR Sign-In** and use the same account. The old connection stays active until you save.
2. Select folders, individual videos, or both and click **Save Selection**. Click a folder name to browse inside it or a filename to select just that video. A selected folder includes all its subfolders. Larger folders have a name filter. You can change the selection under **Manage Folders & Videos**. Click **×** on a folder or video to remove it from the library. The original files and your connection stay intact.
3. Once you see **Connected via QR · Read-only**, you can close Settings and the previous helper window. Closing the library leaves the session running with IINA. IINA checks and restores saved sessions on launch. If you quit without saving or the session expires, click a cloud video to scan again. Sign in with the same account to restore your selections and resume playback. If Quark does not provide a stable account ID, check that you used the original account and click **Save Selection** to confirm.

Built-in sign-in uses macOS system Ruby and Core Image. No separate installation is needed. MediaHub prefers the original file. When Quark applies a web download size limit, MediaHub selects the highest quality online version available to your account. The pause overlay identifies original and transcoded streams. Directory listings are cached for about 30 seconds.

New connections use QR sign-in. Existing quarkDav mounts keep their selections and playback progress as long as the service is available. Once you disconnect a legacy mount, you can only reconnect by scanning a QR code.

Both options provide read-only access in the library. Neither mounts a disk in Finder. MediaHub keeps the last scan while offline. Disconnecting leaves files on the drive intact.

Cloud videos support resume. Smart Autoplay, background frame capture and local folder provider rules are unavailable for cloud videos. **Find Missing Details & Artwork** includes cloud titles and years in TMDB lookups. Try a small folder first.

## Privacy and permissions

- **File system** access lets MediaHub scan selected folders and store progress, edits and artwork on this Mac. Excluded folders are skipped during indexing, frame capture and automatic lookups.
- **Quark Drive** sign-in connects directly to Quark's login, drive and media services. The QR code is generated locally. By default, sign-in credentials stay in memory. If you opt in, MediaHub saves the web session in macOS Keychain on this Mac. Sessions are not automatically renewed. **Remove from Keychain** deletes the saved sign-in while keeping your current session, library and playback progress. MediaHub saves a hash of the account ID, the library ID, selected paths and the Keychain preference in `quark.json`. If the account ID is unavailable, MediaHub uses a random identifier and asks you to confirm the selection after signing in again. For an existing quarkDav connection, this file stores the mount URL and its access key in plain text. Keep the file private. Remote services require HTTPS. Loopback addresses also support HTTP. **Disconnect** removes the connection settings and any saved Quark sign-in.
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
