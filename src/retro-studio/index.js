import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { World } from "./World.js";
import { CameraParallax } from "./CameraParallax.js";
import { ColorGradingShader } from "./ColorGradingShader.js";

const DEFAULT_CAMERA_TUNING = {
    offset: { x: 0, y: 0, z: 0 },
    rotationOffset: { x: 0, y: 0, z: 0 }, // 单位：度（x 俯仰、y 偏航、z 滚转）
    fov: null, // 填数字直接覆盖 Blender FOV，null 则使用 Blender 原始 FOV
    fovOffset: 0, // 在基准 FOV 上增减的微调值
};

function mergeCameraTuning(base, override = {}) {
    return {
        ...base,
        ...override,
        offset: { ...base.offset, ...override.offset },
        rotationOffset: {
            ...base.rotationOffset,
            ...override.rotationOffset,
        },
    };
}

export class RetroStudio {
    constructor(container, options = {}) {
        this.container = container;
        this.isDisposed = false;
        this.rafId = null;

        this.config = {
            assetBasePath: "/retro-studio",
            background: "#1a1a1a",
            textureExt: "webp",
            defaultScreenImage: "",
            dracoDecoderPath: "",
            ...options,
            cameraOffset: { x: 0, y: 0, z: 0, ...options.cameraOffset },
            cameras: {
                landscape: mergeCameraTuning(
                    DEFAULT_CAMERA_TUNING,
                    options.cameras?.landscape,
                ),
                portrait: mergeCameraTuning(
                    {
                        ...DEFAULT_CAMERA_TUNING,
                        fovOffset: 20, // 手机竖屏默认略微拉宽视角，按实际观感自由调整或改用 fov 指定
                    },
                    options.cameras?.portrait,
                ),
            },
            parallax: {
                rangeX: 0.1,
                rangeY: 0.1,
                damping: 3.0,
                lookDistance: 5,
                ...options.parallax,
            },
            cameraSwitch: {
                damping: 5.0,
                ...options.cameraSwitch,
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

        this.cameraController = new CameraParallax(this.camera, {
            ...this.config.parallax,
            switchDamping: this.config.cameraSwitch.damping,
        });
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
            200,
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

        this.world?.onResize(width, height);

        const pixelRatio = Math.min(window.devicePixelRatio, 2);
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(pixelRatio);
        this.composer.setSize(width, height);
        this.composer.setPixelRatio(pixelRatio);
    }

    // ================= 对外暴露的控制 API =================

    setScreenImage(url) {
        this.world.setScreenImage(url);
    }

    /**
     * 动态微调横屏/竖屏两台相机的参数，支持两种传参方式：
     * 1. 单台修改：setCameraConfig('portrait', { fov: 55, offset: { y: 0.1 }, rotationOffset: { x: -2 } })
     * 2. 同时修改：setCameraConfig({ landscape: { fovOffset: -2 }, portrait: { fov: 58, offset: { z: 0.3 } } })
     */
    setCameraConfig(modeOrMap, config) {
        if (typeof modeOrMap === "string") {
            if (!this.config.cameras[modeOrMap]) return;
            this.config.cameras[modeOrMap] = mergeCameraTuning(
                this.config.cameras[modeOrMap],
                config,
            );
        } else if (modeOrMap && typeof modeOrMap === "object") {
            if (modeOrMap.landscape) {
                this.config.cameras.landscape = mergeCameraTuning(
                    this.config.cameras.landscape,
                    modeOrMap.landscape,
                );
            }
            if (modeOrMap.portrait) {
                this.config.cameras.portrait = mergeCameraTuning(
                    this.config.cameras.portrait,
                    modeOrMap.portrait,
                );
            }
        }
        this.world?.refreshActiveCamera(false);
    }

    setCameraSwitch({ damping } = {}) {
        if (damping !== undefined)
            this.cameraController.switchDamping = damping;
    }

    setBloom({ enabled, strength, radius, threshold } = {}) {
        if (enabled !== undefined) this.bloomPass.enabled = enabled;
        if (strength !== undefined) this.bloomPass.strength = strength;
        if (radius !== undefined) this.bloomPass.radius = radius;
        if (threshold !== undefined) this.bloomPass.threshold = threshold;
    }

    setParallax({ rangeX, rangeY, damping } = {}) {
        if (rangeX !== undefined) this.cameraController.rangeX = rangeX;
        if (rangeY !== undefined) this.cameraController.rangeY = rangeY;
        if (damping !== undefined) this.cameraController.damping = damping;
    }

    /** 全局摄像机位置偏移（对横/竖屏同时生效） */
    setCameraOffset(x, y, z) {
        this.config.cameraOffset = { x, y, z };
        this.world.applyCameraOffset(x, y, z);
    }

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

    dispose() {
        this.isDisposed = true;
        window.cancelAnimationFrame(this.rafId);
        this.resizeObserver?.disconnect();
        this.cameraController?.dispose();
        this.world?.dispose();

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