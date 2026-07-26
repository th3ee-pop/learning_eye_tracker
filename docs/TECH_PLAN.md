# 技术方案：教育场景网页端视线追踪组件

调研日期：2026-07-26

## 1. 需求

在 Web 端嵌入任意系统/平台后：唤起摄像头采集面部数据 → 分析眼动轨迹 → 把轨迹与网页视觉元素位置对应，实现视线追踪。

## 2. 调研结论

**没有任何开源项目能直接满足全部需求**（嵌入即用 + 视线与 DOM 元素对应）。但组合现有组件完全可行，2025 年之后的新方案让这件事比两年前容易很多。**最薄的一环恰好是「视线到网页元素的映射」，那也就是本项目的差异化所在。**

### L1 端到端浏览器眼动库

| 项目 | 状态 | 评价 |
|---|---|---|
| WebGazer.js（Brown） | 2026-02 官方声明「功能正常但不再保证更新」 | 事实基线。纯 JS、鼠标点击自标定。**无头姿补偿**，20 分钟误差 ~5cm → ~10cm；论文平均 4.17° |
| **WebEyeTrack**（arXiv:2508.19544） | MIT，`webeyetrack@0.0.2` | **本项目主通路。** MediaPipe 478 点 + BlazeGaze(670KB CNN) + MAML 少样本标定（最少 9 点）。⚠️ 见 [DEPENDENCY_AUDIT.md](DEPENDENCY_AUDIT.md) |
| EyeGesturesLite | GPL-3 | 定位偏眼动交互而非研究级采集；**GPL 对嵌入式组件是硬伤** |

### L2 感知底座

- **MediaPipe Face Landmarker**（`@mediapipe/tasks-vision`）：478 个 3D 关键点 + 52 blendshape（含眨眼）+ 面部变换矩阵，含 iris/瞳孔轮廓。官方明确：iris 追踪本身**不推断注视点**，只给几何。
- **ONNX Runtime Web + L2CS-Net / MobileGaze**（Gaze360 训练，有 ONNX 导出）：哈佛 MMLA 已证明可在浏览器内跑，WebGPU 下 15–20 FPS，无 WebGPU 降级 WASM。精度上限更高，功耗与兼容性代价大 → 作为桌面端「高精度模式」。

### L3 实验范式（直接抄 jsPsych 的最佳实践）

- `webgazer-init-camera` / `webgazer-calibrate` / `webgazer-validate` 三件套。关键是 **validate**：用独立验证点测实际精度与采样率，据此决定是否重标定。
- `virtual-chinrest`（Li, Joo, Yeatman & Reinecke, 2020）：信用卡缩放 + 盲点测量推算观看距离。**这是把 px 误差换算成度数、并跨设备可比的前提。** 已实现于 `src/core/chinrest.ts`。

### L4 视线→网页元素映射（唯一没有成熟开源件的环节）

- **EyeSite**：实时与浏览器通信，屏幕坐标 → 页面坐标 → DOM point-to-element 映射。思路正确，无可用实现。
- **Gaze2AOI**（arXiv:2411.13346，开源）：走 YOLOv8 视觉检测自动标注 AOI，输出 TTFF / dwell time / 回视频次。适合非 DOM 场景（视频、canvas、PDF），作为补充通路。
- **Pupil Labs web-aois**：商业硬件配套，但解决了**滚动时 AOI 映射保持一致**，设计可参考。
- 早期工作：WebGazeAnalyzer、GazeTracker 的「LookZones」（基于 HTML 元素自动生成 AOI）。

### L5 商业 SDK（备选与对标）

- **Eyedid（原 SeeSo, VisualCamp）**：iOS/Android/Unity/**Web(JS)**/Windows，**全本地计算**，需 license key。工程成熟度明显高于开源方案 → **Phase 0 未过门槛时的备选**。
- **GazeCloudAPI / GazeRecorder**：云端 API，图像要出设备 → 教育场景（尤其未成年人）合规风险过高，**排除**。
- **RealEye**：SaaS 研究平台，用于精度对标。

## 3. 架构

```
┌─ 治理层  Consent / 权限 / 审计 / 数据最小化开关
├─ 分析层  注视点聚类(I-DT) · 扫视 · AOI 指标 · 热图 · 轨迹回放
├─ 映射层  Gaze → Viewport → Document → AOI(DOM/自定义)   ← 核心自研
├─ 标定层  虚拟下巴托 · 9点标定 · 独立验证 · 漂移检测与重标定
├─ 估计层  BlazeGaze (TF.js) [+ ONNX/L2CS 高精度模式]
├─ 感知层  MediaPipe Face Landmarker (478 pts + blendshapes + 头姿)
└─ 采集层  getUserMedia + 帧级时间戳
```

所有视线后端在 `GazeEstimator` 接口之后（`src/core/estimator.ts`）。这不是过度设计：主通路是 v0.0.2 且已停更，换后端必须廉价。

## 4. 关键难点与对策

### 难点 1：三重坐标系变换（最容易做错）

```
归一化视线 [-0.5,0.5]²  →  ×(参考矩形宽高)  →  viewport CSS px
                        →  +(scrollX, scrollY)  →  document px
                        →  DPR / zoom 校正  →  逻辑布局坐标
```

必须同时记录 `innerWidth/Height`、`devicePixelRatio`、`visualViewport.scale`、`scrollX/Y`、以及虚拟下巴托的 px/cm。**任何一项缺失，数据后期无法跨设备聚合。** 实现见 `src/core/geometry.ts`、`src/core/types.ts` 的 `ViewingGeometry`。

⚠️ 未决问题：`normPog` 的参考系是视口还是物理屏幕。Phase 0 实测判定，见依赖审计末节。

### 难点 2：AOI 映射不能用「一个点打一个元素」

webcam 误差在 2–4° 量级，屏幕上就是 2–4 cm 的不确定圆。一个 16px 的按钮落在这个圆里毫无统计意义。正确做法是把注视点当作带不确定性的圆盘，对 AOI 做重叠加权分配：

```ts
function attributeGaze(gaze: Point, sigmaPx: number, aois: AOI[]) {
  return aois
    .map(aoi => ({ aoi, w: gaussianOverlap(gaze, sigmaPx, aoi.rect) }))
    .filter(x => x.w > THRESHOLD);   // 一个样本可归属多个 AOI，带权重
}
```

`sigmaPx` 来自验证阶段的实测误差，**每个用户每个会话都不同**。同时主动约束 AOI 粒度：**段落级 / 图表级 / 题目级，而非字词级**。已有 WebGazer 研究正是因此只做 region-level 分析。

### 难点 3：AOI 的稳定身份与动态布局

- 声明式标注 `<div data-aoi="q3-stem" data-aoi-type="question">`；未标注时回退到稳定 CSS 选择器路径 + 内容哈希。
- `ResizeObserver` + `IntersectionObserver` + 滚动节流维护**空间索引（R-tree）**，而非每帧调 `getBoundingClientRect()`（触发强制重排，30Hz 下必卡）。
- 每个采样点落一份 `layoutVersion`，布局变更时递增，保证离线可重建。

### 难点 4：头动漂移

WebGazer 的教训。对策：头姿向量入模（WebEyeTrack 已内建）+ **在线漂移监测**——利用页面自然锚点（点击答案、拖动滑块的瞬间视线极可能在目标上）做隐式再标定（`estimator.notifyClick()`）+ **周期性显式验证**（每 5–8 分钟一个 1 秒注视校验，伪装成过场动画），不通过则提示重标定。

### 难点 5：注视点检测

30Hz 低采样率下用 **I-DT（离散度阈值）** 而非 I-VT——速度微分会放大噪声。离散度阈值 ≈ 1.5 × 实测误差，最小持续 100ms。实现见 `src/core/fixation.ts`。

## 5. 交付形态

三种打包，同一内核：

1. **npm SDK**（`@…/gaze-core`）：框架无关，自家平台深度集成。
2. **Web Component**（`<gaze-tracker>`，Shadow DOM 隔离）：一行标签嵌入任意页面。
3. **单文件 script + 自动 AOI 推断**：给无法改造的第三方 LMS（Moodle/Canvas/雨课堂），靠 `data-aoi` 或启发式规则（`<p>/<img>/<h*>/<table>` + 语义标签）自动切 AOI。

❗ **不要用 iframe**：`getUserMedia` 需要 `allow="camera"` 权限委派，且跨源 iframe 拿不到宿主 DOM，AOI 映射直接失效。

## 6. 数据模型（Supabase / Postgres）

```
sessions      (id, user_id, started_at, device_meta, calib_meta, px_per_cm, screen_dist_cm)
calibrations  (session_id, seq, points[], validation_error_px, validation_error_deg, sample_rate_hz)
gaze_samples  (session_id, t_ms, x_vp, y_vp, scroll_x, scroll_y, conf, eye_state, head_pose[6])
fixations     (session_id, t_start, dur_ms, x, y, dispersion)
aoi_defs      (session_id, layout_version, aoi_key, type, rect, selector)
aoi_hits      (fixation_id, aoi_key, weight)
```

原始 `gaze_samples` 30Hz 一小时 ≈ 10 万行/人 → 前端必须 buffer + 批量压缩上传（Float32Array 定长编码，2 秒一批），并提供「只上传 fixation」的降载开关。**视频帧永不离开设备**——既是性能选择也是合规选择。

## 7. 精度边界：先对齐「能做什么」

| 能做 | 做不到 |
|---|---|
| 段落/区块级注意力分布 | 逐词阅读轨迹、回视单词分析 |
| TTFF、停留时长、回视次数（区块级） | 微眼跳、瞳孔直径认知负荷推断 |
| 注意力热图、屏幕区域切换序列 | 精确阅读速度 / 眼跳幅度测量 |
| 分心检测（离屏、闭眼、头姿偏离） | 与 Tobii/EyeLink 同级的实验结论 |
| 组间对比（A/B 教学材料） | 个体绝对值诊断 |

**把这条边界写进产品文档**，否则会被当成「假的眼动仪」。

## 8. 合规（教育场景最大风险，不是技术）

摄像头面部数据在《个人信息保护法》下属**敏感个人信息**：

1. **单独同意**，不能混在总用户协议里；说明目的、方式、范围、保存期限。
2. **未满 14 周岁需监护人同意**——在线学习场景几乎必然触及。
3. **数据最小化**：默认只出坐标不出图像；视频帧即用即弃，绝不上传。
4. **可见的进行中指示器 + 一键停止**，停止后本地缓冲立即清除。
5. 涉及境外/科研发表则同步准备 IRB 与 GDPR 路径。
6. 建议做**个人信息影响评估（PIPIA）**并留档。

## 9. 路线图

**Phase 0 — 可行性验证（1–2 周）· 当前阶段**
产出：5–8 台真实设备（含低端笔记本、不同光照）的实测误差表（px 与度数）、采样率、CPU 占用、20–30 分钟漂移曲线。同时跑 WebGazer 做对照。
**决策门槛：中位误差 ≤ 3° 且 30 分钟漂移 ≤ 1.5 倍**，否则改选 Eyedid SDK。

**Phase 1 — 内核 SDK（3–4 周）**
采集/估计/标定层 + 推理移入 Web Worker（需从上游源码构建）+ 漂移检测 + I-DT + 数据编码上传。

**Phase 2 — AOI 映射层（3–4 周）· 核心差异化**
声明式 `data-aoi` + 空间索引 + 高斯加权归属 + 布局版本化 + 自动 AOI 推断。

**Phase 3 — 组件化与分析（3–4 周）**
Web Component 封装、热图/轨迹回放、AOI 指标看板、数据导出（兼容 jsPsych/Tobii 格式便于对比研究）。

**Phase 4 — 合规与试点（2–3 周）**
同意流程、PIPIA、真实课堂小规模试点 + 与 Eyedid/RealEye 精度对标。

## 10. 参考来源

- WebGazer：[官网](https://webgazer.cs.brown.edu/) · [IJCAI'16 论文](https://www.ijcai.org/Proceedings/16/Papers/540.pdf) · [幼儿场景验证](https://pmc.ncbi.nlm.nih.gov/articles/PMC10841511/)
- WebEyeTrack：[arXiv:2508.19544](https://arxiv.org/html/2508.19544v1) · [GitHub (MIT)](https://github.com/RedForestAi/WebEyeTrack)
- MediaPipe：[Face Landmarker (Web)](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js) · [Iris](https://github.com/google/mediapipe/blob/master/docs/solutions/iris.md)
- 外观法模型：[L2CS-Net](https://arxiv.org/abs/2203.03339) · [MobileGaze/ONNX](https://github.com/yakhyo/gaze-estimation) · [Harvard MMLA 浏览器版](https://mmla.gse.harvard.edu/tools/l2cs-net/)
- 实验范式：[jsPsych 眼动总览](https://www.jspsych.org/v7/overview/eye-tracking/) · [webgazer-validate](https://www.jspsych.org/v7/plugins/webgazer-validate/)
- AOI：[Gaze2AOI](https://arxiv.org/html/2411.13346v1) · [EyeSite](https://www.semanticscholar.org/paper/EyeSite:-A-Framework-for-Browser-Based-Eye-Tracking/685909153f905e7dd23831976c1ea60a25a0e7f5) · [Pupil Labs Web AOIs](https://docs.pupil-labs.com/alpha-lab/web-aois/)
- 商业 SDK：[Eyedid 文档](https://docs.eyedid.ai/docs/document/eyedid-sdk-overview/) · [Eyedid Web JS API](https://docs.eyedid.ai/docs/api/web-api-docs/)
