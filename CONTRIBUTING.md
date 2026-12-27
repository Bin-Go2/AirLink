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

## 5　发布在线实验室

[GitHub Pages](https://bin-go2.github.io/AirLink/) 从独立的 `gh-pages` 分支根目录发布，目录内的 `.nojekyll` 保留原始静态文件。源码在 `main`。常规提交会检查网页，站点在更新 `gh-pages` 后发布。离线版继续使用 `Start.html`。

`python tools/pages.py run/site` 生成一份静态站点，目标目录须为新目录。脚本只复制指定的应用、手册和资料。它会核对合成片的 SHA-256，将它嵌入练习页面，并检查站内链接能否从项目子路径访问。发布前执行 `python tests/pages_smoke.py`，测试在本机临时目录进行，无需生产站点。

发布维护者可在已通过检查的 `main` 根目录执行下列命令。使用新的工作树目录并检查待提交的文件。若有移除的页面，在发布分支中核对后同步移除，避免旧地址继续返回过期内容。

```sh
git fetch origin gh-pages
git worktree add --detach ../airlink-publish origin/gh-pages
python tools/pages.py run/pages-build
cp -R run/pages-build/. ../airlink-publish/
git -C ../airlink-publish add --all
git -C ../airlink-publish diff --cached --stat
git -C ../airlink-publish commit -m "Update AirLink web lab"
git -C ../airlink-publish push origin HEAD:gh-pages
```

在 [Actions](https://github.com/Bin-Go2/AirLink/actions) 中确认 Pages 部署完成，再从同一源码版本运行 `python tests/pages_smoke.py --live`。该选项会访问公开站点并核对页面内容。不要把整个源码目录、私有录像、采集输出或令牌复制到发布分支。
