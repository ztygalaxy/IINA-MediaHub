# IINA-MediaHub 开发说明

## 本地构建

在 macOS 上准备 Xcode 命令行工具、Python 3.9 或更新版本、Node.js 18 或更新版本，以及与 IINA 所带 libmpv 兼容的开发头文件。构建程序从 `/Applications/IINA.app/Contents/Frameworks` 链接 `libmpv.2.dylib`。本地取帧工具以 macOS 13 为最低目标，包含 Apple Silicon 与 Intel 两种架构，采用本地临时签名。

在项目根目录运行以下命令。把第一行的示例路径换成包含 `mpv/client.h` 的目录。若头文件位于 `/opt/homebrew/include` 或 `/usr/local/include`，可以直接运行 `python3 build.py`。

```sh
MPV_INCLUDE_DIR=/path/to/include python3 build.py
node --test tests/runtime.cjs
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
