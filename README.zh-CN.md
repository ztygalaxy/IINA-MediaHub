<h1 align="center">IINA-MediaHub</h1>

<p align="center">
  为 macOS 上的 <a href="https://iina.io/">IINA</a> 添加本地影视库。<br>
  看海报选电影，按季追剧，从上次停下的画面接着看。
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

![媒体库首页展示焦点影片、继续观看和剧集精选](./docs/screenshots/zh/home.png)

## 功能

- **浏览片库**　按海报浏览电影和剧集，搜索片名，按年代筛选或按评分排序。喜欢的影片可以收藏，也可以放进自定分类。
- **在海报上看进度**　电影底部显示蓝色进度条，剧集显示已看集数。看完电影或片库中该剧的所有分集后，右上角会出现蓝色对勾。把鼠标移到海报上，点击播放按钮即可续播。
- **继续观看**　查看还剩多长时间。开启本地封面后，卡片上会显示上次停下的画面。
- **按季选集**　浏览分集剧照，或用「快速选集」直接跳到某一集。播放时按下暂停，就能看到本集简介和演员表。
- **定位观看进度**　在首页焦点图点「选集」，直接定位到正在看的那一集或下一集。也可以在分集的「⋯」菜单中选择「标记此前全部已看」，只标记本季中排在这集之前的分集。
- **智能追剧**　最后 10 秒显示下一集信息，倒计时结束后自动播放。可以提前播放或取消本次连播。此功能默认开启，可在媒体库设置中关闭。
- **整理资料**　填入 TMDB 密钥可自动补全海报和简介。匹配有误时，可以重新选择条目，也可以自己修改片名、年份和简介。

## 安装

需要 macOS 13 或更新版本，并在 [IINA](https://iina.io/) 中启用插件功能。本地取帧使用 macOS 自带的 Ruby、Core Graphics 和 `/Applications/IINA.app` 内的解码器。取帧不可用时，仍可浏览片库、播放视频和使用已有图片。

1. 打开[最新版本](https://github.com/ztygalaxy/IINA-MediaHub/releases/latest)，从 **Assets** 下载 `.iinaplgz` 安装包，或[从源码构建](#从源码构建)。
2. 打开 **IINA → 设置 → 插件**，点击 **+**，选择本地安装包。查看权限说明，启用 **IINA-MediaHub**。
3. 按 **⌘Q** 完全退出 IINA，再重新打开。按 **⌥⌘L** 或选择 **插件 → 打开媒体库**。

## 第一次使用

1. 点击媒体库右上角的**设置**，在**影片文件夹**中选择**添加文件夹**。不想收录的子目录可以加入**排除文件夹**。
2. 建议在电影文件名里写上年份，在剧集文件名里写上季数和集数，例如 `那山那人那狗 (1999).mkv` 和 `士兵突击 S01E03.mkv`。
3. 需要在线海报和简介时，在**海报与影视资料**中保存 [TMDB API 密钥](https://www.themoviedb.org/settings/api)，点击**补全资料和海报**。不填密钥也可以浏览和播放本地影片。

在**设置 → 分类管理**中选中一个分类，关闭**在首页显示**，该分类的影片就只在对应标签页显示。首页和收藏页会隐藏这些影片，收藏和观看进度都会保留。可以在影片详情的**编辑资料**中调整所属分类。

在**设置 → 成人内容**中开启**自动匹配封面和演员**，点击**添加文件夹**，可逐个添加多个目录。启动或刷新片库时，插件优先读取本地 NFO 和封面，再按番号向 R18.dev 查询缺失资料。这些目录会跳过 TMDB。也可以点**手动匹配**重查指定番号。详见[文件夹设置](./providers/README.md#简体中文)。

界面默认跟随系统语言，也可以在设置中选择中文或英文。TMDB 资料、分集简介和暂停信息会随之切换，本地 NFO 中的文字保留原文。

拖动顶部栏的空白处可以移动媒体库窗口。双击空白处可填充屏幕可用区域，再次双击即可恢复原来的窗口大小和位置。

## 界面预览

| 剧集海报墙 | 剧集详情与选集 |
| :---: | :---: |
| [![按海报浏览剧集](./docs/screenshots/zh/shows.png)](./docs/screenshots/zh/shows.png) | [![剧集海报、演员表、剧照和分集列表](./docs/screenshots/zh/series.png)](./docs/screenshots/zh/series.png) |
| **暂停时的影片信息** | **媒体库设置** |
| [![暂停时查看本集信息](./docs/screenshots/zh/pause.png)](./docs/screenshots/zh/pause.png) | [![设置界面语言、排除文件夹、本地封面和暂停信息](./docs/screenshots/zh/settings.png)](./docs/screenshots/zh/settings.png) |

## 隐私与权限

- **文件系统**　扫描所选文件夹，在本机保存播放进度、手动编辑的资料和图片。已排除的目录会跳过索引、取帧和自动查询。
- **网络访问**　插件按片名、年份或影片编号向 TMDB 查询资料并下载图片。开启成人内容匹配后，插件只向 R18.dev 提交从所选目录文件名中提取的番号，封面从指定图片域名下载。视频、路径和 NFO 文件留在本机。TMDB 密钥以明文保存在插件数据目录的 `access.json` 中，请勿分享。
- **视频叠加层**　暂停时显示影片信息。可以调整显示延迟或关闭此功能。是否自动识别片库外的视频也可以单独设置。

> 如果打开了**启动 IINA 时只显示媒体库**，请在停用或卸载插件前先关闭这个选项，以恢复 IINA 原来的启动设置。

## 从源码构建

准备 Python 3.9 或更新版本、Node.js 18 或更新版本。在项目根目录运行以下命令。

```sh
python3 build.py
node --test tests/runtime.cjs
```

安装包生成在 `dist/` 目录中。测试使用模拟的 IINA 接口，无需填写 TMDB 密钥。若已将 IINA 安装在 Mac 的「应用程序」中，可运行 `bash scripts/build-release.sh`，用合成视频验证安装包的取帧效果。更多细节见[开发说明](./docs/DEVELOPMENT.md)。

## 致谢

- [Episode Info](https://github.com/Zain-Imam/iina-episode-info)　暂停信息卡的布局参考了 Zain Imam 的设计。
- [IINA Library](https://github.com/monroedb/IINA-library)　媒体库功能源自 monroedb 的开源项目。
- [TMDB](https://www.themoviedb.org/)　提供电影和剧集资料、海报与剧照。

本插件使用 TMDB API，未经 TMDB 认可或认证。

[第三方许可](./notices/third-party-LICENSE) · [mpv 许可](./notices/mpv-LICENSE) · [English](./README.md)
