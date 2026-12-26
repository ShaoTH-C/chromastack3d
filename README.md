<div align="center">

<img src="public/icon-192.png" width="72" alt="">

# Chromastack

**Four spools. 4,096 ways to stack six layers.**

Turn a photo, a color swatch or a textured 3D model into a Bambu Studio project in your browser.

[![ci](https://github.com/ShaoTH-C/chromastack/actions/workflows/ci.yml/badge.svg)](https://github.com/ShaoTH-C/chromastack/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/ShaoTH-C/chromastack)](LICENSE)

[Open Chromastack](https://chromastack3d.com/) · [First print](#first-print) · [Color model](#why-layer-order-matters) · [Measurements](#checking-the-color-model) · [中文上手](#中文上手)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/demo-light.webp">
  <img src="docs/demo.webp" width="900" alt="Compare a photograph with the predicted print, adjust the relief and rotate the result in 3D.">
</picture>

</div>

A thin layer of filament lets some of the color underneath show through. Chromastack works backwards from the color you want to the order and thickness of the layers you can print. With four choices at each of six layers, the search covers 4⁶ ordered stacks. Several stacks can look alike.

| Start with | What you can do |
| --- | --- |
| **A photo** | Crop, remove the background, choose four spools automatically and compare the original with a flat print, relief or backlit panel. Replace individual colors before slicing. |
| **A color** | Enter a target or look up a color reference. Print a test disc, save the recipe, share a link or export a PDF. |
| **A model** | Use textures or vertex colors from GLB, 3MF, OBJ, STL or PLY. Drop a folder or ZIP to keep external textures with the mesh. |

Images and geometry stay in the browser. Once the site finishes caching its assets, you can work offline.

## First print

1. Open [the app](https://chromastack3d.com/), select the balloon example and choose a flat print. Set the printer, nozzle and material.
2. Match the four slots to the spools in your AMS. Move the preview divider across the treeline to check what detail survives with those filaments.
3. Export the 3MF. In Bambu Studio, **open it as a project** to keep the material assignments, layer height and flushing settings.
4. Slice and check the layer preview, wipe tower and AMS mapping before sending the job.

![Six color layers reconstructed from the G-code of an example print](docs/layers.webp)

*An example sliced into six color layers. The composite is at the top. Each sheet below shows the filament laid down at that height.*

<details>
<summary>Printer profiles and limits</summary>

- Built-in profiles cover A1 mini, A1, P1P, P1S, P2S, X1C, X1E, X2D, H2S, H2D and H2C. Nozzle options are 0.2, 0.4, 0.6 and 0.8 mm. Choose PLA or PETG.
- With other printers, check the filament order and layer settings in your slicer.
- Recipes use up to four slots. Thin features may merge into a neighboring color at the selected nozzle width.
- Model import accepts up to one million triangles. KTX2 textures are unsupported.

</details>

## Why layer order matters

Two layers each of magenta, cyan and yellow can give you an olive green or a muted purple. The example below uses the same white base and the same amount of each filament. Only the order changes.

![From calibrated filament profiles to a 3MF. Reversing MMCCYY to YYCCMM changes the predicted face from #829C3D to #9B5580.](docs/stack-order.svg)

For a **top surface**, the Kubelka-Munk model tracks absorption and scattering in each RGB channel from the base up. For a 4,096-entry image palette search, the default shortlist contains 77 candidates per target. The final score combines CIEDE2000 color difference with penalties for hue shifts, extra layers and filament bands.

For a **side wall**, you see the edges of the layers. Chromastack alternates filaments across successive heights to mix color at viewing distance. It keeps the original mesh and adds slicer modifiers for the material assignments.

![A textured vase in the model preview](docs/mesh.webp)

## Calibrate your spools

Start with the built-in PLA Basic profiles or measure your own spools. For a new set, keep one known colored PLA Basic spool on the card to help separate camera tint from filament color.

1. Print the 45-patch calibration card. Keep the slot order unchanged.
2. Lay the card on white paper in even daylight. Photograph it from above with the flash off.
3. Import the photo, review the fit and apply it to your filament library. Print a small swatch before committing to a large piece.

## Checking the color model

The plot compares predictions with **192 photographed patches** from [ChromaPrint3D](https://github.com/Neroued/ChromaPrint3D). Each board contributes 64 stacks of five 0.08 mm layers over 0.80 mm of white PLA. The diagonal on the left indicates matching lightness. On the right, read up from a color error to see the fraction of patches at or below it.

![Photographed versus predicted lightness and cumulative CIEDE2000 error for three PLA Basic calibration boards](docs/color-measurements.svg)

Mean ΔE₀₀ was **2.37** for CMYW, **2.90** for RYBW and **4.43** for the eight-color reference board. The boards contributed to the model fit, so these values describe agreement with the fitting data. They do not measure accuracy on a new spool or printer.

[Measurement data](src/lib/color/__tests__/fixtures/pla-basic-stacks.json) · [Plot source](docs/color-measurements.ts)

## Run locally

Use Node.js 20.19+ on the 20.x line, or 22.12 and newer.

```sh
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). Run `npm test` for the test suite and `npm run build` to type-check and build the static site in `dist/`. Recreate the chart with `npm exec --offline -- jiti docs/color-measurements.ts`.

The [architecture notes](ARCHITECTURE.md) cover the worker boundaries, color solver and export formats.

## 中文上手

打开[网页版](https://chromastack3d.com/)，在「图片叠色」里选热气球。选好打印机、喷嘴和材料，按 AMS 槽位核对四卷耗材。拖动分割线对比原图和预测效果。导出 3MF 后，在 Bambu Studio 里选「按项目打开」，切片后检查换料顺序和擦拭塔。

换了耗材，先打印 45 格校准卡。把卡平放在白纸上，用均匀自然光从正面拍照，关闭闪光灯。导入照片，检查结果再应用。大图开打前，建议先用「色卡反推」打一个小样。

## Credits and license

The application is [MIT licensed](LICENSE). Filament coefficients and the included measurement sample are derived from [ChromaPrint3D](https://github.com/Neroued/ChromaPrint3D) under [Apache-2.0](licenses/ChromaPrint3D.txt). See the [third-party notices](public/licenses.txt) for library licenses and sources of the four CC0 example images.

© 2026 BobShaoTH
