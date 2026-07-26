# 依赖审计：webeyetrack

审计日期：2026-07-26 · 审计对象：`webeyetrack@0.0.2`（npm）

调研阶段选定 WebEyeTrack 作为主通路后，对 npm 包做了实际拆包检查。**结论：npm 上的发布版本不完整，不能按官方 README 的方式使用。** 以下每一条都经过验证，不是从文档推断的。

## 事实

| 项 | 值 |
|---|---|
| 最新版本 | `0.0.2`，发布于 2025-09-18；仅有 `0.0.1` / `0.0.2` 两个版本，此后无更新 |
| 许可 | MIT（可商用） |
| 打包 | webpack CJS/UMD 单文件，`main: dist/index.js`（2.7 MB），无 `module` / `exports` / `types` 字段 |
| 类型 | `dist/*.d.ts` 存在，靠 `main` 同目录约定被 TS 解析到 |
| 上游仓库 | https://github.com/RedForestAi/WebEyeTrack（论文 arXiv:2508.19544） |

## 问题 1：Web Worker 产物缺失（阻断性）

包内有 `dist/index.worker.js.LICENSE.txt`，但**没有 `dist/index.worker.js`**，而 `dist/index.js` 内部引用了 `index.worker.js`。

影响：官方 README 推荐的 `WebEyeTrackProxy`（worker 内推理）路径会在运行时失败。

规避：本项目直接使用 `WebEyeTrack` 类（`initialize()` / `step(frame, timestamp)` / `adapt(...)`），在主线程推理。见 [`src/core/estimator.ts`](../src/core/estimator.ts)。

代价：推理占用主线程。论文报告 BlazeGaze 单帧 0.88 ms，摄像头本身只有 ~30 fps，理论上余量充足；但 MediaPipe landmark 与 tfjs 的开销未计入。**低端设备上的实际 fps 是 Phase 0 必须测的指标之一**，页面已有 fps 读数。

Phase 1 待办：从上游源码构建 worker 产物，把推理移出主线程。

## 问题 2：模型权重未随包发布

BlazeGaze 从**硬编码的绝对路径 `/web/model.json`** 加载 TF.js 权重，但权重文件不在 npm tarball 内。

权重实际位置（上游仓库）：
- `js/examples/minimal-example/public/web/model.json`（~45 KB）
- `js/examples/minimal-example/public/web/group1-shard1of1.bin`（~625 KB）

规避：[`scripts/fetch-models.sh`](../scripts/fetch-models.sh) 拉取到 `public/web/`，使 dev server 正好在 `/web/model.json` 提供。权重已 gitignore（二进制文件不入库）。

## 问题 3：MediaPipe 资源走 Google CDN

`dist/index.js` 内硬编码：
```
https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
```

影响：
- Phase 0 **需要联网**，且依赖该域名在部署网络内可达；
- 教室 / 内网环境不可控；
- 自托管需要 patch 依赖，`fetch-models.sh` 解决不了。

Phase 1 待办：从源码构建时把 landmarker 资源改为自托管。

## 问题 4：运行时依赖里混入了构建期依赖

`dependencies` 中含 `worker-loader`（webpack loader）与 `npm-run-all`（脚本运行器），二者应属 `devDependencies`。这不影响功能，但说明包的发布流程未经打磨——与「v0.0.2、10 个月未更新」的信号一致。

## 对方案的影响

原方案把 WebEyeTrack 定为主通路，理由（MIT、含头姿、少样本标定、本地推理）依然成立，**但成熟度评估必须下调**：这是一份论文的参考实现，不是生产库。

因此：

1. **`GazeEstimator` 适配器边界从第一天就存在**，而不是等到需要换后端时再抽。见 [`src/core/estimator.ts`](../src/core/estimator.ts)。计划中的其他实现：WebGazer（对照基线）、ONNX Runtime Web + L2CS-Net（高精度模式）。
2. **Phase 0 的结论必须是实测数字**。论文的 2.32 cm / 4.56 cm 是在 GazeCapture / MPIIFaceGaze 离线数据集上得到的，不能当作网页场景的验收标准，也不能当作立项依据。
3. 若 Phase 0 未过 3° 门槛，备选是商业 SDK **Eyedid（原 SeeSo）**——同样全本地计算，工程成熟度明显更高，代价是需要 license key。

## 未解决的问题

`normPog` 的参考系（视口 vs 物理屏幕）在上游文档中表述为「屏幕中心」，但训练数据是设备屏幕相对的，而浏览器组件只能观测视口。二者差异会直接产生系统性偏差。Phase 0 需要实测判定：先按视口标定验证一次，再把窗口缩到半屏高度重测——若误差随视口缩小而跳升，即为屏幕相对。开关见 `src/main.ts` 的 `REFERENCE_FRAME`。
