# 开发、验证与贡献 · Contributing

欢迎中文或英文讨论。遇到问题请附版本、平台、最小复现、实际结果、预期结果与单位。影响图传模型的变更需要说明证据、适用条件及失败时应留空的量。请使用合成样例，项目不接收未脱敏的真实飞行日志、设备标识或原始射频内容。

Issues and pull requests in English or Chinese are welcome. Use synthetic fixtures or explicitly redistributable, de-identified data. State units, assumptions, and the evidence behind model changes. Keep field validation claims separate from software tests.

## 1　环境

推荐 Node.js 24、Python 3.12、Git。网页已构建，修改源码才需要安装依赖。完整测试还需要 FFmpeg 6+（含 libx264）、ffprobe、C 编译器、可用的 Chromium 与中日韩字体。硬件不参与默认测试。下列命令在新克隆的仓库根目录执行。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt -r measure/requirements-test.txt
npm ci
npm run check
npm test
npm run build
```

Windows PowerShell 使用 `py -3.12 -m venv .venv` 和 `.\.venv\Scripts\Activate.ps1`。Python 脚本可直接用 `python` 调用。Linux 伪串口、UHD 与 ARM 交叉编译检查请在对应平台执行。

## 2　测试与复算

```sh
python -m unittest discover -s tests -p "test_o4*.py" -v
python tools/verify.py
python tools/check_video.py
python tools/check_holdout.py
python tools/o4_verify.py

cd measure
python -m unittest discover -s tests -v
python -m rfmeasure demo ../run/example
python -m tools.rehearsal ../run/practice
python -m analysis.stress ../run/study
cd ..
```

输出目录每次都要使用新名称。四个独立计算脚本会刷新 `results/` 中的对应报告。O4 的公开记录复算使用仓库内已有的派生数据。复现原始资料处理流程另见 [O4 方法](docs/o4.md) 与[仿真指南](USER_GUIDE.zh-CN.md)。重新生成校验值前先明确哪些输入发生变化。不要通过改动参考结果来消除失败的检查。

安装系统 Chromium 或执行 `python -m playwright install chromium` 后，可以运行端到端检查。浏览器必须支持练习片的 H.264 播放。依赖系统解码器的测试优先使用系统 Chromium。

```sh
python tests/project_hub.py
python tests/pages_smoke.py
python tests/browser_smoke.py
python tests/o4_browser.py
cd measure
python tests/design.py
python tests/viewer.py ../run/example/report/timeline.html
python tests/video_viewer.py ../run/practice
cd ..
```

## 3　项目结构

| 目录 | 维护重点 |
| --- | --- |
| `src/engine` | 传播、干扰、服务、视频、校准和独立验证 |
| `src/o4` 与 `src/field` | 实证统计、分组盲测、光学与人工复核 |
| `src/ui` 与 `src/worker.ts` | React 工作台与仿真线程 |
| `tools`、`tests` | CLI、资料处理、独立复算及浏览器检查 |
| `measure/rfmeasure`、`measure/firmware` | 外部观测、标定和 Pico 采样 |
| `measure/lab` | GPL-3.0-or-later 实验室接收机扩展 |
| `docs`、`results`、`examples` | 技术资料、固定结果、可复现输入 |
| `dist` | 由 `npm run build` 生成的可直接运行文件 |
| `web/index.html.in`、`tools/pages.py` | 在线首页、公开文件清单、项目子路径与合成视频嵌入 |

请同时提交构建后的变更。修改 `src/field` 时构建程序会同步更新 `dist/O4-Field.html` 与 `measure/O4-Field.html`。脚本共享的 RF8 命令以 [measure/README.md](measure/README.md) 为准。固件和双接收机有独立构建说明，见 [Pico](measure/docs/Hardware.md) 和 [UHD](measure/lab/README.md)。

## 4　提交与打包

1. 从最新 main 建立主题分支，完成代码和相应的测试。文档中的公开数字应给出来源、单位和适用条件。
2. 检查 `git diff --cached --stat` 和逐文件内容。勿加入账号配置、现场录音录像、行程、私有参数或平台生成的缓存。
3. 提交文件清单有增删时，先按文件添加到 Git 暂存区，然后运行 `python tools/release.py --refresh`，核对并暂存 `tools/release-files.txt`。脚本只纳入审阅后的在库文件。未跟踪素材不进入发行包。
4. 运行 `python tools/release.py --check`。发行维护者可执行 `python tools/release.py --output ../release`。使用不存在的目录。完整包、离线应用包和 RF8 独立包均带文件摘要。
5. 提交 Pull Request，说明使用的命令、通过结果和未能执行的硬件测试。提交的原创改动应与对应文件的许可证一致。

### GitHub 发行流程

发布维护者在 main 检查通过后，先建与 `package.json` 版本匹配的草稿，目标必须填完整的提交 SHA。推送同一提交的 `vX.Y.Z` 标签后，[附件工作流](.github/workflows/release.yml)会检查版本和目标提交，从该标签重建并核验三个压缩包，只向匹配的草稿添加文件。已有同名文件仅进行内容比对，不会覆盖。工作流不负责正式发布。维护者复核 SHA-256、试用下载内容和检查说明后再公开发行版。

## 5　自动发布在线实验室

向 `main` 推送或合并代码就会触发 [AirLink checks](https://github.com/Bin-Go2/AirLink/actions/workflows/checks.yml)。发布使用同次运行中通过检查的文件，无需手动复制到发布分支，也无需设置个人访问令牌。离线发行版仍按第 4 节单独发布。

1. `reproduce` 只读检出源码，执行类型检查、构建、仿真与测量测试、打包检查及浏览器测试。网页检查在项目子路径下运行，覆盖首页与六个工具。PR 只做检查。
2. 主仓库 `main` 通过检查后，Actions 将已验证的站点保存为当次运行的构建产物，保留 7 天。只允许公开页面、指定资料、`.nojekyll` 和自动生成的 `version.json`。合成练习片在嵌入前会核对 SHA-256。
3. `Publish and verify GitHub Pages` 串行发布，按产物 ID 获取同一次运行的文件，校验摘要与来源提交。若 `main` 已有更新的提交，旧任务会跳过推送。该任务仅用 GitHub 自带的 `GITHUB_TOKEN` 获得仓库内容与 Pages 写权限，保留 `gh-pages` 提交历史。
4. GitHub Pages 使用 `Deploy from a branch → gh-pages → / (root)`。推送后，工作流先按发布分支的提交号查看 Pages 构建状态。如果约 20 秒后仍没有对应构建或构建已报错，才会补发一次请求。构建完成后，部署任务会等待[线上版本清单](https://bin-go2.github.io/AirLink/version.json)更新，并逐一比对公网首页、应用和资料。全部一致后才显示成功。

### 核对与恢复

- 对比[版本清单](https://bin-go2.github.io/AirLink/version.json)中的 `commit` 与 [main 最新提交](https://github.com/Bin-Go2/AirLink/commits/main/)的完整 SHA。清单里的 `files` 是各公开文件的 SHA-256。`gh-pages` 分支有独立的提交号。
- 测试失败时不会发布，修复后重新推送即可。若部署或公网核验失败，先查看 [Actions 日志](https://github.com/Bin-Go2/AirLink/actions/workflows/checks.yml)和 [Pages 构建记录](https://github.com/Bin-Go2/AirLink/actions/workflows/pages/pages-build-deployment)。发布失败可能发生在分支推送之后，请用清单确认实际在线版本。
- 短暂故障恢复后，可在 `Actions → AirLink checks → Run workflow` 选择 `main`，重新检查并发布当前版本。需要回退时，在 `main` 上还原出问题的变更并通过检查。请勿手动编辑 `gh-pages`，下次发布会同步移除未列入构建的文件。
- 本机使用 `python tools/pages.py run/site` 创建新目录，或运行 `python tests/pages_smoke.py` 在临时目录检查。要从与线上相同的源码验证真实交互，运行 `python tests/pages_smoke.py --live`。不要提交真实录像、采集输出、令牌或个人数据。
