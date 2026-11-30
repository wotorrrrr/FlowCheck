# FlowCheck

> 选一张图，看它自带的配方；看完按主题收进图板，图多了也找得回来。

<!-- 维护说明（GitHub 上看不到这段注释）：
     这份是代码层说明，维护人 = BUILD（见上一层 `../roles/BUILD.md`）。
     项目入口、三角色分工、文档地图在 `../START-HERE.md`；本目录是 GitHub 仓库根，别把上层的 md 传上来。 -->


出图软件会把配方写进图片文件里：底模、LoRA、提示词、步数，以及 ComfyUI 工作流的节点和数据。这个工具就是把它们读出来——识别图片自带的信息。

<p align="center">
  <img src="docs/screens/home.png" width="200" alt="首页">
  <img src="docs/screens/result.png" width="200" alt="配方">
  <img src="docs/screens/params.png" width="200" alt="参数">
  <img src="docs/screens/empty.png" width="200" alt="无配方">
</p>
<p align="center">
  <img src="docs/screens/home-en.png" width="200" alt="首页（英文）">
  <img src="docs/screens/english.png" width="200" alt="配方（英文）">
  <img src="docs/screens/settings.png" width="200" alt="设置（英文）">
  <img src="docs/screens/search.png" width="200" alt="搜索">
</p>

## 它能读什么

| 格式 | 内容 |
|---|---|
| PNG | `tEXt` / `zTXt` / `iTXt` 里的 ComfyUI 工作流、A1111 参数 |
| JPEG | EXIF 的 `UserComment` / `ImageDescription`、XMP、文件尾的明文参数 |
| WebP | RIFF 里的 EXIF 块和 XMP 块 |

两套参数都认：

- **ComfyUI**：不认节点名字，只认数据形状。别人改过节点名、用了自定义节点，一样能读。LoRA 支持「一串对象」「name + strength 分开写」「`lora_name_1` 这种堆栈」「`<lora:名字:0.4>` 标签」四种写法。
- **A1111 / Forge**：`Steps: 20, Sampler: Euler a, Model: xxx` 那一套纯文本。

读不到时会说清楚为什么——图是好的，只是普通发送、截图、平台存图都会把这段信息洗掉。

## 中英双语

设置里「语言 / Language」一键切换，跟着上次的选择记住。界面文字全走一张文案表（`src/app/i18n.js`），**数据不翻**——图板名、文件名、提示词原文、参数值永远保持原样。

缺译时界面直接显示 key 本身，不会悄悄变空白。参数卡按生成那一刻的语言出图。

## 图板：按主题收起来

读完的图不用只躺在历史里。图板页右上角「+」新建一块板、起个名字（「晨雾与站台」「人像练习」都行），保存时选它——同一主题的图就收在一处，板的封面直接是板里的图。

板名和板里的图都能改、能删。**删板不删图**：板没了，图退回「全部」，随时还能再收一次。

<p align="center">
  <img src="docs/screens/boards.png" width="200" alt="图板">
  <img src="docs/screens/board.png" width="200" alt="板内">
  <img src="docs/screens/search-boards.png" width="200" alt="搜板名">
</p>

## 找回来

图板页右上角是搜索。搜文件名、备注、底模名、LoRA 名、正反向提示词、尺寸、格式、图板名都行；空格分开多个词就是"都要命中"。结果分「图板」「图片」两组，搜底模能顺带把装了这张图的板找出来。

## 深色 / 浅色

深色是主视觉，默认跟着系统走（系统没表态就是深色）；浅色在白天户外更看得清。设置里一键切，记住上次的选择——两套是逐屏调过的，不是把颜色反过来。

<p align="center">
  <img src="docs/screens/boards.png" width="200" alt="图板（深色）">
  <img src="docs/screens/boards-light.png" width="200" alt="图板（浅色）">
</p>

## 三种用法

| 用法 | 怎么来 |
|---|---|
| 安卓 APK | 到 [Releases](https://github.com/wotorrrrr/FlowCheck/releases) 下载最新的 `.apk`，装的时候允许「未知来源」 |
| iPhone / 电脑 | 打开网页版[https://wotorrrrr.github.io/FlowCheck/)|网页版（iPhone / 电脑）

| 源码自己跑 | 见下面 |

## 本地跑起来

```bash
npm install
npm run build          # 产出 dist/index.html（样式和脚本全内联，单文件）
npx serve dist         # 或者任意静态服务器，不能用 file:// 打开
```

跑测试：

```bash
npm test               # 52 项，含真图、假图、各种边界
node tools/check.mjs   # 静态自检：图标名、按钮动作有没有对应实现
node tools/audit-acts.mjs  # 按钮对账：模板里挂的动作 vs main.js 里的分支，死按钮退出码 1
node tools/probe-note.mjs  # 备注能不能编辑：真点、真打字、真保存，顺便出 shots/20-备注-弹窗.png
node tools/probe-update.mjs  # 检查更新四态：拦截请求，同号/高号/连不上/慢 1.5 秒各走一遍，不靠真网络
node tools/probe-inset.mjs   # 安全区：塞 42/41 的 env(safe-area-inset-*)，量「缩略图底 → 导航顶」是不是 12
                             # （网页里 env 恒为 0，不加这一道，真机压导航这类错永远测不出来）
```

## 打包 APK

需要 JDK 21 和 Android SDK（build-tools 35 / platform 35）。

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleRelease
```

产物在 `android/app/build/outputs/apk/release/app-release.apk`。

## 目录

```
src/core/     解析层，只依赖标准 Web API，不碰 DOM
src/app/      界面、存储、参数卡
test/         测试 + 造假图的脚本
tools/        图标生成、无头浏览器截图、静态自检
android/      Capacitor 套壳工程
```

## 许可

MIT，全文见 [LICENSE](LICENSE)。版权所有 © 2026 wotor。
