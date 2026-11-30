# 诺瓦 Nova · 前端设计系统（DESIGN.md）

> 本文锁定 Nova 前端的字号、字重、间距、组件状态与**禁止擅自新增**的边界。
> 配套活组件库：[design-gallery.html](design-gallery.html)（file:// 双击打开，用真实
> `assets/css/app.css` 渲染全部组件与状态，是本文的可视化事实源）。
> **冲突裁决：源码 > 本文档 > 历史文档。** 改动任何锁定值必须走文末变更流程。

## 1. Token 层级（事实源，勿凭单一块注释理解）

颜色与形状 token 分三层生效，**后声明的层赢**：

| 层 | 位置 | 提供什么 | 备注 |
|---|---|---|---|
| `:root`（app.css 顶部单块） | 2–129 行 | 结构 token：`--sp-*` 间距、字体族、`--fs-body`、动效、闸门、马卡龙板、语义色 | **中段残留旧「Summer Checkin」暗色值**（`--dur/.16s`、`--warn/--bad/--ok`、旧阴影等）——不要引用块内注释当规范，以第 2 层与本文「已知生效值」为准 |
| `html[data-tab="…"]` 重声明 | 尾部两段（chat / 非 chat） | **权威颜色面**：`--bg/--panel/--panel2/--txt/--txt2/--txt3/--ac/--ac-ink/--ac-deep/--line/--line2` → 全部映射到 `--home-color-*` 浅色板（青瓷绿白系）；两段均重声明 `--r:18px;--r-lg:26px` | body 层级组件（弹层等）同样吃到此层 |
| 组件规则 | 全文 | 表面用字面量或 token | 硬编码色只允许在 `:root` 内（CSS 审计强制） |

**已知生效值（1440×900 实测，锁定）**：`--bg #f2f7f5`、`--panel #f8fcfa`、`--txt #263f50`、
`--txt2 #405f69`、`--txt3 #5a7277`（白底 ≈4.5:1）、`--ac #326879`、`--ac-ink #203e4a`、
`--line rgba(76,115,119,.2)`、`--r 18px`、`--r-lg 26px`、`--fs-body 15px`、`--lh-body 1.62`、
`--dur .16s`、`--dur-mid .22s`、`--dur-slow .3s`、`--ease cubic-bezier(.4,0,.2,1)`、
`--warn #f1c46b`、`--bad #f07a71`、`--ok #8FE3CF`。
chat 与非 chat 页的 `--shadow-card` 已统一为浅色软黏土影；移动端继续使用收敛外投影。
**未被页签层重声明的 token**（如 `--lav/--warn/--bad/--ok/--topbar-bg/--cp-bg`）保持 `:root` 中段旧值并在全站生效（例：`--lav` 实际为暗色 #1a3931）——**引用任何 token 前先 getComputedStyle 实测，不得凭块内注释断言**。

## 2. 字体族（锁定，不得新增）

| Token | 栈 | 用途 |
|---|---|---|
| `--sans` | Inter → Segoe UI Variable Text → Segoe UI → PingFang SC → HarmonyOS Sans SC → MiSans → Noto Sans SC → Source Han Sans SC → Microsoft YaHei | 正文与控件 |
| `--display` | Segoe UI Variable Display → Inter →（中文同上） | 大标题：`h1`（40px）、`.brand-cn`（18px）、`.greet-hi`（22px） |
| `--mono` | Cascadia Mono → JetBrains Mono → SF Mono → … | 数字/日期/眉标/坐标轴：`.mono`、`.field>label`、`.eyebrow`、`.meta .eng` |

禁止：引入新字体文件、@font-face、Web Font CDN、图标字体库（图标走内联 SVG 与 sprite）。

## 3. 字号阶梯（锁定）

**底线规则**：正文 `--fs-body:15px` 是最小正文字号；元信息最低 11px（仅图表坐标轴与移动端品牌副标允许 10px）。**不在阶梯内的字号不得新增**；存量例外是迁移候选。

| 档 | px | 字重 | 用途（代表性锚点） |
|---|---|---|---|
| D1 | 40 | 800 | 页标题 `h1`（PC 视图头） |
| D2 | 22 | 800 | 问候语 `.greet-hi` |
| D3 | 18 | 800 | 品牌名 `.brand-cn` |
| T1 | 20 | 600 | 弹层标题 `.sheet-h h2` |
| T2 | 16–17 | 600 | 区块标题 / 大数字 |
| B1 | **15.5** | 600 | 主任务标题（PC 门禁：不低于此） |
| B0 | **15** | 400 | 正文 `--fs-body`（任务/聊天正文走此 token 三档联动） |
| S1 | 14 | 600 | 章节标题；14.5 预留 |
| S2 | 13.5 | 400 | 周报正文 / 设置项 |
| S3 | 13 | 400 | 通用小字 |
| C1 | **12.5** | 600 | 按钮默认字号；任务说明/时间 12.5px（400） |
| C2 | 12 | 400 | 次要说明 / `.meta` |
| M1 | 11.5 | 400 | hint 提示 |
| M2 | 11 | 400–600 | 眉标 / `field>label` / mono 标签 |
| M3 | 10.5 | 400 | mono 眉标基准（`.eyebrow` 等） |
| M4 | 10 | 400 | 图表坐标轴（例外档） |

移动端 ≤860：`--fs-body` 随 `data-font` 三档 15/16/17px 联动（m=16、l=17；移动端 m=17、l=18），`.meta`/`.tt-note` 等 12px。

## 4. 字重（锁定）

- **400** 正文；**500** 次强调；**600** 主强调（组件主力：按钮/开关文字/任务标题/确认卡 b）。
- **700** 仅存量特例（`.tt-line h3`、徽章、GL bench-head），**新组件不得使用 700**。
- **800** 仅 `--display` 大标题三处（h1 / greet-hi / brand-cn），不得扩大。

## 5. 间距（锁定）

4px 网格 token（参照 Geist）：`--sp-2:8px`、`--sp-3:12px`、`--sp-4:16px`、`--sp-5:20px`、
`--sp-6:24px`、`--sp-8:32px`、`--sp-10:40px`、`--sp-12:48px`。

- 主区块内距/间隙走 token；小控件微调（10px 等）允许例外，但不得引入新的非 4px 基准大值。
- PC（>860）章节间距 **≥24px**；视图头两列网格，长说明独占一行。
- **大圆角元素间距 ≥ 阴影扩散半径**（黏土外影 10px 偏移 + 22px blur 的教训）。
- 内容宽度：600–1200px（PC-VISUAL 门禁）；≥1600 对话列 1040 / 工作台列 1120 居中；
  1181–1360 侧栏 280px；861–1180 隐藏提示侧栏；主区统一 40px 横向内距。

## 6. 触达与控件尺寸（PC 门禁 ≥24px）

常规按钮 **36px**（≤860 收 32px）、发送键 **44px**、开关 **48px 宽**、快捷指令 **36px**、
时段格 **40px**、锁块按钮 **24px**、`.sheet-x` 36px；任何可见控件**不得 <24px**（PC-VISUAL 必需门禁）。

## 7. 颜色语义（只准取 token，不准引值）

- 表面：`--bg/--panel/--panel2`；线：`--line/--line2` 只承担功能性分隔，**不做结构框**。
- 墨色：`--txt/--txt2/--txt3`（三档层级）。
- 行动色：`--ac/--ac-deep/--ac-ink` + alpha 衍生 `--ac-a08/a12/a26/a35/a45`。
- 交互态三档中性浅染：`--wash-row` / `--wash-hover` / 按下态——全站中性态共用，具体色值与透明度以当前 CSS 为准；薄荷系活性预示（`.sa-mini/.sd-cell`）与顶栏网点是白名单例外。
- 语义：`--warn/--bad/--ok` + alpha 衍生 + tint 文字档；蜜桃 `--cinnabar/--peach` **只用于「正在进行」与「顺延代价」**，不参与装饰；`--hlbg` 荧光笔只做静态底色，**不再当 hover 用**。
- 科目色：`--m-math/--m-en/--m-408/--m-pol`。
- 禁止：`:root` 外出现硬编码色（`npm run audit` 强制）；禁止复活 `--pink`/樱花粉作装饰。

## 8. 圆角与阴影

- 圆角：`--r 18px`（控件/中卡）、`--r-lg 26px`（气泡/主卡）、面板字面 22px、弹层字面 28px、胶囊 999px。新组件按此对号入座，不发明新圆角。
- 阴影配方（黏土三层 = 外彩投影 + 内暗 + 内亮）：`--shadow-card`（页内面板）、`--shadow-pop`（浮出物：弹层/toast，可含内高光，以当前 CSS 为准）。≤860 时 `--shadow-card` 收敛外投影（贴边屏防「缺影」）。
- 2026-11-30 已统一 chat 与非 chat 页按钮：默认 / primary / danger 使用 999px 黏土胶囊与三层阴影，ghost 保留透明扁平胶囊；后续新增变体须沿用同一状态矩阵，不得再以裸选择器覆盖圆角或阴影。

## 9. 动效（锁定）

- 三档时长 `--dur .16s / --dur-mid .22s / --dur-slow .3s` + `--ease cubic-bezier(.4,0,.2,1)`。
- 只做**状态与重排**过渡，不做装饰性循环动画（顶栏网点呼吸是 IP 例外）。
- **一切动效必须能被 `html[data-motion="off"]` 总闸归零**（`animation/transition-duration:0s!important`）。
- GL/RAF 纪律：后台标签页 RAF 暂停是环境伪影不是缺陷；`gl3d` 已退役偏好开关，`data-gl3d` 属性链路保留。

## 10. 组件状态矩阵（锁定——新 UI 只准复用此清单）

| 组件 | class | 状态与表现 |
|---|---|---|
| 按钮 | `.btn`（+`.pri`/`.ghost`/`.danger`/`.mini`） | 999px 黏土胶囊；默认浅面三层阴影，primary 使用 `--ac` 与内凹高光，danger 红染三层阴影，ghost 透明扁平；hover 浅染 / 加深，active `translateY(1px) scale(.98)`，disabled `opacity:.35` |
| 分段 | `.seg` + `button.on` | 胶囊容器内凹；`.on` = `--ac` 底 + `--ac-ink` 字 + 600；hover `--wash-hover`；`sa-seg-4` ≤640 折 2×2 |
| 开关 | `.tg`（role=switch） | off 白黏土凹槽；on `--ac`；aria-checked 必须同步 |
| 输入 | `.input`（+`.mono`/`.sa-bad`） | 白黏土内凹；focus 环 `--ac-a35`；`.sa-bad` 红描边；date/number 走 `.mono` |
| 提示条 | `.notice`（+`.warn`/`.bad`） | 白黏土；warn/bad 语义浅染 + tint 字 |
| 弹层 | `.ovl > .sheet`（+`.wide`） | 居中 560/840px；≤860 底部抽屉（贴边圆角 24、`max-height:92vh`）；`.ovl.out` 退场动画；`no-scroll` 锁页 |
| 折叠 | `.fold`（aria-expanded） | 头部按钮可达；open 显 `.fold-b`；状态存 `zx.folds` |
| toast | `.toast`（+`.warn`/`.bad`/`.out`） | 底部居中胶囊 `--panel` + `--shadow-pop`，z-80 |
| 气泡 | `.msg.a / .msg.u` | 诺瓦 = 薄荷对位、用户 = 蜜桃对位；云朵圆角 `--r-lg`；无尾巴（清晰线退役） |
| 快捷指令 | `.chip` | 胶囊；hover `--ac` 底 |
| 时段格 | `.sd-cell`（aria-pressed） | 可排/不可排两态 + silent 档 `disabled+aria-disabled`；40px |
| 统计卡 | `.kpi/.ecard/.panel` | 白黏土 `--shadow-card`；头部 600；标签 `--txt3` |
| 聚焦 | `:focus-visible` | 全站 2px `--ac-a35` 环；chat 页 3px；**不得删除可达性环** |
| 空态 | `.empty` | 虚线软留白垫 |

## 11. z-index 层级（锁定，新浮出物按此对号）

`0` #gl 画布 → `1` #css3d → `2` .app → `4` GL tnav → `12` 局部浮出（vs-more）→
`60` .ovl 弹层 → `80` .toast → `90` skip-link → `9999` save-warning。
**新浮出物只能在 60–80 取层；不得新增更高层级**（save-warning 永远压顶）。

## 12. 禁改清单（未经裁决不得做）

1. **颜色**：`:root` 外硬编码色、绕过 token 取色、复活樱花粉装饰、新增非阶梯 alpha 档。
2. **字体**：新字体文件/@font-face/CDN 字体、图标字体库、改字体族栈。
3. **字号字重**：阶梯外新字号、新组件用 700/800、删 PC 门禁锚点（15.5px/600、≥24px、章节 ≥24px）。
4. **覆盖层纪律**：不得在旧「Summer Checkin」层**新增/恢复裸选择器**（弹层族/ctx/kbd/brand 深皮已清零——f26871b/66153ca/2321e43）；GL 复活须为表面**另建 `html.gl-on` 作用域皮肤**。
5. **依赖**：服务端零第三方运行时依赖不变；前端 Three.js / CSS3DRenderer 使用仓内 vendor。不得引入框架/构建步骤/ESM；不得改用 CDN（GL vendor 本地生成，禁手改）。
6. **引擎**：不得手改 `assets/js/rhythm.build.js`、不得内嵌第二引擎实现、不得在组件层复制 T/D/R 公式。
7. **IP**：诺瓦立绘/sprite/favicon 资产不得重绘或改字（IP 变更走 IP-DESIGN.md 裁决）。
8. **偏好**：不得新增视觉偏好开关（gl3d 已裁决撤下）；动效闸门语义不得改。
9. **可达性**：不得删 aria/role/焦点环/键盘路径；开关必须 role=switch 同步 aria-checked。
10. **层级**：不得绕过 §11 取更高 z-index；弹层必须走 `ZX.ui.sheet` 不准手写遮罩。
11. **布局**：不得打破六档视口零溢出门禁与内容宽 600–1200。

## 13. 变更流程

1. 改 token/组件 → `npm run audit`（色/括号/死类门禁）必须绿。
2. 同步 [design-gallery.html](design-gallery.html) 对应区块（组件库即文档，不许漂移）。
3. 跑 `npm test` + `PYTHONIOENCODING=utf-8 python .tools/browser-acceptance.py`（含 PC-VISUAL 四宽度门禁）。
4. 动了契约面 → 先改 `FRONTEND-CONTRACT.md`/`HANDOFF.md` 再改代码（既有顺序不变）。
5. 本文档与实现冲突：以源码实测为准回报裁决，不得私自改写。
