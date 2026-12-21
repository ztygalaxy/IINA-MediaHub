# IINA-MediaHub 开发说明

## 本地构建

准备 Python 3.9 或更新版本和 Node.js 18 或更新版本。在项目根目录运行以下命令。

```sh
python3 build.py
node --test tests/runtime.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

构建会在 `dist/` 生成插件目录和安装包。测试直接读取这些产物，修改源码后需要重新构建。模拟测试使用内存中的文件和请求结果，不需要真实片库或密钥。

## 代码分工

- `core/` 在 IINA 全局环境运行，管理片库索引、资料匹配、播放进度、持久化和窗口消息。
- `core/nfo.js` 读取同目录电影资料。`core/sources.js` 负责文件夹规则、编号预览、请求和缓存。所有构建使用 `build.py` 的 `PROVIDERS` 清单。新增资料源时在 `providers/` 下实现模块，并在根目录 `Info.json` 中声明所需域名。构建时校验模块权限。详见[资料源设置](../providers/README.md#简体中文)。
- `player/` 处理单个播放器的会话、续播和暂停信息。切换视频时应检查会话是否仍然有效。
- `view/` 包含媒体库窗口、资料编辑器和 IINA 插件偏好设置。页面通过消息请求宿主执行文件操作。
- `view/iina.png` 是 IINA 1.5.2 应用图标中原始的 128 × 128 PNG，取自 `IINA.app/Contents/Resources/iina.icns`。构建时将图标嵌入 `library.html`，左上角的首页按钮可离线显示。
- `shared/` 提供中英文文案、分集规则和图片处理逻辑。新增中文界面文字时同步更新 `en.json`。
- 媒体库和播放浮层共用 `shared/theme.css`。观看状态和进度使用主色 `--accent`（`#7ecbff`），标签底色使用 `--accent-tint`。
- `frames/capture.rb` 由 macOS 的 `/usr/bin/ruby` 读取。它使用系统 Fiddle 调用 IINA 自带的 libmpv 2，通过 Core Graphics 和 ImageIO 缩放、编码。封面、六张剧照、续看画面共用串行队列。首次取帧前会校验 `/Applications/IINA.app` 的签名。若运行环境不可用，本次会话暂停新取帧，保留已有缓存，关闭后重新开启取帧即可重试。
- `build.py` 指定各个运行环境的加载顺序，检查脚本语法和项目链接，组装纯文本安装包。

## 本机验证

首次运行时添加一个测试文件夹。分别检查剧集归并、手动匹配、暂停与续播、切换语言及排除文件夹后的结果。若启用了“启动 IINA 时只显示媒体库”，停用或卸载前先取消勾选，恢复 IINA 的启动选项。

插件按标识符独立存储资料。TMDB 密钥以明文存放在本机插件数据目录的 `access.json` 中。请勿将该目录、真实片库或含个人路径的截图提交到仓库。

## 自动构建与发布

在 GitHub 的 **Actions → Build and release → Run workflow** 中可以手动试构建。成功后可在运行页面下载保存 7 天的 `mediahub` 产物。手动运行只生成测试包，发布由版本标签触发。

1. 先用 `git pull --ff-only` 同步上次发版的清单。只需更新 `Info.json` 的 `version`，例如 `1.0.1`，保留 `ghVersion`。在 `docs/releases/v1.0.1.md` 准备英文和简体中文更新日志。
2. 在已安装 IINA 的 Mac 上运行 `bash scripts/build-release.sh v1.0.1` 演练。脚本检查包内文件、权限和内容，用合成视频验证封面、剧照、续看取帧和缩放，再生成 SHA-256 文件。GitHub Actions 在临时构建机上准备经过校验的 IINA，仅用于测试。
3. 将代码和日志提交到 `main`，确认更新日志后，在该提交上创建并推送版本标签。

```sh
git push origin main
git tag -a v1.0.1 -m "IINA-MediaHub v1.0.1"
git push origin refs/tags/v1.0.1
```

仅 `v主版本.次版本.修订号` 格式的稳定版标签会触发发布。首版 1.0.0 的 `ghVersion` 为 1。构建任务校验上一个正式版的安装包，读取包内的 `ghVersion` 并加一。重跑同一标签复用原编号，手动试构建不递增。不能回退版本或更换插件标识符。

发布任务先上传经过测试的安装包与校验文件，再将包内的 `Info.json` 同步到 `main`，让 IINA 在新包可下载后才看到新编号。清单一致时不会生成提交。如果发布成功后同步失败，检查 `main` 的写入权限和清单变更，再重跑任务。工作流会校验已发布的包，不会覆盖它。修正安装包内容请使用新版本号。
