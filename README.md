# learning_eye_tracker

面向在线学习场景的网页端视线追踪组件。目标能力：嵌入任意 Web 系统后唤起摄像头，分析眼动轨迹，并把注视点对应到页面视觉元素（AOI）上。

当前状态：**Phase 0 — 精度验证**。仓库里现在只有一个测量工具，没有产品代码。

## 为什么先做 Phase 0

实测误差数值会反向决定 AOI 粒度、注视点检测阈值，以及这条技术路线是否值得继续。所以在写任何架构代码之前，先在真实设备上把误差测出来。

参见 [docs/TECH_PLAN.md](docs/TECH_PLAN.md) 的完整方案，以及 [docs/DEPENDENCY_AUDIT.md](docs/DEPENDENCY_AUDIT.md)——上游依赖有两个阻断性缺陷，会影响你怎么跑这个项目。

## 快速开始

```bash
npm install
```

```bash
npm run fetch-models
```

```bash
npm run dev
```

打开 http://localhost:5173，按页面上的四步走：测量几何 → 启动摄像头 → 9 点校准 → 精度验证。

> `fetch-models` 是必需的：上游 npm 包没有附带模型权重，而 BlazeGaze 从硬编码路径 `/web/model.json` 加载。运行时还需要能访问 `storage.googleapis.com`（MediaPipe 资源）。

## Phase 0 怎么做才有意义

一台机器上的一次测量说明不了任何事。要得到能用于决策的结论：

- **5–8 台真实设备**，覆盖低端笔记本、外接显示器、不同摄像头素质；
- **不同光照**：正面光、背光（窗户在身后）、暗光。背光是在线学习最常见也最糟的情况；
- **每台设备记录**：中位误差（度）、采样率、fps、以及虚拟下巴托的试次离散度；
- **漂移测试**：校准后先验证一次，正常用 20–30 分钟再验证一次，不重新校准。WebGazer 正是在这一项上崩掉的（20 分钟内误差从 ~5 cm 涨到 ~10 cm）。

决策门槛：**中位误差 ≤ 3°，且 30 分钟后漂移 ≤ 1.5 倍**。达不到就转 Eyedid SDK，别硬撑。

3° 不是随便定的：它大致是笔记本正常观看距离下，段落级与图表级 AOI 还能被区分开的粒度。

## 数据与隐私

- 摄像头画面**只在本机浏览器内处理，不上传**；只有注视坐标留在内存，由操作者手动导出。
- 导出的 `*.gaze.json` 含逐帧原始样本，属参与者个人信息，**已 gitignore，不得入库**；按项目规定放审批过的对象存储。
- 摄像头面部数据在《个人信息保护法》下属敏感个人信息，正式试点前需完成单独同意、未成年人监护人同意与 PIPIA。详见技术方案的合规章节。

## 目录

```
src/core/     estimator(适配器边界) · geometry(坐标变换) · chinrest · calibration · fixation
src/ui/       overlay(靶点呈现) · report(结果与导出)
scripts/      fetch-models.sh
docs/         TECH_PLAN.md · DEPENDENCY_AUDIT.md
```

关键设计约定：所有视线后端都在 [`src/core/estimator.ts`](src/core/estimator.ts) 的 `GazeEstimator` 接口之后。上游主通路是 v0.0.2 且已 10 个月未更新，换后端必须是廉价操作。
