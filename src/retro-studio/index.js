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
    rotationOffset: { x: 0, y: 0, z: 0 },
    fov: null,
    fovOffset: 0,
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
                        fovOffset: 25,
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
            sceneTransition: {
                autoEnter: true, // 页面加载完成后是否自动播放入场推进
                enterSpeed: 1.2, // 初始入场推进速度
                enterAmplitude: 0.25, // 初始入场推进幅度
                focusSpeed: 1.6, // 打开列表：向 Screen 推进速度
                focusAmplitude: 0.55, // 打开列表：向 Screen 推进幅度（0 ~ 0.92）
                returnSpeed: 1.4, // 关闭列表：从 Screen 退回正常机位速度
                ...options.sceneTransition,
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
            enterSpeed: this.config.sceneTransition.enterSpeed,
            enterAmplitude: this.config.sceneTransition.enterAmplitude,
            focusSpeed: this.config.sceneTransition.focusSpeed,
            focusAmplitude: this.config.sceneTransition.focusAmplitude,
            returnSpeed: this.config.sceneTransition.returnSpeed,
        });
        this.world = new World(this);

        this.timer = new THREE.Timer();
        this.timer.connect(document); // 切换标签页时自动暂停计时，防止切回画面跳帧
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

    /** 播放初始入场推进动画（从后方推入正常机位） */
    enterScene(options) {
        return this.cameraController.enter(options);
    }

    /** 点击按钮展开列表：摄像机向 Screen 推进 */
    focusScreen(options) {
        return this.cameraController.focusScreen(options);
    }

    /** 点击返回主页面：摄像机从 Screen 平滑退回正常机位 */
    returnToScene(options) {
        return this.cameraController.returnToScene(options);
    }

    /** 动态调整入场、推进与退回的速度/幅度参数 */
    setSceneTransition({
        enterSpeed,
        enterAmplitude,
        focusSpeed,
        focusAmplitude,
        returnSpeed,
    } = {}) {
        if (enterSpeed !== undefined)
            this.cameraController.enterSpeed = enterSpeed;
        if (enterAmplitude !== undefined)
            this.cameraController.enterAmplitude = enterAmplitude;
        if (focusSpeed !== undefined)
            this.cameraController.focusSpeed = focusSpeed;
        if (focusAmplitude !== undefined)
            this.cameraController.focusAmplitude = focusAmplitude;
        if (returnSpeed !== undefined)
            this.cameraController.returnSpeed = returnSpeed;
    }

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

        this.timer.update();
        const delta = this.timer.getDelta();
        this.cameraController.update(delta);
        this.world.update?.(delta);
        this.composer.render();
    }

    dispose() {
        this.isDisposed = true;
        window.cancelAnimationFrame(this.rafId);
        this.timer?.dispose();
        this.resizeObserver?.disconnect();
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
