# FlowCheck

选一张图，看它自带的配方。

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

## 找回来

图板页右上角是搜索。搜文件名、备注、底模名、LoRA 名、正反向提示词、尺寸、格式、图板名都行；空格分开多个词就是"都要命中"。结果分「图板」「图片」两组，搜底模能顺带把装了这张图的板找出来。

## 三种用法

| 用法 | 怎么来 |
|---|---|
| 安卓 APK | 到 Releases 下载 `FlowCheck-1.0.1.apk`，装的时候允许「未知来源」 |
| iPhone / 电脑 | 打开网页版 → 分享 → 添加到主屏幕 |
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
```

## 打包 APK

需要 JDK 21 和 Android SDK（build-tools 35 / platform 35）。

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleRelease
```

产物在 `android/app/build/outputs/apk/release/app-release.apk`。

签名用的 keystore 在 `android/keystore/`，**已被 .gitignore 排除**。丢了它就没法再发能覆盖安装的新版本，务必备份。

## 版本号只有一个来源

不手改。谁说了算：

1. 当前提交正好打在 GitHub 的 tag 上（`v1.0.1` / `1.0.1`）→ 用它，开头的 `v` 不算
2. 在 tag 之后又提交、还没打新 tag → **沿用最近那个 tag**（退回旧号会让 `versionCode` 变小，手机不认）
3. 一个 tag 都没有（或这台机器不是 git 仓库）→ 用 `version.json` 里那个数

`npm run build` 时算一次，结果落到三处消费方，不用管：

| 落点 | 谁读 |
|---|---|
| `src/app/version.gen.js` | 界面（设置 → 关于） |
| `build-version.json` | `android/app/build.gradle`，作为 `versionName` / `versionCode` |
| `package.json` 的 `version` | npm 自己看，顺手对齐 |

`versionCode` 由版本换算，不是手写的：`1.0 → 10000`、`1.0.1 → 10001`、`1.2.3 → 10203`。安卓要求它只增不减，按号算就不会倒退，也不会撞号。

发新版就两步：GitHub 打 tag → 本地 `git fetch --tags` 再 `npm run build`。产物版本自己就对上了。

## 目录

```
src/core/     解析层，只依赖标准 Web API，不碰 DOM
src/app/      界面、存储、参数卡
test/         测试 + 造假图的脚本
tools/        图标生成、无头浏览器截图、静态自检
android/      Capacitor 套壳工程
```

## 几条不能破的规矩

- 界面不引任何在线资源（字体用系统字体 + 内联的 2.5KB 像素字，图标是内联 SVG），断网必须完整可用
- 中英文两边必须同时加：缺一边会露 key，一眼看得见

## 许可

MIT，全文见 [LICENSE](LICENSE)。版权所有 © 2026 wotor。

作者、版权、许可和界面上的三行声明是同一份信息：名字只在 `src/app/state.js` 的 `AUTHOR` 常量里写一次。
