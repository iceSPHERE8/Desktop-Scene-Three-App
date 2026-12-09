import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { World } from "./World.js";
import { CameraParallax } from "./CameraParallax.js";

import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { ColorGradingShader } from "./ColorGradingShader.js";

export class RetroStudio {
    constructor(container, options = {}) {
        this.container = container;
        this.isDisposed = false;
        this.rafId = null;

        // 合并默认配置（对方只需要传想改的字段）
        this.config = {
            assetBasePath: "/retro-studio",
            background: "#1a1a1a",
            textureExt: "png",
            defaultScreenImage: "/retro-studio/textures/screen_1.jpg",
            dracoDecoderPath: "",
            ...options,
            cameraOffset: { x: 0, y: 0, z: 0, ...options.cameraOffset },
            parallax: {
                rangeX: 0.1,
                rangeY: 0.1,
                damping: 3.0,
                lookDistance: 5,
                ...options.parallax,
            },
            bloom: {
                enabled: true,
                strength: 0.25,
                radius: 0.5,
                threshold: 0.85,
                ...options.bloom,
            },
            colorGrading: {
                enabled: true,
                saturation: 1.45,
                contrast: 1.25,
                brightness: 0.0,
                ...options.colorGrading,
            },
        };

        this.sizes = {
            width: container.clientWidth || window.innerWidth,
            height: container.clientHeight || window.innerHeight,
        };

        this.initScene();
        this.initCamera();
        this.initRenderer();
        this.initPostProcessing();

        this.cameraController = new CameraParallax(
            this.camera,
            this.config.parallax,
        );
        this.world = new World(this);

        this.clock = new THREE.Clock();
        this.initResizeObserver();
        this.tick();
    }

    initScene() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(this.config.background);
    }

    initCamera() {
        this.camera = new THREE.PerspectiveCamera(
            45,
            this.sizes.width / this.sizes.height,
            0.1,
            100,
        );
        this.scene.add(this.camera);
    }

    initRenderer() {
        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: "high-performance",
        });
        this.renderer.setSize(this.sizes.width, this.sizes.height);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.AgXToneMapping;

        // 自动创建并挂载 canvas 到对方传入的容器里
        this.renderer.domElement.style.display = "block";
        this.renderer.domElement.style.width = "100%";
        this.renderer.domElement.style.height = "100%";
        this.container.appendChild(this.renderer.domElement);
    }

    initPostProcessing() {
        const renderTarget = new THREE.WebGLRenderTarget(
            this.sizes.width,
            this.sizes.height,
            {
                type: THREE.HalfFloatType,
                samples: 4,
            },
        );
        this.composer = new EffectComposer(this.renderer, renderTarget);
        this.renderPass = new RenderPass(this.scene, this.camera);
        this.composer.addPass(this.renderPass);

        const { strength, radius, threshold, enabled } = this.config.bloom;
        this.bloomPass = new UnrealBloomPass(
            new THREE.Vector2(this.sizes.width, this.sizes.height),
            strength,
            radius,
            threshold,
        );
        this.bloomPass.enabled = enabled;
        this.composer.addPass(this.bloomPass);

        this.composer.addPass(new OutputPass());

        // 4. 色彩调节通道（饱和度 / 对比度）
        const {
            enabled: cgEnabled,
            saturation,
            contrast,
            brightness,
        } = this.config.colorGrading;
        this.colorGradingPass = new ShaderPass(ColorGradingShader);
        this.colorGradingPass.enabled = cgEnabled;
        this.colorGradingPass.uniforms.uSaturation.value = saturation;
        this.colorGradingPass.uniforms.uContrast.value = contrast;
        this.colorGradingPass.uniforms.uBrightness.value = brightness;
        this.composer.addPass(this.colorGradingPass);
    }

    initResizeObserver() {
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.container);
    }

    resize() {
        if (this.isDisposed) return;
        const width = this.container.clientWidth;
        const height = this.container.clientHeight;
        if (width === 0 || height === 0) return;

        this.sizes.width = width;
        this.sizes.height = height;

        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();

        const pixelRatio = Math.min(window.devicePixelRatio, 2);
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(pixelRatio);
        this.composer.setSize(width, height);
        this.composer.setPixelRatio(pixelRatio);
    }

    // ================= 对外暴露的控制 API =================

    /** 切换 CRT 屏幕图片（带换台动画） */
    setScreenImage(url) {
        this.world.setScreenImage(url);
    }

    /** 动态调整 Bloom 参数 */
    setBloom({ enabled, strength, radius, threshold } = {}) {
        if (enabled !== undefined) this.bloomPass.enabled = enabled;
        if (strength !== undefined) this.bloomPass.strength = strength;
        if (radius !== undefined) this.bloomPass.radius = radius;
        if (threshold !== undefined) this.bloomPass.threshold = threshold;
    }

    /** 动态调整鼠标视差参数 */
    setParallax({ rangeX, rangeY, damping } = {}) {
        if (rangeX !== undefined) this.cameraController.rangeX = rangeX;
        if (rangeY !== undefined) this.cameraController.rangeY = rangeY;
        if (damping !== undefined) this.cameraController.damping = damping;
    }

    /** 动态调整摄像机基准位置偏移 */
    setCameraOffset(x, y, z) {
        this.config.cameraOffset = { x, y, z };
        this.world.applyCameraOffset(x, y, z);
    }

    /** 动态调整画面饱和度和对比度 */
    setColorGrading({ enabled, saturation, contrast, brightness } = {}) {
        if (enabled !== undefined) this.colorGradingPass.enabled = enabled;
        if (saturation !== undefined)
            this.colorGradingPass.uniforms.uSaturation.value = saturation;
        if (contrast !== undefined)
            this.colorGradingPass.uniforms.uContrast.value = contrast;
        if (brightness !== undefined)
            this.colorGradingPass.uniforms.uBrightness.value = brightness;
    }

    // =======================================================

    tick() {
        if (this.isDisposed) return;
        this.rafId = window.requestAnimationFrame(() => this.tick());

        const delta = this.clock.getDelta();
        this.cameraController.update(delta);
        this.world.update?.(delta);
        this.composer.render();
    }

    /** 组件卸载时必须调用，防止内存和显存泄漏 */
    dispose() {
        this.isDisposed = true;
        window.cancelAnimationFrame(this.rafId);
        this.resizeObserver?.disconnect();
        this.cameraController?.dispose();
        this.world?.dispose();

        // 遍历释放几何体、材质、贴图
        this.scene.traverse((obj) => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
                const materials = Array.isArray(obj.material)
                    ? obj.material
                    : [obj.material];
                materials.forEach((mat) => {
                    Object.values(mat).forEach(
                        (val) => val?.isTexture && val.dispose(),
                    );
                    mat.dispose();
                });
            }
        });

        this.composer.dispose();
        this.renderer.dispose();
        this.renderer.domElement.remove();
    }
}
