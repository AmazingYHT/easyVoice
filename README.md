# EasyVoice 🎙️

## 项目简介 ✨  

**EasyVoice** 是一个开源的文本、小说智能转语音解决方案，旨在帮助用户轻松将文本内容转换为高质量的语音输出。  

- **一键生成语音和字幕**

- **AI 智能推荐配音**

- **完全免费，无时长、无字数限制**

- **支持将 10 万字以上的小说一键转为有声书！**

- **流式传输，多长的文本都能立刻播放**

- **支持自定义多角色配音**

- **支持渠道扩展：小米 MiMo、OpenAI 兼容、Google Cloud TTS**

- **支持整本小说转有声书（章节选择、后台任务、实时进度）**

无论你是想听小说、为创作配音，还是打造个性化音频，EasyVoice 都是你的最佳助手！

**你可以轻松的将 EasyVoice 部署到你的云服务器或者本地！**

## 体验一下

[easyvoice.ioplus.tech](https://easyvoice.ioplus.tech)

## 核心功能 🌟

- **文本转语音** 📝 ➡️ 🎵  
  一键将大段文本转为语音，高效又省时。
- **流式传输** 🌊  
  再多的文本，都可以迅速返回音频直接开始试听！
- **多语言支持** 🌍  
  支持中文、英文等多种语言。  
- **字幕支持** 💬  
  自动生成字幕文件，方便视频制作和字幕翻译。  
- **角色配音** 🎭  
  提供多种声音选项，完美适配不同角色。  
- **自定义设置** ⚙️  
  可调整语速、音调等参数，打造专属语音风格。  
- **AI 推荐** 🧠  
  通过 AI 智能推荐最适合的语音配置，省心又贴心。  
- **试听功能** 🎧  
  生成前可试听效果，确保每一句都如你所愿！  
- **渠道管理** 🔌  
  内置 EasyVoice（Edge TTS）、小米 MiMo 与 Google Cloud TTS，也可添加 OpenAI 兼容渠道；API Key 在服务端加密保存。  
- **小说转有声** 📚  
  扫描/导入本地 `.txt` / `.epub` / `.pdf` / `.mobi` / `.docx` / `.doc` / `.chm` 小说与 `.zip` / `.rar` 压缩包（包内每个小说文件单独成书），选择章节生成 MP3，支持后台任务、实时进度与试听下载；EPUB / DOCX / CHM 按需流式解析，插图/视频版大文件（数百 MB）也能扫描。  

## Screenshots📸

![Home](./images/readme.home.jpg)
![Generate](./images/readme.generate.jpg)

## 快速开始 🚀

### 1. 通过 docker 运行

#### 方式一：使用远端镜像（推荐）

```bash
# 极简运行，你可以通过 -e 指定环境变量
# data 目录用于保存渠道配置（含加密后的 API Key），务必挂载，否则容器重建后配置丢失
docker run -d -p 3000:3000 \
  -e CHANNELS_SECRET=<用 openssl rand -hex 32 生成的随机串> \
  -v $(pwd)/audio:/app/audio \
  -v $(pwd)/data:/app/data \
  -v $(pwd)/novel-data:/app/novel-data \
  -v $(pwd)/novel-output:/app/novel-output \
  cosincox/easyvoice:latest
```

or 将仓库克隆到本地，使用 Docker Compose 一键运行（已包含 `data`、`novel-data`、`novel-output` 挂载，`CHANNELS_SECRET` 从 `.env` 读取）：

```bash
docker compose up -d
```

该方式使用 [docker-compose.yml](./docker-compose.yml)，会拉取 `cosincox/easyvoice:latest`（配置了 `pull_policy: always`，每次启动都会检查远端最新镜像）。

#### 小说书库挂载（可挂多个目录）

两个 compose 文件里书库挂载默认是注释示例，按需启用；下面两种方式可以混用：

- 方式 A（推荐，零配置）：挂进默认书库的子目录，扫描默认书库即可（默认目录会递归扫描子目录）：

  ```yaml
  volumes:
    - D:/Books:/app/novel-data/library/books
    - /mnt/nas/novels:/app/novel-data/library/nas
  ```

- 方式 B：挂到任意容器路径，然后在页面「扫描本地书籍」里逐个添加这些路径（如 `/books`、`/books2`）：

  ```yaml
  volumes:
    - ./books:/books
    - ./books2:/books2
  ```

- 方式 C：只有一个书库，想让它就是「默认书库」（弹窗里显示为默认，不用手动添加）：
  - C1：把宿主机目录挂到默认库路径上（`novel-data` 其余数据不受影响）：

    ```yaml
    volumes:
      - /mnt/nas/novels:/app/novel-data/library:ro
    ```

  - C2：或保留任意容器路径，用环境变量把默认目录指过去（仓库自带的两份 compose 已转发该变量，写进 `.env` 即可；自己精简的 compose 需加一行 `- NOVEL_LIBRARY_DIR=${NOVEL_LIBRARY_DIR:-}` 或直接 `- NOVEL_LIBRARY_DIR=/books`）：

    ```yaml
    volumes:
      - /mnt/nas/novels:/books:ro
    environment:
      - NOVEL_LIBRARY_DIR=/books
    ```

- 多目录部署时保持 `NOVEL_LIBRARY_DIR` 默认值，只在页面的书库列表里添加额外目录——它只**替换**默认目录，不会让多个挂载点自动生效

#### 方式二：在 Linux 机器上本地构建镜像

需要 Docker（含 BuildKit）+ Compose v2；镜像内已安装 ffmpeg，宿主机无需额外准备：

```bash
docker compose -f docker-compose.build.yml up -d --build
```

修改源码后重新执行上述命令即可（`--build` 会重新构建）。说明：

- 构建使用仓库根目录的 [Dockerfile](./Dockerfile)，产物镜像为 `easyvoice:latest`（与远端的 `cosincox/easyvoice:latest` 是两个不同镜像）；端口、挂载、环境变量与方式一完全一致。
- 构建上下文由 [.dockerignore](./.dockerignore) 控制，已排除 `node_modules`、`dist`、`audio`、`data`、`novel-data`、`novel-output` 等目录，避免把本机数据或依赖打进镜像。
- 默认从 npmmirror（`https://registry.npmmirror.com`）下载 npm 依赖，适配国内网络。需要官方源、私有源或内网 mirror 时用环境变量覆盖：

  ```bash
  NPM_REGISTRY=https://registry.npmjs.org docker compose -f docker-compose.build.yml up -d --build
  ```

  直接用 `docker build` 时传 `--build-arg NPM_REGISTRY=...`；服务器需要走代理时，请为 Docker daemon 配置代理，或传 `--build-arg HTTPS_PROXY=...`。
- 基础镜像固定为 `node:24.23.0-alpine3.24`（Node 24 LTS），不再使用滚动 tag，避免不同时间构建出的镜像体积/行为漂移。升级时改 [Dockerfile](./Dockerfile) 里两处 `FROM`，新版本从 [docker-library/official-images 的 library/node](https://github.com/docker-library/official-images/blob/master/library/node) 里挑 `24.x.y-alpine3.xx`；需要绝对可复现时可再追加 `@sha256:<digest>` 固定镜像摘要。
- 最终镜像**不再在容器里跑 `pnpm install`**：构建阶段用 `pnpm deploy` 按 `pnpm-lock.yaml` 生成纯生产依赖目录再拷入。同一 commit 重复构建的依赖版本一致（此前运行时安装不按 lockfile 走，会随构建日期漂移），镜像也不再下载 pnpm。
- 想保留回滚点：每次构建成功后给镜像打一个带日期的 tag，例如 `docker tag easyvoice:latest easyvoice:0.0.23-20261204`；新版本有问题时把 compose/面板里的镜像名改回旧 tag 重建即可。
- 如果你不使用本仓库的 `docker-compose.build.yml`，而是自己写 compose 引用本地构建的镜像，必须关掉拉取策略，否则会报 `pull access denied for easyvoice`：

  ```yaml
  services:
    easyvoice:
      image: easyvoice:latest
      pull_policy: never   # 或不写这一行；本地镜像不要用 always
  ```

  `pull_policy: always` 只适用于远端镜像 `cosincox/easyvoice:latest`。用面板（如 1Panel、Portainer、宝塔）部署时，同样要关闭「总是拉取镜像 / Always pull image」。
- 两个 compose 文件使用同一个容器名 `easyvoice`，切换方式时容器会被自动重建，**请勿同时启动**；数据卷不变，切换不会丢失渠道配置。
- 只装了独立 `docker-compose` 命令的机器，把上面的 `docker compose` 换成 `docker-compose` 即可。

### 2. 本地运行项目（需要 Node.js 20 及以上，推荐 24 LTS；参考：[安装 Node.js](https://zhuanlan.zhihu.com/p/442215189)）

```bash
# 开启/安装 pnpm
corepack enable
# 或者使用 npm 安装 pnpm
npm install -g pnpm

# 克隆仓库
git clone git@github.com:cosin2077/easyVoice.git
cd easyVoice
# 安装依赖
pnpm i -r

# 开发模式
pnpm dev

# 生产模式
pnpm build
pnpm start
```

### 3. 生成的音频、字幕保存位置

- Docker 部署： 保存在挂载的 `audio` 目录下
- Node.js 运行保存在 `./packages/backend/audio` 目录下

### 4. 配置与数据目录

| 内容 | 默认位置（Node.js） | 容器内位置 | 是否需挂载 |
| --- | --- | --- | --- |
| 渠道配置（含加密 API Key） | `packages/backend/data/channels.json` | `/app/data` | 需要，否则重建容器后丢失 |
| MiMo 克隆参考音频 | `packages/backend/data/voice-refs/` | `/app/data/voice-refs` | 随 `/app/data` 一起挂载 |
| 内置默认（Edge 预设或指定渠道） | `packages/backend/data/easyvoice.json` | `/app/data/easyvoice.json` | 随 `/app/data` 一起挂载 |
| 小说书库与生成记录 | `packages/backend/novel-data/` | `/app/novel-data` | 需要 |
| 小说有声输出 | `novel-output/<书名>/<时间>/` | `/app/novel-output` | 需要 |
| 音频与字幕 | `packages/backend/audio/` | `/app/audio` | 需要 |

渠道 API Key 使用 **AES-256-GCM** 加密保存，加密密钥来自环境变量 `CHANNELS_SECRET`；未配置时回退为自动生成的 `data/channels.key`（仅建议本地开发使用）。

## 高级

### 插入停顿（静音）

在文本里写停顿标记，会在该位置插入**真实静音**（不是用省略号凑），字幕时间轴会同步顺延，SRT 里也不会出现标记文字。单个停顿最长 30 秒。

```text
春江潮水连海平，(((停顿3秒)))海上明月共潮生。
(((暂停1.5秒)))  (((静音2秒)))  (((pause 2s)))  [pause:500ms]  <break time="2s"/>
```

网页、`/generate`、`/createStream`、`/generateJson`（每个 `text` 里都可以写）均支持。

### 数字读法

数量、金额、小数、年份、日期（如 `300元`、`2000人`、`1.5倍`、`2024年10月20日`）交给 Edge 按正常数字读法朗读。中文里**像编号的数字**会逐位读出：

- 前面有关键字：`股票代码601012`、`手机尾号8888`、`订单号20241020123456`、`验证码4821`
- 括号里的 5 位以上数字：`隆基绿能（601012）`
- 以 0 开头的 4 位以上数字：`000001`
- 7 位以上、后面不跟单位的数字：手机号、单号等

逐位读只影响发音，字幕里仍显示原文数字（`601012`，不会变成 `六零一零一二`）。

### 命令行生成并保存字幕（SRT）

`/generateJson` 和 `/createStream` 直接返回 MP3 流，响应头 `x-generate-tts-id` 是文件名（URL 编码）。把扩展名换成 `.srt` 就能下载对应的字幕：

```bash
curl -sS -D headers.txt -o output.mp3 -X POST http://localhost:3000/api/v1/tts/createStream \
  -H "Content-Type: application/json" \
  -d '{"text":"你好，这是一段命令行生成的语音。(((停顿1秒)))再见。","voice":"zh-CN-XiaoxiaoNeural"}'
ID=$(grep -i '^x-generate-tts-id' headers.txt | cut -d' ' -f2 | tr -d '\r')
curl -sS -o output.srt "http://localhost:3000/api/v1/tts/download/${ID%.mp3}.srt"
```

短文本（不超过 `DIRECT_GEN_LIMIT`）也可以用 `/generate`，返回的 JSON 里直接带 `file` 和 `srt` 文件名。

### 角色自定义

启动服务后尝试在命令行运行下述命令：

```bash
curl -X POST http://localhost:3000/api/v1/tts/generateJson \
  -H "Content-Type: application/json" \
  -d '{
  "data": [
    {
      "desc": "徐凤年",
      "text": "你敢动他，我会穷尽一生毁掉卢家，说到做到",
      "voice": "zh-CN-YunjianNeural",
      "volume": "40%"
    },
    {
      "desc": "姜泥",
      "text": "徐凤年，你快走，你打不过的",
      "voice": "zh-CN-XiaoyiNeural"
    },
    {
      "desc": "路人甲",
      "text": "他可是堂堂棠溪剑仙，这小子真是遇到强敌了",
      "voice": "zh-CN-XiaoniNeural",
      "volume": "-20%"
    },
    {
      "desc": "路人乙",
      "text": "这小子真是不知死活，竟然敢挑战卢白撷",
      "voice": "zh-TW-HsiaoChenNeural",
      "volume": "-20%"
    },
    {
      "desc": "旁白",
      "text": "面对棠溪剑仙卢白撷的杀意，徐凤年按住剑柄蓄势待发，他将姜泥放在心尖上，话锋一句比一句犀利，威逼利诱的要求卢白撷放姜泥一条生路。卢白撷也是不撞南墙不回头的人，他与西楚有深仇大恨不得不报...",
      "voice": "zh-CN-YunxiNeural",
      "rate": "0%",
      "pitch": "0Hz",
      "volume": "0%"
    },
    {
      "desc": "旁白",
      "text": "卢白撷凝聚剑气，剑光如虹，直指姜泥。剑气快到姜泥的时候，竟然被一颗小石子打破！万千剑气瞬间消散。居然就是刚刚进入山门的青衣男子。卢白撷心中警铃大作，再次凝结千万水剑想要先下手为强，青衣男子竟然一只手就挡下了，随之飓风盘起，竟然有山呼海啸之势，众人分分被逼退。随后的打斗，青衣男子每一步都精准预测了卢白撷的动作，卢白撷心中惊骇不已。",
      "voice": "zh-CN-YunxiNeural",
      "rate": "0%",
      "pitch": "0Hz",
      "volume": "0%"
    },
    {
      "desc": "卢白撷",
      "text": "人心入局，观子无敌，棋局未央，棋子难逃。你是！？ 曹长卿！",
      "voice": "zh-CN-YunyangNeural",
      "rate": "-2%",
      "pitch": "2Hz",
      "volume": "10%"
    }
  ]
}' \
-o output.mp3

```

你将看到output.mp3文件的生成，并立即可以播放。单条 `text` 很长时会自动切成多段合成，不会再触发 Edge 单次 10 分钟的上限；字幕的获取方式见上文「命令行生成并保存字幕」。

#### 参数说明

- text: 你需要转语音的文字。
- voice: 你需要用到的声音，参考：[支持的声音列表](./packages/backend/src/llm/prompt/voiceList.json)
- rate: 语速调整，百分比形式，默认 +0%（正常），如 "+50%"（加快 50%），"-20%"（减慢 20%）。
- volume: 音量调整，百分比形式，默认 +0%（正常），如 "+20%"（增 20%），"-10%"（减 10%）。
- pitch: 音调调整，默认 +0Hz（正常），如 "+10Hz"（提高 10 赫兹），"-5Hz"（降低 5 赫兹）。

### 小说转有声

1. 将 `.txt` / `.epub` / `.pdf` / `.mobi` / `.docx` / `.doc` / `.chm` 小说或 `.zip` / `.rar` 压缩包放进扫描目录（`NOVEL_LIBRARY_DIR`，默认 `novel-data/library`），或在页面中导入；压缩包内的每个小说文件会单独成为一本书（扫描版 PDF 与 HUFF/CDIC 压缩的 MOBI 暂不支持）
   - 书库支持**多个扫描目录**：在「扫描本地书籍 → 书库目录」里可以添加/移除多个路径（保存在 `novel-data/library.json`）。Docker 部署时，推荐把宿主机目录挂到默认书库的子目录，扫描默认目录即可（如 `-v D:/Books:/app/novel-data/library/books`）；也可以挂到任意容器路径后在页面中逐个添加（如 `-v D:/Novels:/novels` 后添加 `/novels`）。
   - 扫描在**后台任务**中执行：书架顶部会常驻进度横幅（遍历目录 → 解析书籍），关闭弹窗或刷新页面后进度仍会继续显示；可以随时「停止扫描」，已入库的书目不受影响，本次未提交的进度直接丢弃。
   - 大书库（几十万文件）也可以直接扫：单次遍历上限 20 万个文件（达到上限会在结果里提示被截断），已入库且文件未变动的书会跳过解析、只增量更新；超大 PDF/压缩包解析内存不足时调大 `NODE_MAX_OLD_SPACE_MB`。书架在服务端分页，文件夹卡片和书籍卡片共用一个分页窗口（每页 48/96/192，分页条常驻），即使根目录下有几千个子文件夹也只渲染当前页，十万级书目也不卡。
   - 书架搜索框按书名、作者、路径过滤；旁边的排序下拉支持书名、作者、字数、章节数、文件大小、添加时间、最近修改（文字按拼音升序，数字和时间默认从大到小）。排序时文件夹和压缩包会按内部汇总值（字数/章节/大小求和、时间取最新）与单本书一起混排，卡片上直接显示汇总值；排序偏好记在浏览器本地，刷新后保留。
2. 打开「小说转有声」→ 书架 → 选择书名，勾选要生成的章节
3. 选择渠道与音色，设置每 N 章合成一个文件，点击「生成 MP3」
4. 任务在后台执行（可离开页面），进度按章节与分段实时更新；完成后可试听、下载，文件保存到 `NOVEL_OUTPUT_DIR`

- 内置 EasyVoice 渠道按段落智能分角，支持多音色与停顿标记；自定义渠道按文本长度自动分块合成
- 生成记录可以清理，已生成的音频文件会保留在输出目录中
- 输出目录支持多个：默认目录固定不可移除，生成前可在下拉框切换；也可以直接在输入框里手填路径（绝对路径，或相对项目根目录），任务**成功生成后会自动记住**该目录并出现在「管理」列表中。点「管理」可添加/移除目录（添加时目录必须已在服务器上存在，Docker 部署需先把宿主机目录挂载进容器，再添加容器内路径），列表保存在 `novel-data/output-dirs.json`

### 接入其他 TTS 服务（渠道管理）

在页面右上角进入「设置 → 渠道设置」（`/settings`）。保存后，生成语音页与小说转有声页都会直接列出这些渠道：

| 渠道 | 说明 |
| --- | --- |
| EasyVoice（预设语音 / 默认） | Edge TTS，免费；支持语速/音调/多角色与字幕。保存默认后显示为「EasyVoice（默认）」 |
| Google Cloud TTS（内置） | 在「内置渠道」中填写 API Key 后可用，需先在 Google Cloud 控制台启用 Text-to-Speech API |
| 小米 MiMo（内置） | 在「内置渠道」中填写 API Key 后使用；支持基础音色、声音克隆、声音设计（保存后会固定设计音色） |
| OpenAI 兼容 | 任何兼容 `POST {baseUrl}/audio/speech` 的服务，模型与音色都可填写厂商自定义 ID |

使用要点：

- API Key 在服务端加密保存（`data/channels.json`），页面与接口都不会回显；编辑时 Key 留空表示保持不变
- 每个渠道都有「测试」按钮，可直接用已保存的 Key 合成一句测试语音
- 小米 MiMo 的声音克隆 / 声音设计会自动使用 MiMo 的专用模型；基础音色默认 `mimo-v2.5-tts`
- MiMo 声音设计每次调用都会生成新音色，因此「保存为默认」时会先用描述生成一小段样本（`data/voice-refs/mimo.design.mp3`），之后统一用该样本克隆，保证试听、生成与小说转有声的音色一致；修改描述并重新保存会重新生成样本
- 内置默认：在生成页任选一个渠道并调好配置后点击「保存为默认」（预设语音保存 Edge 参数；自定义渠道会同时写入该渠道并设为默认）。小说转有声页的内置渠道在未保存时显示为「EasyVoice（预设语音）」，保存后显示为「EasyVoice（默认）」。默认是 Edge 预设时沿用音色/语速/音量/音调；默认指定了某个渠道时，小说页会展示并直接按该渠道保存的音色 / 克隆 / 设计配置合成（保存在 `data/easyvoice.json`）
- 在「生成语音」页选好音色（MiMo 还可选声音克隆/声音设计）后点击「保存为默认」；默认音色、参考音频与声音描述会保存在服务端（参考音频在 `data/voice-refs/`），并同时写入该渠道
- 小说转有声页默认跟随「生成语音」页最后选中的渠道；自定义渠道会先载入服务端保存的音色，基础音色模式可在本页临时调整（只影响本次转换），克隆 / 设计模式只读展示渠道配置
- 「允许小说转有声」开关控制该渠道是否出现在小说页；关闭后仅在生成语音页可选
- 自定义渠道的 `baseUrl` 与 AI 推荐的 `openaiBaseUrl` 一样受 SSRF 防护限制（见下方「环境变量」）

## 技术实现 🛠️

- **前端**：Vue 3 + TypeScript + Element Plus 🌐  
- **后端**：Node.js + Express + TypeScript ⚡  
- **语音合成**：Microsoft Azure TTS（Edge） + OpenAI 兼容 + 小米 MiMo + Google Cloud TTS + ffmpeg 🎤  
- **部署**：Node.js + Docker + Docker Compose 🐳  

## 快速开发 🚀

1.克隆仓库

```bash
git clone https://github.com/cosin2077/easyVoice.git
```

2.安装依赖

```bash
pnpm i -r
```

3.启动项目

```bash
pnpm dev
```

4.打开浏览器，访问 `http://localhost:5173/`，开始体验吧！

## 环境变量 ⚙️

| 变量名              | 默认值                         | 描述                          |
|--------------------|-------------------------------|------------------------------|
| `PORT`             | `3000`                        | 服务端口                      |
| `OPENAI_BASE_URL`  | `https://api.openai.com/v1`   | OpenAI 兼容 API 地址          |
| `OPENAI_API_KEY`   | -                             | OpenAI API Key               |
| `MODEL_NAME`       | -                             | 使用的模型名称                 |
| `RATE_LIMIT_WINDOW`| `1`                           | 速率限制窗口大小（分钟）         |
| `RATE_LIMIT`       | `10`                          | 速率限制次数                   |
| `EDGE_API_LIMIT`   | `3`                           | Edge-TTS API 并发数           |
| `TASK_TTL_MS`      | `3600000`                     | `/create` 任务完成后可查询的保留时长（毫秒） |
| `ALLOW_PRIVATE_OPENAI_URL` | `false`               | 是否允许**用户在网页/API 中填写**的 OpenAI API 地址指向本机/内网（如 `http://127.0.0.1:11434/v1`、`192.168.x.x`）。仅在自托管、服务不对公网开放时设为 `true` |
| `CHANNELS_SECRET`  | -                             | 渠道 API Key 的服务端加密密钥（推荐必配，可用 `openssl rand -hex 32` 生成）。多实例部署必须保持一致；未配置时回退到自动生成的 `data/channels.key` |
| `NOVEL_LIBRARY_DIR`| `<项目>/novel-data/library`   | 默认小说扫描目录（递归扫描子目录），存放 `.txt` / `.epub` / `.pdf` / `.mobi` / `.docx` / `.doc` / `.chm` 小说及 `.zip` / `.rar` 压缩包；额外目录可在页面「扫描本地书籍」中再添加多个。普通文件单本上限 60MB（超过 50MB 的文件改为排队逐本解析，避免内存峰值叠加），EPUB / DOCX / CHM 因按需流式解析上限 2GB（插图/视频版大文件可直接扫描）。单库部署可直接指向挂载的容器路径（如 `/books`）作为「默认书库」；多目录部署时保持默认，把它指向某个挂载点只会**替换默认目录**，不会让多个挂载点自动生效 |
| `NOVEL_OUTPUT_DIR` | `<项目>/novel-output`         | 小说有声**默认**输出目录，可填绝对路径或相对项目根目录的路径；额外输出目录在页面生成选项的「管理」里添加（保存在 `novel-data/output-dirs.json`），Docker 部署需先把目录挂载进容器再添加容器内路径 |
| `NODE_MAX_OLD_SPACE_MB` | `512`                    | 仅 Docker（两个 compose 转发为 `NODE_OPTIONS=--max-old-space-size`）：限制 Node 堆上限以压低常驻内存；扫描超大 PDF/压缩包遇到内存不足时可调大（如 `1024`） |

- **AI 推荐**：同时配置了 `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`MODEL_NAME` 后，网页的「AI 推荐」里会显示「服务器已配置 AI：模型 · 域名」，Key 留空就能直接用（Key 不会下发到浏览器）。服务端 Key 只会发给 `OPENAI_BASE_URL`；用户自己填了别的 API 地址时，必须同时填自己的 Key。
- **API 地址安全（SSRF 防护）**：用户自己填写的 `openaiBaseUrl` 只能是 http/https 公网地址；指向本机、内网、链路本地、云厂商元数据（如 `169.254.169.254`）等地址会被拒绝（HTTP 400），服务端会先解析域名校验 IP，并把连接固定到校验过的 IP（防 DNS rebinding），且不跟随重定向。服务器自己配置的 `OPENAI_BASE_URL` 不受此限制，本地大模型直接写在 `OPENAI_BASE_URL` 里即可；若确实需要让用户填写内网地址，设置 `ALLOW_PRIVATE_OPENAI_URL=true`（元数据等保留地址仍会被拦截）。
- **渠道加密密钥**：配置 `CHANNELS_SECRET` 后，服务启动时会自动把已用 `data/channels.key` 加密的 Key 重新加密，并删除旧密钥文件。更换 `CHANNELS_SECRET` 会导致已保存的 Key 无法解密，需要重新填写。
- **配置文件**：可在 `.env` 或 `packages/backend/.env` 中设置，优先级为 `packages/backend/.env > .env`。  
- **Docker 配置**：通过 `-e` 参数传入环境变量，如上文示例；两个 compose 文件已把 `CHANNELS_SECRET`、`NOVEL_LIBRARY_DIR`、`NOVEL_OUTPUT_DIR`、`NODE_MAX_OLD_SPACE_MB`（Node 堆上限，默认 512MB）从 `.env` 转发进容器，留空则使用容器内默认值。此外两个 compose 都设置了 `mem_limit: 2g` 作为容器内存硬上限（防止扫描/解析异常大文件耗尽宿主机内存，超出会被 OOM 杀掉并由重启策略拉起），按机器内存自行调整。

## FAQ

- **Q: 如何配置 OpenAI 相关信息?**
- A: 在 `.env` 文件中添加 `OPENAI_API_KEY=your_api_key` `OPENAI_BASE_URL=openai_compatible_base_url` `MODEL_NAME=openai_model_name`，你可以用任何 openai compatible 的 API 地址和模型名称，例如 `https://openrouter.ai/api/v1/` 和 `deepseek`。

- **Q: 为什么我的AI配音效果不好？**
- A: AI 推荐配音是通过大模型来决定不同的段落的配音参数，大模型的能力直接影响配音结果，你可以尝试更换不同的大模型，或者是用 Edge-TTS 选择固定的声音配音。

- **Q: 速度太慢？**
- A: AI 推荐配音需要把输入的文本分段、然后让 AI 分析、推荐每一分段的配音参数，最后再生成音频、拼接。速度会比直接用 Edge-TTS慢。你可以更换相应更快的大模型，或者尝试调节 Edge-TTS 的并发参数：EDGE_API_LIMIT为更大的值(10 以下)，注意并发太高可能会有限制。

- **Q: 渠道 API Key 存在哪里？升级镜像会丢吗？**
- A: 存在服务端的 `data/channels.json`（AES-256-GCM 加密，密钥为环境变量 `CHANNELS_SECRET`）。Docker 部署务必挂载 `/app/data`，并保证 `CHANNELS_SECRET` 不变；迁移时只需带走 `data/channels.json` 和同一个 `CHANNELS_SECRET`。

- **Q: 小说转有声的音频文件在哪里？**
- A: 默认在 `NOVEL_OUTPUT_DIR`（`<项目>/novel-output/<书名>/<生成时间>_<任务尾号>/`），Docker 下对应挂载的 `/app/novel-output`。生成前也可以在生成选项里切换到「管理」中添加的额外输出目录。生成记录保存在 `novel-data`，清理记录不会删除已生成的音频文件。

- **Q: Docker 容器内存占用高（1GB 以上）？**
- A: `NODE_OPTIONS=--max-old-space-size=512` **只限制 Node 的 JS 堆**，不是容器总内存；完整占用还包括压缩包/PDF 的 Buffer、pdf.js 原生内存和可回收的文件缓存。扫描/解析峰值过后，V8 堆会停在高水位、Linux 页缓存也不会主动释放，所以空闲时常驻 1GB+ 属于正常现象，不是泄漏（重启容器可立即回落）。两个 compose 已加 `mem_limit: 2g` 作为容器硬上限（超出会被 OOM 杀掉并由 restart 策略拉起），内存紧张的机器可改小；大 PDF 解析被 OOM 时调大，并同步调大 `NODE_MAX_OLD_SPACE_MB`。当前版本已压低峰值：非 UTF-8 文本先用 512KB 前缀探测编码、只对选中的编码解码全文；文本清洗合并为单次替换；扫描压缩包只建一次解压器（RAR 不再逐条整包拷贝）；正文缓存按 32M 字符封顶。查看真实占用：`docker stats --no-stream easyvoice`；`docker exec easyvoice sh -c 'grep -E "VmRSS|VmHWM" /proc/1/status'`；`docker exec easyvoice sh -c 'grep -E "^(anon|file) " /sys/fs/cgroup/memory.stat'`——`file` 大而 `anon` 小说明主要是可回收页缓存。连续扫描两轮 RSS 不再增长即为高水位复用；每轮都明显上涨才需要排查。

- **Q: 书库有几十万个文件（几百 GB），怎么扫？**
- A: 先确认宿主机目录已只读挂载进容器（如 `-v /SATA存储/E-Books:/ebooks:ro`），再在「扫描本地书籍」里添加**容器内路径** `/ebooks`（直接填宿主机路径会提示目录不存在）。扫描在后台进行，可以关页面；单次遍历上限 20 万个文件，达到上限会提示截断，可分批添加或分多次扫描。之后再扫只对新增/变动文件做解析，速度快很多；书架是服务端分页加载（文件夹卡片也参与分页），书目再多也只会增加翻页，不会一次全量渲染。

- **Q: 本地构建镜像时卡在 `Corepack is about to download ... pnpm`，报 `ETIMEDOUT` / `fetch failed`？**
- A: 容器内访问 `registry.npmjs.org` 失败。使用 [docker-compose.build.yml](./docker-compose.build.yml) 构建时默认已切换到 npmmirror；如果直接用 `docker build` 或需要其他源，加 `--build-arg NPM_REGISTRY=<你的 npm 源>`。完全无法出网时，请配置内网 npm 镜像或为 Docker 构建配置代理。

- **Q: 本地已经构建/导入了 `easyvoice:latest`，启动仍报 `pull access denied for easyvoice, repository does not exist or may require 'docker login'`？**
- A: compose 里的 `pull_policy: always` 会**无视本地镜像**，每次启动都去 Docker Hub 拉 `easyvoice`，而这个仓库不存在，所以本地有没有镜像都一样报错。把 `pull_policy` 改成 `never`（或删除这一行），再 `docker compose up -d` 即可；用面板部署的，关闭「总是拉取镜像 / Always pull image」。如果改用远端镜像，`image` 应为 `cosincox/easyvoice:latest`。本仓库的 `docker-compose.build.yml` 已内置 `pull_policy: build`，不会有这个问题。

## Tips

- 当前主要通过 Edge-TTS API 提供免费语音合成。  

- 已支持 Google Cloud TTS、小米 MiMo（含声音克隆/声音设计）与任意 OpenAI 兼容 TTS 渠道，更多引擎持续接入中。
