# Harness for RTX Spark

> 本项目是基于 DeepSeek 官方发布的 `@deepseek-ai/dsh` npm 包制作的个人 Windows ARM64 便携封装，仅用于个人移植测试。项目由个人独立创建和维护，与 DeepSeek 无官方隶属关系，与 DeepSeek Harness 官方仓库无 GitHub Fork 关系。 [上游 npm 包](https://www.npmjs.com/package/@deepseek-ai/dsh) · [上游源码](https://github.com/deepseek-ai/deepseek-harness)

Windows ARM64 便携版。Tauri 2 使用 Windows 11 的系统 WebView2，包内 ARM64 Node.js 运行 DeepSeek 官方的 `@deepseek-ai/dsh` Web 模式。

## 使用

从 GitHub Actions 的 **Windows ARM64 portable** 构建下载验证通过的 artifact。解开其中的 `harness-spark-0.1.0-win-arm64.zip`，双击 `Harness for RTX Spark.exe`。保持同目录的 `runtime` 文件夹完整。

使用 Windows 11 ARM64 和系统 WebView2 Evergreen Runtime。启动不需要预装 Node、npm 或 pnpm。打开后在「设置 → 模型」配置 DeepSeek 或兼容模型服务。模型服务和插件下载需要按实际配置联网。

配置和会话默认位于 `%LOCALAPPDATA%\io.harnessspark.portable\profile`。WebView2 数据位于同一应用数据目录的 `webview`。可以用绝对路径环境变量 `HARNESS_SPARK_DATA_DIR` 隔离测试数据。首版加载官方 Web profile。Windows Computer Use helper 和 Electron 的原生桌面集成需要另行适配。

## 上游版本提醒与升级

1. **检查上游版本。** GitHub Actions 每天北京时间 09:23 检查官方 `@deepseek-ai/dsh` 的 npm 发布标签。发现比当前锁定版本更新的版本后，会创建 Issue 并分配给仓库维护者，同一版本只提醒一次。 [版本检查工作流](https://github.com/jy02505988/DSH-for-Winarm64/actions/workflows/check-dsh-upstream.yml)
2. **等待确认。** 收到提醒后，便携包继续使用现有锁定版本。仓库维护者确认升级后，再更新 npm 依赖和锁文件。
3. **验证和打包。** 更新依赖后运行 Windows ARM64 工作流，重新验证启动、终端、文件搜索和退出。全部通过后上传新的便携 ZIP 和 SHA-256 校验文件。 [ARM64 构建工作流](https://github.com/jy02505988/DSH-for-Winarm64/actions/workflows/windows-arm64.yml)

## 构建与验证

在 Windows ARM64 上使用 Node.js 24.22.3 ARM64、npm、Rust 1.99.1 MSVC、ARM64 MSVC Build Tools 和 Windows SDK。在项目目录用 PowerShell 7 执行：

```powershell
./scripts/build-portable.ps1 -Architecture arm64
./scripts/test-portable.ps1 -Archive dist/harness-spark-0.1.0-win-arm64.zip -Architecture arm64
```

CI 在 `windows-11-arm` 上运行相同流程，验证应用、Node 和 ripgrep 的 PE 架构，执行真实的 ConPTY 命令和 ripgrep 内容搜索，打开已认证的 WebView2 页面，再通过正常窗口关闭检查 Host 退出和端口释放。CDP 只由测试进程启用。测试通过才上传 ZIP 和 SHA-256。

本地 x64 对照构建可把脚本参数改成 `x64`，使用对应架构的 Node 和 MSVC。WebView2 的 GPU 行为和 RTX Spark 的待机、睡眠恢复属于实机验收项。
