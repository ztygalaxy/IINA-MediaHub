# Metadata sources

[English](#english) · [简体中文](#简体中文)

## English

**Adult Content** is off by default. The same installer includes local NFO support and R18.dev. No API key is needed for either.

1. In **Settings → Adult Content**, enable **Automatically match artwork and cast** and click **Add Folder** for each folder. Files appear as movies. For tab-only browsing, assign the titles to a category in **Edit Details** and turn off **Show on Home** for that category. These folders skip TMDB. The most specific folder rule wins.
2. Place `Sample.nfo` and `Sample-poster.jpg` or `Sample.jpg` beside `Sample.mkv`. A folder with one video can also use `movie.nfo` and `poster.jpg` or `folder.jpg`. JPEG and PNG are supported. Refresh after editing. Manual edits take priority, followed by local files, then online metadata.
3. At startup and when you click **Refresh Library**, MediaHub sends extracted IDs to R18.dev for missing details. It looks for a single ID such as `ABC-123` in each filename, skips ambiguous names and checks each ID once per batch. A batch covers up to 160 IDs. No TMDB key is required.
4. If no match is found, startup skips that ID for 14 days. **Refresh Library** retries misses. **Match Manually** rescans just that folder and lists IDs from newly added videos first. Remove unwanted IDs with **×**, then click **Search Online**. The folder row shows progress and results. Removing an ID here applies only to this batch.

MediaHub looks up the catalog number on R18.dev and uses the returned content ID to fetch details. If the lookup returns 404 for an `NHDTC` number with three digits, MediaHub tries one derived content ID. The content ID, studio and cover URL must match the expected values. A conflicting catalog number rules out the match.

Artwork can load from the DMM image hosts listed in the [manifest](jp/manifest.json). Videos, full filenames, paths and NFO text stay on your Mac. Turning off matching stops new requests and keeps folder rules, local files and cached results. Removing a rule leaves the folder in the library and restores the parent rule or default TMDB lookup.

## 简体中文

**成人内容**默认关闭。安装包内置本地 NFO 和 R18.dev，两者都不需要密钥。

1. 在**设置 → 成人内容**中开启**自动匹配封面和演员**，点击**添加文件夹**，可逐个添加多个目录。每个视频按单部电影收录。如需仅在指定标签页显示，请在**编辑资料**中设置所属分类，再到**分类管理**关闭该分类的**在首页显示**。指定目录跳过 TMDB，子目录的规则优先。
2. 在 `示例.mkv` 旁放置 `示例.nfo` 和 `示例-poster.jpg` 或 `示例.jpg`。目录里只有一个视频时，也支持 `movie.nfo` 和 `poster.jpg` 或 `folder.jpg`。图片支持 JPEG 和 PNG。更改文件后刷新片库。手动编辑的内容优先，其次读本地文件，联网结果补充缺失字段。
3. 启动或点击**刷新片库**时，插件自动按番号向 R18.dev 查询缺失资料。插件从形如 `ABC-123.mkv` 的文件名提取番号，遇到多个不同番号会跳过。同一批次内相同番号只查一次，每批最多 160 个，无需 TMDB 密钥。
4. 未找到结果的番号，启动时会跳过 14 天。点击**刷新片库**可提前重试。点击**手动匹配**会先单独扫描该文件夹，新增视频的番号排在前面。用 **×** 去掉本次不需要的条目，再点**联网匹配**。进度和结果显示在对应文件夹下方。移除条目只对本批次生效。

插件先按番号查询，再用 R18.dev 返回的内容 ID 获取详情。仅当 `NHDTC` 系列的三位数番号查询返回 404 时，插件才会按规则推导一个内容 ID 再查一次。内容 ID、厂商和封面地址必须全部吻合，返回的番号如有冲突也会放弃匹配。

封面可从[模块清单](jp/manifest.json)列出的 DMM 图片域名下载。视频、完整文件名、路径和 NFO 内容留在本机。关闭开关后停止新请求，保留目录规则和已有资料。移除规则会保留影片目录，并恢复上级规则或默认的 TMDB 查询。

### Movie NFO

```xml
<movie>
  <title>Sample</title>
  <year>2025</year>
  <plot>Local description</plot>
  <genre>Documentary</genre>
  <actor><name>Example</name><role>Narrator</role></actor>
  <thumb aspect="poster">Sample-poster.jpg</thumb>
</movie>
```

### Adding a provider

Each built-in module has a `providers/<id>/manifest.json` with a label and separate HTTPS host lists for JSON lookups and images. Its `provider.js` exposes `identify(stem)` and `lookup(id, get)`. Return an empty ID for ambiguous filenames. Use `get(host, path)` to retrieve JSON and verify the returned ID before returning metadata. The host handles downloads and caching. Register reviewed modules in `build.py`, declare their domains in `Info.json` and explicitly connect each to its own opt-in flow. The current adult folder flow uses only the `jp` module.
