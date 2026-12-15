# Retro Studio 3D Scene

基于原生 Three.js 封装的复古工作室 3D 交互场景模块（框架无关，可直接集成至 Vue / React / 原生项目）。

## 核心特性

* **全烘焙工作流 + Draco / WebP 压缩**：低显存占用、高帧率，内置本地 Draco 解码器，无外部 CDN 依赖。
* **横/竖屏双机位平滑切换**：自动检测容器宽高比（`< 1` 切换为竖屏机位，`>= 1` 切换为横屏机位），在窗口缩放时平滑过渡位置、旋转与 FOV，并支持对两台相机分别进行细微调试。
* **聚焦 Screen 的视差交互**：在不改变原始构图视角的前提下，以 `Screen` 网格为焦点进行鼠标阻尼视差互动。
* **入场推进与浮层聚焦运镜**：支持页面加载完成自动入场推进，以及展开/收起列表浮层时沿 `Screen` 方向平滑推进与退回（聚焦期间自动冻结鼠标视差，支持中途无缝折返）。
* **CRT 屏幕动态换图**：支持外部传入任意本地路径或 CDN/OSS 图片链接，内置暗屏占位纹理与异步加载防竞态机制，切换时自动播放 CRT 换台干扰动画。
* **自定义 Shader 与后期**：内置体积光束、UnrealBloom 泛光以及饱和度/对比度调色通道。

## 本地运行预览

```bash
npm install
npm run dev
```

## 集成到你的项目（以 Vue 3 为例）

### 1. 安装依赖

确保目标项目已安装 `three`（需 `>= 0.160.0`，以支持 `AgXToneMapping`）：

```bash
npm install three
```

### 2. 复制模块与资源

将本仓库中的以下两个目录复制到你的项目中：

* `src/retro-studio/` -> 复制到你的 `src/retro-studio/`（核心代码）
* `public/retro-studio/` -> 复制到你的 `public/retro-studio/`（包含 Draco 解码器、GLB 模型与烘焙贴图）

> 后续场景迭代时，只需直接覆盖上述两个目录即可，无需修改业务侧接入代码。

### 3. 在 Vue 3 组件中使用

```vue
<template>
  <div class="scene-wrapper">
    <!-- 3D 渲染容器（必须具有明确的宽高） -->
    <div ref="containerRef" class="scene-container"></div>

    <!-- 业务 UI 示例 -->
    <div class="controls">
      <button @click="switchScreen('https://example.com/project-cover.jpg')">
        切换屏幕画面
      </button>
      <button @click="openList">打开项目列表（推进）</button>
      <button @click="closeList">返回主场景（退回）</button>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { RetroStudio } from '@/retro-studio';

const containerRef = ref(null);
const isListOpen = ref(false);
let studio = null;

onMounted(() => {
  studio = new RetroStudio(containerRef.value, {
    assetBasePath: '/retro-studio',
    defaultScreenImage: 'https://example.com/initial-cover.jpg', // 由外部业务传入初始封面
    cameraOffset: { x: 0, y: 0, z: 0 },
    cameras: {
      landscape: {
        offset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0 },
        fov: null,
        fovOffset: 0,
      },
      portrait: {
        offset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0 },
        fov: null,     // 填具体数字可直接覆盖 Blender FOV
        fovOffset: 10, // 在 Blender 原 FOV 基础上增减
      },
    },
    cameraSwitch: {
      damping: 5.0,
    },
    sceneTransition: {
      autoEnter: true,
      enterSpeed: 1.2,
      enterAmplitude: 0.25,
      focusSpeed: 1.6,
      focusAmplitude: 0.55,
      returnSpeed: 1.4,
    },
    parallax: {
      rangeX: 0.1,
      rangeY: 0.1,
      damping: 3.0,
    },
    bloom: {
      enabled: true,
      strength: 0.25,
      radius: 0.5,
      threshold: 0.85,
    },
    colorGrading: {
      enabled: true,
      saturation: 1.45,
      contrast: 1.25,
      brightness: 0.0,
    },
  });
});

const switchScreen = (url) => {
  studio?.setScreenImage(url);
};

// 展开浮层列表并向 Screen 推进
const openList = () => {
  isListOpen.value = true;
  studio?.focusScreen();
};

// 收起浮层列表并退回正常机位
const closeList = () => {
  isListOpen.value = false;
  studio?.returnToScene();
};

// 必须调用 dispose() 释放 WebGL 上下文与事件监听，防止路由切换导致内存泄漏
onUnmounted(() => {
  studio?.dispose();
  studio = null;
});
</script>

<style scoped>
.scene-container {
  width: 100%;
  height: 100vh;
  overflow: hidden;
}
</style>
```

## 初始化配置项 (`options`)

| 参数 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `assetBasePath` | `string` | `'/retro-studio'` | 静态资源根目录（部署在二级路径时需同步修改） |
| `dracoDecoderPath` | `string` | `''` | 自定义 Draco 解码器路径，留空默认读取 `${assetBasePath}/draco/` |
| `textureExt` | `string` | `'webp'` | 烘焙贴图文件后缀名（`'webp'` / `'png'` / `'jpg'`） |
| `defaultScreenImage` | `string` | `''` | 屏幕初始显示的封面图 URL，留空时显示暗屏待机效果 |
| `background` | `string` | `'#1a1a1a'` | 场景背景色 |
| `cameraOffset` | `object` | `{ x: 0, y: 0, z: 0 }` | 全局摄像机位置偏移（对横/竖屏机位同时生效） |
| `cameras` | `object` | 见下方说明 | 分别微调 `landscape`（横屏）和 `portrait`（竖屏）相机的位置、角度与 FOV |
| `cameraSwitch` | `object` | `{ damping: 5.0 }` | 横/竖屏切换摄像机时的平滑过渡阻尼（越大切换越快） |
| `sceneTransition` | `object` | 见下方说明 | 初始入场推进、展开浮层向 `Screen` 推进与退回的速度/幅度参数 |
| `parallax` | `object` | `{ rangeX: 0.1, rangeY: 0.1, damping: 3.0, lookDistance: 5 }` | 鼠标视差幅度、阻尼系数与兜底焦点距离 |
| `bloom` | `object` | `{ enabled: true, strength: 0.25, radius: 0.5, threshold: 0.85 }` | 泛光后期参数 |
| `colorGrading` | `object` | `{ enabled: true, saturation: 1.45, contrast: 1.25, brightness: 0.0 }` | 画面饱和度、对比度与亮度微调 |

### `cameras` 子配置说明

`cameras.landscape`（横屏，默认 `fovOffset: 0`）与 `cameras.portrait`（手机竖屏，默认 `fovOffset: 25`）均支持以下字段：

* `offset`: `{ x, y, z }` — 该机位专属的位置微调偏移。
* `rotationOffset`: `{ x, y, z }` — 该机位专属的角度微调（单位：度；`x` 俯仰、`y` 左右偏航、`z` 滚转）。
* `fov`: `number | null` — 传入数字直接覆盖 Blender 原始 FOV；为 `null` 时使用 Blender 原始 FOV。
* `fovOffset`: `number` — 在基准 FOV 上增减的微调值。

### `sceneTransition` 子配置说明

* `autoEnter`: `boolean`（默认 `true`）— 模型加载完成后是否自动播放初始入场推进动画。
* `enterSpeed`: `number`（默认 `1.2`）— 初始入场推进速度（`1.0` 约耗时 1 秒，越大越快）。
* `enterAmplitude`: `number`（默认 `0.25`）— 初始入场推进幅度（相对相机到 `Screen` 距离的比例）。
* `focusSpeed`: `number`（默认 `1.6`）— 调用 `focusScreen()` 向 `Screen` 推进的速度。
* `focusAmplitude`: `number`（默认 `0.55`）— 调用 `focusScreen()` 向 `Screen` 推进的幅度（上限 `0.92`，防止穿模）。
* `returnSpeed`: `number`（默认 `1.4`）— 调用 `returnToScene()` 从 `Screen` 退回正常机位的速度。

## 实例方法 (API)

* **`studio.setScreenImage(url)`**
  切换 CRT 屏幕封面图（支持外部 CDN/OSS 链接；若模型尚未加载完会自动缓存，快速连续调用会自动丢弃过期请求），切换时触发换台干扰过渡动画并释放旧贴图显存。

* **`studio.enterScene(options?)`**
  播放初始入场推进动画（从后方推入正常机位），返回 `Promise`。可按需传入 `{ speed, amplitude }` 临时覆盖默认参数。

* **`studio.focusScreen(options?)`**
  展开列表浮层时调用：摄像机从当前位置向 `Screen` 平滑推进，同时冻结鼠标视差，返回 `Promise`。可按需传入 `{ speed, amplitude }` 临时覆盖默认参数。

* **`studio.returnToScene(options?)`**
  收起列表浮层回到主页面时调用：摄像机从当前推进位置平滑退回正常机位并恢复鼠标视差，返回 `Promise`。可按需传入 `{ speed }` 临时覆盖默认速度。

* **`studio.setSceneTransition({ enterSpeed, enterAmplitude, focusSpeed, focusAmplitude, returnSpeed })`**
  运行时动态调整入场、聚焦推进与退回的速度和幅度参数。

* **`studio.setCameraConfig(modeOrMap, config)`**
  运行时动态微调横/竖屏两台相机的参数，当前激活的机位会平滑过渡到新参数：
  * 单台修改：`studio.setCameraConfig('portrait', { fov: 55, offset: { y: 0.1 }, rotationOffset: { x: -2 } })`
  * 同时修改：`studio.setCameraConfig({ landscape: { fovOffset: -2 }, portrait: { fov: 58, offset: { z: 0.3 } } })`

* **`studio.setCameraSwitch({ damping })`**
  运行时动态调整横/竖屏切换摄像机时的平滑过渡阻尼。

* **`studio.setCameraOffset(x, y, z)`**
  运行时动态调整全局摄像机基准位置偏移。

* **`studio.setParallax({ rangeX, rangeY, damping })`**
  运行时动态修改鼠标视差移动幅度与阻尼。

* **`studio.setBloom({ enabled, strength, radius, threshold })`**
  运行时动态调整泛光后期强度与阈值。

* **`studio.setColorGrading({ enabled, saturation, contrast, brightness })`**
  运行时动态调整画面饱和度、对比度与亮度。

* **`studio.dispose()`**
  停止渲染循环、解绑监听、销毁几何体/材质/贴图及 WebGL 渲染器（组件卸载时**必须调用**）。

## 注意事项

1. **容器尺寸**：传入的 `container` 必须是普通块级元素（如 `<div>`），不能是 `<canvas>`，且挂载时需有非零宽高。
2. **二级路径部署**：如果项目部署在非根目录（如 `https://example.com/app/`），初始化时请将 `assetBasePath` 设为 `'/app/retro-studio'`，确保模型、贴图与 `.wasm` 解码器正常加载。