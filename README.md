# Retro Studio 3D Scene

基于原生 Three.js 封装的复古工作室 3D 交互场景模块（框架无关，可直接集成至 Vue / React / 原生项目）。

## 核心特性

* **全烘焙工作流 + Draco 压缩**：低显存占用、高帧率，内置本地 Draco 解码器，无外部 CDN 依赖。
* **视差交互**：自动接管 Blender 相机机位，支持鼠标阻尼视差与位移幅度限制。
* **CRT 屏幕动态换图**：支持外部传入任意图片 URL，切换时自动播放 CRT 换台干扰动画。
* **自定义 Shader 与后期**：内置体积光束、UnrealBloom 泛光以及饱和度/对比度调色通道。

---

## 本地运行预览

```bash
npm install
npm run dev
```

---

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
    <button @click="switchScreen('/images/demo.jpg')">切换屏幕画面</button>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { RetroStudio } from '@/retro-studio';

const containerRef = ref(null);
let studio = null;

onMounted(() => {
  studio = new RetroStudio(containerRef.value, {
    assetBasePath: '/retro-studio',
    defaultScreenImage: '/retro-studio/textures/screen_1.jpg',
    cameraOffset: { x: 0, y: 0, z: 0 },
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

---

## 初始化配置项 (`options`)

| 参数 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `assetBasePath` | `string` | `'/retro-studio'` | 静态资源根目录（部署在二级路径时需同步修改） |
| `dracoDecoderPath` | `string` | `''` | 自定义 Draco 解码器路径，留空默认读取 `${assetBasePath}/draco/` |
| `textureExt` | `string` | `'webp'` | 烘焙贴图文件后缀名（`'png'` / `'jpg'` / `'webp'`） |
| `defaultScreenImage` | `string` | `'/retro-studio/textures/screen_1.jpg'` | 屏幕初始显示的图片路径 |
| `background` | `string` | `'#1a1a1a'` | 场景背景色 |
| `cameraOffset` | `object` | `{ x: 0, y: 0, z: 0 }` | 相对 Blender 原始机位的偏移量 |
| `parallax` | `object` | `{ rangeX: 0.1, rangeY: 0.1, damping: 3.0, lookDistance: 5 }` | 鼠标视差幅度、阻尼系数与焦点距离 |
| `bloom` | `object` | `{ enabled: true, strength: 0.25, radius: 0.5, threshold: 0.85 }` | 泛光后期参数 |
| `colorGrading` | `object` | `{ enabled: true, saturation: 1.45, contrast: 1.25, brightness: 0.0 }` | 画面饱和度、对比度与亮度微调 |

---

## 实例方法 (API)

* **`studio.setScreenImage(url)`**
  切换 CRT 屏幕贴图，自动触发换台干扰过渡动画并释放旧贴图显存。
* **`studio.setCameraOffset(x, y, z)`**
  运行时动态调整摄像机相对原机位的基准偏移。
* **`studio.setParallax({ rangeX, rangeY, damping })`**
  运行时动态修改鼠标视差移动幅度与阻尼。
* **`studio.setBloom({ enabled, strength, radius, threshold })`**
  运行时动态调整泛光后期强度与阈值。
* **`studio.setColorGrading({ enabled, saturation, contrast, brightness })`**
  运行时动态调整画面饱和度、对比度与亮度。
* **`studio.dispose()`**
  停止渲染循环、解绑监听、销毁几何体/材质/贴图及 WebGL 渲染器（组件卸载时**必须调用**）。

---

## 注意事项

1. **容器尺寸**：传入的 `container` 必须是普通块级元素（如 `<div>`），不能是 `<canvas>`，且挂载时需有非零宽高。
2. **二级路径部署**：如果项目部署在非根目录（如 `https://example.com/app/`），初始化时请将 `assetBasePath` 设为 `'/app/retro-studio'`，确保模型、贴图与 `.wasm` 解码器正常加载。