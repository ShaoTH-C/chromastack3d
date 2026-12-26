# 架构

模块怎么分，数据怎么走，哪些约定改了会出事。改代码前先看一遍。

## 1. 数据怎么走

```
色卡   目标色 → solveRecipe → 3MF 圆片 / PDF
图片   文件 → 解码 → 编辑 → 调色板 → 打印网格 → solveBatch → 高度图 → 轮廓线 → 3MF / STL / PDF
3D     模型文件 → 贴图量化 → wallMix + solveBatch → 体素化 → 3MF
校准   色卡 3MF → 打印、拍照 → 找角标 → 读 45 格 → fitCard → 写回耗材库
```

重活都在 worker 里：`solver.worker.ts` 求解，`image.worker.ts` 调色板和打印网格，`meshLoad.worker.ts` 读模型文件，
`export.worker.ts` 写 3MF、STL 和 PDF。页面发请求，worker 回进度和结果。worker 不读 store，要用的都写在请求里。
PDF 的页面要用网页的字体，在主线程上画好再交给 worker 打包。

## 2. 目录

| 位置 | 放什么 |
|---|---|
| `lib/slicer.ts` | 每种喷嘴能用的层高、首层、线宽，默认层高，PLA 和 PETG |
| `lib/color` | sRGB / Lab 转换、CIEDE2000、`km.ts` 单层光学、`mixing.ts` 叠层（两种模型、反射和背光）、色名表 |
| `lib/filaments` | 默认耗材的实测 K / S，拓竹色表，读 HueForge 导出的耗材库（JSON）和 CSV 列表 |
| `lib/optimizer` | `stackTable.ts` 穷举表，`solveRecipe.ts` 一个颜色，`solveBatch.ts` 一组颜色共用 4 卷料、自动选料 |
| `lib/image` | 解码、编辑、调色板、打印网格、尺寸，`outlines.ts` 把网格描成轮廓线，`paintOutlines.ts` 画到画布上，IndexedDB 里的图和模型 |
| `lib/mesh` | 模型文件的解析、贴图量化、侧面混色、体素化、导出 |
| `lib/calibration` | 色卡排版和 3MF、拟合 |
| `lib/camera` | 照片解码、找角标、透视、读色块 |
| `lib/export` | `printPlan.ts` 挤出机和换料，`bambuProject.ts` 打印机和工程设置，`shapeMesh.ts` 把轮廓切成三角形，3MF / STL / PDF 写文件 |
| `workers` `hooks` `store` `components` `i18n` | 名字就是意思 |

`lib` 不引用 React，也不引用 `store`。`components` 之间不互相拿数据，都从 `store/useAppStore.ts` 拿。

## 3. 契约

改这几处会牵动好几个模块，先改这张表再改代码。

| 契约 | 位置 | 谁在用 |
|---|---|---|
| `Filament` `Layer` `PrintSettings` `KMCoefficients` | `lib/color/mixing.ts` | 所有模块 |
| `SourceImage` `QuantizedImage` `PaletteBin` `HeightMap` | `lib/image/contract.ts` | 图片流水线 |
| `BatchSolveRequest` `BatchSolveResult` `BatchBinRecipe` | `lib/image/contract.ts` | 图片、3D、自动选料。请求只从 `buildBatchRequest()` 出 |
| `MeshData` `MeshNotice` `MeshColorSource` `MeshBin` `MeshPlan` | `lib/mesh/contract.ts` | 3D 流水线 |
| `PrintPlan` `ExportIssue` `planPrint()` | `lib/export/printPlan.ts` | 所有 3MF 和打印面板 |
| `NOZZLES` `layerSteps()` `firstLayer()` `lineWidth()` | `lib/slicer.ts` | 求解、打印网格、体素化、所有 3MF、估时 |
| `Printer` `ProjectSetup` | `lib/export/bambuProject.ts` | 所有 3MF、尺寸上限 |
| `CardSpec` `CardLayout` | `lib/calibration/card.ts` | 出卡、读卡、拟合。改排版要加 `CARD_VERSION` |

约定：

- `layers[0]` 是最底下那层，颜色都存成 0..1 的 sRGB。
- 层高网格是 `首层 + k × layerStep`。首层是喷嘴的一半，跟 Bambu 各个喷嘴的预设一样，0.4 的就是 0.2。厚度一律走 `snapBaseThickness` / `isOnLayerGrid`。
- `PrintSettings.nozzle` 缺了就是 0.4。换喷嘴时层高、底层、最细线宽、最小色块按新喷嘴换算。喷嘴跟着打印机走，配方和分享链接里不带。
- `QuantizedImage` 就是打印网格，一个像素是一格。格子是最细线宽的一半，最细线宽默认等于喷嘴（0.4 的格子是 0.2 mm），长边最多 1024 格。`bins[i].id` 等于 `bin_i`，权重只算不透明的格，加起来是 1。
- 两块颜色中间的轮廓线只描一次，两边用同一条，所以拼起来没有缝，也不会重叠。对比图、3D、封面、PDF、3MF、STL 读的都是它。
  边缘的格子是两种颜色混出来的，混了多少就是边在格子里的位置，记在 `edgeShift`（每格两个数：右边、下边，单位 1/200 格，-128 是不知道）。
  描完查一遍有没有互相穿过或压在一起的线，有就把其中一条换成不带偏移的描法，还不行就沿格子走。
  真有描不成的，那一层退回一格一格的方块。
- 草木里的小块黑（树缝、倒影），`PaletteBin.host` 记着周围那种绿的 id。整张图得有三种以上的草木绿、占到一成，周围也得是，
  棕毛里的眼睛、绿底上的字、绿百叶窗里的玻璃都不算（`shadows.ts`）。调亮过的图，黑也跟着抬高了，按图里最暗的灰重新算界线。
  同一种黑里剩下的单独一个 bin，`hex` 一样，
  界面上用 `colorRows()` 并成一行。求解时它自己打得准（ΔE 小于 8）又不偏蓝、或者能打成够暗的灰，就用自己的（装了黑料、背光）；不然按 `host` 的色相找一个暗的，比 `host` 的叠法离黑更近、或者明显更暗才用它，否则直接用 `host` 的叠法。
  两边有一个被用户换过颜色，也不看。
- 用户换掉的颜色记在 `colorSwaps`（图里的颜色 → 要打的颜色）。store 里的网格已经换好，图里原来的颜色在 `PaletteBin.own`。
- `alphaMask` 是 0 的格不出几何，也不算权重。
- 3MF 的挤出机从 1 开始数，AMS 第 i 槽是 i + 1。不在 AMS 里的料排到 5、6，同时报 `filamentNotInAms`，挡住导出。
- 正面朝下打的时候翻的是行号，不镜像顶点，免得法线翻面。
- 3D 模式的 `MeshData` 是 Z 朝上、站在 z = 0、XY 居中的三角形汤，单位是文件里的单位，`unitMm` 换成毫米。
  GLB 和 OBJ 当成 Y 朝上转过来，STL、3MF、PLY 本来就是 Z 朝上。`openEdges` 不是 0 就是没封口。多张贴图和零件颜色拼成一张图集，这时 `packed` 是 true，UV 不再是作者画的那套。
- `SourceImage` 是缩小过的图，原来多大在 `fileWidth` / `fileHeight`。
- 能打开但丢了东西（缺贴图、KTX2、多个打印板）的文件走 `MeshNotice`，打不开才是 `MeshLoadError`。
- 编辑图片时 `originalImage` 不动，`applyEdits()` 从它算出 `sourceImage`，顺序固定：转、镜像、去背景、裁剪、调色。
  去背景只认占到图片边缘 25% 以上的颜色，主体碰到边也不会被挖掉。
- 老存档要能读。缺 `km` 就从 hex 和 TD 猜，缺 `tdRgb` 用 `td`。
- 背光（KM）的白是这次打印里只有底料的那一柱：色卡是底层本身，图片是找平后的底层，不含浮雕。
  `PrintSettings.litWhite`（`{ filamentId, mm }`）由 `withLitWhite()` 填，只在求解和显示用的那份设置里，不进 store。
  缺了就拿叠层最底下那层当底。

## 4. 颜色模型

默认是 Kubelka-Munk。每卷料每个通道有一个吸收 K、一个散射 S（每毫米），一层的反射和透射：

```
a = 1 + K/S     b = √(a² − 1)     x = b·S·d
r = sinh x / (a·sinh x + b·cosh x)
t = b / (a·sinh x + b·cosh x)
盖在反射率 R 的东西上:  R' = r + t²·R / (1 − r·R)
```

默认的 8 卷 PLA Basic 是拿 ChromaPrint3D 的 4096 种实拍叠法拟合的。没有实测数据的料用
`S = 3/√TD` 和颜色反推 K，这个式子是在那批实拍数据上试出来的。

背光用同一组 K / S 算透射，再除以这次打印的白：只有底料的那一柱在只算散射时的透射率（`litWhiteGain`）。
白底不管多厚都是灯的颜色，有色的底保留自己的色偏。

侧面看到的是一圈圈外壁的边，几层交替的料按层数比例混 K 和 S，当成一种料算（`mixKM`）。

Beer-Lambert 还留着，在高级设置里能切，用来对比。

## 5. 求解

4 卷料叠 6 层一共 4096 种，`buildStackTable` 全算出来存成一张 Lab 表。查的时候先用便宜的色差挑一批（表越大挑得越多，4096 种挑 77 个），
再用 CIEDE2000 定。每多一段料加 0.1、每多一层加 0.05，效果差不多时选简单的那个。
打出来比目标亮的，多带的色相也算分（`hueCast.ts`，侧面和自动选料也用它）。近黑的地方 CIEDE2000 几乎只看明暗，
白青品黄叠得最暗的又都是蓝的，不加这一项，黑的树会打成深蓝。
草木绿（色相 90 到 150）另外多一项：打出来过了 150 往蓝绿去的，按多出的彩度算分。校准过的 PETG 里真正的绿常常只比蓝绿差 0.2 到 2 个 ΔE。
算过的表按输入缓存（`tableCache.ts`），拖目标色的时候只查表。

图片模式所有柱子一样高，不够的用底料补齐。浮雕是把底料加厚：正面看，越亮越高；背光时，厚度本身就是
明暗，由求解来定。

自动选料：组合不到 1500 种就全试，先用 5 层的小表排名，前 3 名再完整算一遍。平均 ΔE 至少
好 0.5，也至少好 5%，才建议换。

图片和色卡的打印时间按「9 分钟 + 体积 ÷ 挤出速度 + 换料次数 × 每次的分钟数 + 两种料的交界每米的分钟数」估，
交界的长度是每一层加起来的。挤出速度是线宽 × 层高 × 147 mm/s，封顶在 Bambu 给的上限：0.2 喷嘴 PLA 2 mm³/s、PETG 1 mm³/s，其余都是 21。
0.4 喷嘴换料一次 2.6 分钟、交界每米 1.85 分钟，四种喷嘴的系数在 `printPlan.ts` 的 `PACE`。P1S 上切了 25 个，超过 15 分钟的最多差 5%。

3D 模式每种颜色有两套：侧面是最多 6 层一个循环（`wallMix.ts`），朝上的平面用图片那套叠法。每层里哪格
归哪种料由体素化决定，一层里不到 1.5 mm² 的料不值得换一次，用旁边那格的料。
调色板只看模型真正用到的那部分贴图。侧面多用一种料至少要好 2 ΔE 才用。里外翻了的模型先翻回来再算。
时间按「换料 2.12 分钟一次 + 每层 0.155 分钟 + 实心面积每平方毫米 0.00066 分钟」估，P1S 上切了 10 个，平均差 5%，最多 12%。
0.2 喷嘴换料一次 6.2 分钟，0.6 和 0.8 是 2 分钟，实心那项按线宽折算。

## 6. 3MF

- 图片每卷料一个 `normal_part`，色卡每段颜色一个。对象级写死层高、100% 填充、一圈墙和 Arachne。默认的墙会丢掉图里 93% 的 0.4 mm 细线，换成 Arachne 一条不丢。
- 3D：原模型是一个 `normal_part`，每卷料再加一个 `modifier_part`，由每层的方块拼成，只改挤出机。原来的网格一个点都不动。
  外面 1.6 mm 是实心的，里面 15% 填充：侧面的墙数是 1.6 mm 除以线宽（0.4 喷嘴 4 圈），上下的实心层数按最深的配方定。平面离边 1 mm 以内和不到 60° 的斜面按侧面那套换料。
- 工艺预设按机型、喷嘴、层高查 `bambuProject.ts` 的表，优先「高质量」那一档，大小面积的速度接近，光泽更匀。没有正好那个层高的就用最近的，层高写在工程里。换料塔放在模型左边或前面，两边都放不下就关掉。
- 耗材预设按「材料」选：拓竹的料用 Bambu PLA Basic 或 Bambu PETG HF，别家的用 Generic PLA 或 Generic PETG。材料跟打印机放一起，四卷共用，不记在每卷料上。
- `project_settings.config` 只写预设名字、耗材颜色、冲刷体积、料塔位置，其余的 Studio 从自己的预设里拿。`Application` 要写成 `BambuStudio-02.00.00.00`，不然 Studio 不当它是自己的工程。
- 冲刷体积是照 Studio 对 54 种 PLA 的结果拟合的，略偏大。
- 相同输入出来的文件每个字节都一样。

11 种打印机的 0.4 喷嘴预设在 Bambu Studio 02.06 里逐个打开切过，四种喷嘴、两种材料的预设名都跟它自带的预设文件对过。

## 7. 校准

色卡 115 × 60 mm，45 格，每格 5 层，四角有角标。格子的选法是在实拍数据上挑的，45 格拟合出来跟用全部
1024 种差不多。

照片里有超出 sRGB 的颜色就按 Display P3 读，手机拍的青和黄常常超出。每格除以它旁边的白边，曝光和偏色就消掉了大半。
有反光、阴影或明暗不匀的格子自动跳过，页面上可以手动勾回来。过曝的通道只当成「至少这么亮」。
卡很薄，桌面的颜色会从背面透上来，所以卡外面一圈也读，拟合时当成垫在底下的颜色。

剩下的相机影响只留两个参数（一个对比度、一个饱和度），
再多就会把塑料的特性算到相机头上。内置数据的料几乎不动，猜的料随便动，猜的底层只能小动，不然白会被拉成粉的。相机这两个参数只在卡上有内置数据的
彩色料时才放开，没有的话结果最多是「可以用」。拿来比的是自带的数据，不是上一次校准的结果。找角标要对着排版核对：四个环的外沿和中间的空心都对上才算。

## 8. 存在哪

| 内容 | 位置 |
|---|---|
| 设置、AMS、耗材库、配方 | localStorage `chromastack/v1`，改动以后 250 ms 写一次。由 `store/persist.ts` 逐项检查，坏一项丢一项 |
| 打过的校准卡（最多 4 张） | localStorage `chromastack/calibration-card` |
| 配方里的图 | IndexedDB `chromastack`，按配方的 id |
| 正开着的图和模型 | 同一个库的 `open/picture`、`open/model`，刷新后接着用 |
| 分享链接 | URL 的 hash，只带输入和用到的耗材，对方打开时重新算 |
| 备份文件 | `store/backup.ts`：耗材、AMS、打印设置、配方和配方里的图 |

同时开着的几个标签页共用耗材库、配方、打印机、语言和主题，目标颜色和 AMS 各管各的。
`LIBRARY_REV` 加一，老存档里没动过的内置耗材就换成新的数据。

图片像素、模型顶点、求解结果都不进 localStorage。

## 9. 构建

首屏 139 KB（gzip，JS + CSS），上限 150 KB。three.js 单独一块 175 KB，看 3D 时才执行。

`vite.config.ts` 里的 `offline` 插件在构建完之后把文件清单写进 `dist/sw.js`，打开过一次就全部缓存下来，three.js 也在里面。
页面本身先联网取，4 秒没回来就用缓存的。

网站在 Cloudflare Pages，`npm run build` 以后把 `dist` 传上去。`public/_headers` 让带哈希的文件一直缓存，`public/404.html` 保证找不到的脚本回 404 而不是首页。推到 `main` 只触发 `.github/workflows/ci.yml`：测试和构建。

## 10. 为什么这么选

| 选了 | 没选 | 原因 |
|---|---|---|
| 穷举叠法 | 差分进化、梯度下降 | 能打出来的叠法是有限的，4096 种几毫秒算完，结果每次一样 |
| KM + 实测 K / S | Beer-Lambert + TD | 仓库里带的 192 种实拍叠法，三块板的平均 ΔE：实测 K / S 是 2.4 到 4.4，从 hex 和 TD 猜是 7 到 12，Beer-Lambert 是 24 到 28 |
| 修改器方块 | 给三角面涂色、切开模型 | 涂色要把三角形细分到一层 0.12 mm 那么细，切开要给每一块补面。修改器不碰原来的网格，方块还可以伸出模型外面 |
| 侧面交替换料 | 沿法线叠层 | 切片器只会水平切 |
| PDF 每页一张图 | pdf-lib + 中文字体 | 浏览器自己会排中文，少 430 KB |
| 不用路由和组件库 | | 一个页面，三个标签 |
