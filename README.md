<div align="center">

<img src="public/icon-192.png" width="64" alt="">

# ChromaStack3D

**A unified, photo-calibrated optical color engine for multi-material FDM printing.**

Photograph one calibration card. Use the same four filament profiles to preview flat prints, backlit panels and 3D sidewalls, then export a Bambu Studio 3MF project from your browser.

[Open app](https://chromastack3d.com/) · [Results](#what-calibration-changes) · [First print](#first-print) · [中文](#中文上手)

</div>

[![A hot-air balloon and its reflection above six separated color layers reconstructed from sliced G-code](docs/layers.webp)](https://chromastack3d.com/)

*The top image shows the predicted print. The six layers below it were reconstructed from the slicer’s G-code.*

## What calibration changes

Each column shows one five-layer stack. Compare the **photo** in the middle with the predictions above and below it. When the blue dot sits below the orange ring, calibration reduced the color error (ΔE₀₀).

![Across 56 front-lit stacks per board, mean color error fell from 9.83 to 2.81 for CMYW and from 6.51 to 3.13 for RYBW.](docs/calibration-swatches.svg)

- **Cyan, magenta, yellow and white** (CMYW). Mean ΔE₀₀ fell from **9.83 to 2.81**. All 56 stacks improved.
- **Red, yellow, blue and white** (RYBW). Mean ΔE₀₀ fell from **6.51 to 3.13**. Error fell for 36 stacks and rose for 20.

Both sets use front-lit [ChromaPrint3D](https://github.com/Neroued/ChromaPrint3D) PLA Basic photographs. The 56 stacks per board were excluded from the card fit. Backlit panels and sidewalls need separate print checks.

<details open>
<summary>How the comparison works and where calibration missed</summary>

Each board used five 0.08 mm layers over 0.80 mm of white. The three colored spools started with estimates from their color and transmission distance. White started with its built-in profile from the same dataset. The 45-patch fit updated all four profiles.

Eight of the 64 reference stacks on each board also appeared on the calibration card. The plots show the other 56. Each point above the dashed line is a stack whose error increased after calibration. The card and reference stacks come from the same dataset.

![Scatter plots of color error before and after calibration, with equal scales and a diagonal for unchanged error.](docs/calibration-errors.svg)

The RYBW stack with the biggest improvement was **white, red, white, yellow, blue**, read from the base up. Its ΔE₀₀ fell from 28.00 to 1.87. The largest increase was for **white, red, yellow, yellow, white**, from 3.65 to 6.96.

[Calibration observations](src/lib/calibration/__tests__/fixtures/card-stacks.json) · [Reference stacks](src/lib/color/__tests__/fixtures/pla-basic-stacks.json) · [Reproduce the figures](docs/calibration.ts)

</details>

## Calibrate your spools

![A printed card provides the color samples for reflection, transmission and sidewall predictions.](docs/calibration.svg)

1. Select Calibrate in the AMS panel or the mobile header. Print the card with a white base and three distinct colors. Keep the same slot order throughout.
2. Lay the card on white paper in even daylight. Photograph all four corner marks with the flash off. Import the photo and check any patches flagged for glare or shadows.
3. Compare the photograph with the predicted colors. If a spool looks wrong, check its slot and whether it’s selected. Only checked spools update when you choose Apply.

The four-spool card measures 115 × 60 mm. Each of the 45 patches has a known sequence of five layers. ChromaStack3D compares each patch with the nearby white border, then fits a Kubelka-Munk model of how each filament absorbs and scatters red, green and blue light. A known colored PLA Basic spool helps the fit account for the camera’s contrast and saturation.

| Print | How color is calculated |
| --- | --- |
| Flat print or relief | Light passes through the top layers, reflects off the material below and returns through the stack. |
| Backlit panel | The solver estimates how much light passes through the stack relative to a white base. It can vary the backing thickness to adjust brightness. |
| 3D model | Top faces use the flat-print model. Sidewalls use a repeating sequence of up to six layers, mixing optical coefficients in proportion to each filament’s share. |

## From a photograph to a print

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/demo-light.webp">
  <img src="docs/demo.webp" width="900" alt="Compare a photograph with the predicted print, adjust the relief and rotate the result in 3D.">
</picture>

With four spools and six layers there are 4,096 possible sequences. Start with a photo, a target color or a textured model. You can replace colors, save recipes, share links and export a PDF. Images and geometry stay in the browser. Once the site finishes caching its assets, you can work offline.

## First print

1. Open [the app](https://chromastack3d.com/), select the balloon example and choose a flat print. Set the printer, nozzle and material.
2. Match the four slots to the spools in your AMS. Move the preview divider across the treeline to check what detail survives with those filaments.
3. Export the 3MF. In Bambu Studio, **open it as a project** to keep the material assignments, layer height and flushing settings.
4. Slice and check the layer preview, wipe tower and AMS mapping before sending the job.

<details open>
<summary>Printer profiles and limits</summary>

- Built-in profiles cover A1 mini, A1, P1P, P1S, P2S, X1C, X1E, X2D, H2S, H2D and H2C. Nozzle options are 0.2, 0.4, 0.6 and 0.8 mm. Choose PLA or PETG.
- With other printers, check the filament order and layer settings in your slicer.
- Recipes use up to four slots. Thin features may merge into a neighboring color at the selected nozzle width.
- GLB, 3MF, OBJ, STL and PLY models can have up to one million triangles. Drop a folder or ZIP to include textures. KTX2 textures are unsupported.

</details>

## Why layer order matters

Two layers each of magenta, cyan and yellow can give you an olive green or a muted purple. The example below uses the same white base and the same amount of each filament. Only the order changes.

![From calibrated filament profiles to a 3MF. Reversing MMCCYY to YYCCMM changes the predicted face from #829C3D to #9B5580.](docs/stack-order.svg)

The image solver ranks candidate stacks by CIEDE2000 color difference, hue shifts, layer count and the number of filament bands.

## Color on 3D models

On the vase below, each recipe has two previews. The top face depends on layer order. The sidewall depends on how often each filament appears. The exported 3MF keeps the original mesh and adds slicer modifiers for material assignments.

![A textured vase in the model preview](docs/mesh.webp)

<details open>
<summary>How closely do the built-in profiles fit the original 192 samples?</summary>

The plot compares predictions with 192 photographed patches from [ChromaPrint3D](https://github.com/Neroued/ChromaPrint3D). Each board contributes 64 stacks of five 0.08 mm layers over 0.80 mm of white PLA. The diagonal on the left indicates matching lightness. On the right, read up from a color error to see the fraction of patches at or below it.

![Photographed versus predicted lightness and cumulative CIEDE2000 error for three PLA Basic calibration boards](docs/color-measurements.svg)

Mean ΔE₀₀ was 2.37 for CMYW, 2.90 for RYBW and 4.43 for the eight-color reference board. The boards contributed to the model fit, so these values describe agreement with the fitting data. They do not measure accuracy on a new spool or printer.

[Measurement data](src/lib/color/__tests__/fixtures/pla-basic-stacks.json) · [Plot source](docs/color-measurements.ts)

</details>

## Run locally

Use Node.js 20.19+ on the 20.x line, or 22.12 and newer.

```sh
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). Run `npm test` for the test suite and `npm run build` to type-check and build the static site in `dist/`. Recreate the card diagram, color strips and error plots with `npm exec --offline -- jiti docs/calibration.ts`. The separate stock-profile plot uses `npm exec --offline -- jiti docs/color-measurements.ts`.

The [architecture notes](ARCHITECTURE.md) cover the worker boundaries, color solver and export formats.

## 中文上手

在[网页版](https://chromastack3d.com/)的「AMS 耗材」里点「拍照校准」，手机上可直接点左上角的同名按钮。用白色底料和三卷不同的彩色耗材打印 45 格校准卡。把卡平放在白纸上，关闭闪光灯，在均匀自然光下拍全四个角标。

软件用每格旁的白边校正光照，估算每卷耗材在红、绿、蓝三个通道的吸收和散射。平面图看逐层反射，背光灯片看透过的光，3D 模型侧壁看不同耗材交替出现的比例。照片直接测到的是正面反射色，后两种效果由模型推算。

核对校准前后的色差和每卷耗材的勾选状态，点「应用」。选热气球示例，拖动分割线对比原图和打印预览。导出 3MF 后，在 Bambu Studio 里选「按项目打开」，切片后检查换料顺序和擦拭塔。

## Credits and license

The application is [MIT licensed](LICENSE). Filament coefficients and the included measurement sample are derived from [ChromaPrint3D](https://github.com/Neroued/ChromaPrint3D) under [Apache-2.0](licenses/ChromaPrint3D.txt). See the [third-party notices](public/licenses.txt) for library licenses and sources of the four CC0 example images.

© 2026 BobShaoTH
