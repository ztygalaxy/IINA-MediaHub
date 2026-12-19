# IINA-MediaHub 开发说明

## 本地构建

在 macOS 上准备 Xcode 命令行工具、Python 3.9 或更新版本、Node.js 18 或更新版本，以及与 IINA 所带 libmpv 兼容的开发头文件。构建程序从 `/Applications/IINA.app/Contents/Frameworks` 链接 `libmpv.2.dylib`。本地取帧工具以 macOS 13 为最低目标，包含 Apple Silicon 与 Intel 两种架构，采用本地临时签名。

在项目根目录运行以下命令。把第一行的示例路径换成包含 `mpv/client.h` 的目录。若头文件位于 `/opt/homebrew/include` 或 `/usr/local/include`，可以直接运行 `python3 build.py`。

```sh
MPV_INCLUDE_DIR=/path/to/include python3 build.py
node --test tests/runtime.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

构建会在 `dist/` 生成插件目录和安装包。测试直接读取这些产物，修改源码后需要重新构建。模拟测试使用内存中的文件和请求结果，不需要真实片库或密钥。

## 代码分工

- `core/` 在 IINA 全局环境运行，管理片库索引、资料匹配、播放进度、持久化和窗口消息。
- `player/` 处理单个播放器的会话、续播和暂停信息。切换视频时应检查会话是否仍然有效。
- `view/` 包含媒体库窗口、资料编辑器和 IINA 插件偏好设置。页面通过消息请求宿主执行文件操作。
- `shared/` 提供中英文文案、分集规则和图片处理逻辑。新增中文界面文字时同步更新 `en.json`。
- `native/still.m` 使用本机 libmpv 解码视频并生成图片。
- `build.py` 指定各个运行环境的加载顺序，检查脚本语法、项目链接和取帧工具签名，再组装安装包。

## 本机验证

首次运行时添加一个测试文件夹。分别检查剧集归并、手动匹配、暂停与续播、切换语言及排除文件夹后的结果。若启用了“启动 IINA 时只显示媒体库”，停用或卸载前先取消勾选，恢复 IINA 的启动选项。

插件按标识符独立存储资料。TMDB 密钥以明文存放在本机插件数据目录的 `access.json` 中。请勿将该目录、真实片库或含个人路径的截图提交到仓库。

## 自动构建与发布

在 GitHub 的 **Actions → Build and release → Run workflow** 中可以手动试构建。成功后可在运行页面下载保存 7 天的 `mediahub` 产物。手动运行只生成测试包，发布由版本标签触发。

1. 先用 `git pull --ff-only` 同步上次发版的清单。只需更新 `Info.json` 的 `version`，例如 `1.0.1`，保留 `ghVersion`。在 `docs/releases/v1.0.1.md` 准备英文和简体中文更新日志。
2. 在 macOS 上运行 `bash scripts/build-release.sh v1.0.1` 演练。脚本下载固定版本的 IINA 镜像和 mpv 头文件，验证校验值，只读挂载镜像。构建后检查双架构、签名和真实视频取帧，生成安装包及 SHA-256 文件。
3. 将代码和日志提交到 `main`，确认更新日志后，在该提交上创建并推送版本标签。

```sh
git push origin main
git tag -a v1.0.1 -m "IINA-MediaHub v1.0.1"
git push origin refs/tags/v1.0.1
```

仅 `v主版本.次版本.修订号` 格式的稳定版标签会触发发布。首版 1.0.0 的 `ghVersion` 为 1。构建任务校验上一个正式版的安装包，读取包内的 `ghVersion` 并加一。重跑同一标签复用原编号，手动试构建不递增。不能回退版本或更换插件标识符。

发布任务先上传经过测试的安装包与校验文件，再将包内的 `Info.json` 同步到 `main`，让 IINA 在新包可下载后才看到新编号。清单一致时不会生成提交。如果发布成功后同步失败，检查 `main` 的写入权限和清单变更，再重跑任务。工作流会校验已发布的包，不会覆盖它。修正安装包内容请使用新版本号。
