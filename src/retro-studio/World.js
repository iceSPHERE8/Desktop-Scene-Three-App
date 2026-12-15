import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { createLightBeamMaterial } from "./LightBeamMaterial.js";
import { createCRTScreenMaterial } from "./CrtScreenMaterial.js";

const LANDSCAPE_CAMERA_NAME = "01_Main_reference_composition_1920_1080";
const PORTRAIT_CAMERA_NAME = "02_Main_reference_composition_1080_1920";

export class World {
    constructor(app) {
        this.app = app;
        this.scene = app.scene;
        this.basePath = app.config.assetBasePath.replace(/\/$/, "");
        this.textureExt = app.config.textureExt || "webp";

        this.mixer = null;
        this.textureLoader = new THREE.TextureLoader();
        this.textureLoader.setCrossOrigin("anonymous");

        this.lightBeamMaterial = null;
        this.screenMaterial = null;
        this.screenMesh = null;

        this.cameraPresets = {
            landscape: null,
            portrait: null,
        };
        this.activeCameraMode = null;

        this.hasLoadedInitialScreen = false;
        this.pendingScreenImage = app.config.defaultScreenImage || null;
        this.screenRequestId = 0;

        this.screenTransition = {
            active: false,
            progress: 0,
            duration: 0.35,
            swapped: false,
            nextTexture: null,
        };

        this.dracoLoader = new DRACOLoader();
        const dracoPath =
            app.config.dracoDecoderPath || `${this.basePath}/draco/`;
        this.dracoLoader.setDecoderPath(dracoPath);
        this.dracoLoader.preload();

        this.loadStudioModel();
    }

    loadStudioModel() {
        const loader = new GLTFLoader();
        loader.setDRACOLoader(this.dracoLoader);

        const modelPath = `${this.basePath}/models/Fresh_Retro_Studio.glb`;

        loader.load(
            modelPath,
            (gltf) => {
                if (this.app.isDisposed) return;

                const model = gltf.scene;

                model.traverse((child) => {
                    // 1. 体积光束 Shader
                    if (
                        child.name === "light_01" ||
                        child.name === "light_02"
                    ) {
                        if (!this.lightBeamMaterial) {
                            this.lightBeamMaterial = createLightBeamMaterial({
                                color: "#00b7ff",
                                opacity: 0.25,
                                fadePower: 3.5,
                                edgeBlur: 0.35,
                                edgePower: 2.0,
                                topBlur: 0.75,
                            });
                        }
                        if (child.isMesh) {
                            child.material = this.lightBeamMaterial;
                        } else {
                            child.traverse((sub) => {
                                if (sub.isMesh)
                                    sub.material = this.lightBeamMaterial;
                            });
                        }
                        return;
                    }

                    // 2. CRT 屏幕材质
                    if (child.name === "Screen" && child.isMesh) {
                        this.screenMesh = child;
                        this.screenMaterial = createCRTScreenMaterial({
                            scanlineIntensity: 0.25,
                            chromaticAberration: 0.0025,
                        });
                        child.material = this.screenMaterial;

                        if (this.pendingScreenImage) {
                            const url = this.pendingScreenImage;
                            this.pendingScreenImage = null;
                            this.setScreenImage(url);
                        }
                        return;
                    }

                    // 3. 其余网格自动匹配同名烘焙贴图
                    if (child.isMesh) {
                        this.applyBakedTexture(child);
                    }
                });

                this.scene.add(model);
                model.updateMatrixWorld(true);

                // 读取 Screen 原始世界中心作为焦点，再落位相机
                this.setupScreenLookTarget();
                this.setupBlenderCameras(gltf);

                if (gltf.animations && gltf.animations.length > 0) {
                    this.mixer = new THREE.AnimationMixer(model);
                    gltf.animations.forEach((clip) => {
                        this.mixer.clipAction(clip).play();
                    });
                }

                this.dracoLoader.dispose();
                this.dracoLoader = null;
            },
            undefined,
            (error) => {
                console.error("Draco GLB 模型加载失败:", modelPath, error);
            },
        );
    }

    setupScreenLookTarget() {
        if (!this.screenMesh) {
            console.warn(
                '未找到名为 "Screen" 的网格，视差焦点与推进方向将回退为相机前方',
            );
            return;
        }

        const box = new THREE.Box3().setFromObject(this.screenMesh);
        const center = new THREE.Vector3();
        box.getCenter(center);

        this.app.cameraController.setLookTarget(center);
    }

    setupBlenderCameras(gltf) {
        console.log(
            "[RetroStudio] GLB 内检测到的相机:",
            (gltf.cameras || []).map((c) => ({
                name: c.name,
                parentName: c.parent?.name,
                fov: c.isPerspectiveCamera ? Number(c.fov.toFixed(2)) : null,
            })),
        );

        const landscape = this.extractCameraPreset(gltf, LANDSCAPE_CAMERA_NAME);
        const portrait = this.extractCameraPreset(gltf, PORTRAIT_CAMERA_NAME);
        const fallback = gltf.cameras?.[0]
            ? this.buildPresetFromCamera(gltf.cameras[0])
            : null;

        if (!landscape) {
            console.warn(
                `未找到横屏相机 "${LANDSCAPE_CAMERA_NAME}"，已回退默认相机`,
            );
        }
        if (!portrait) {
            console.warn(
                `未找到竖屏相机 "${PORTRAIT_CAMERA_NAME}"，已回退默认相机`,
            );
        }

        this.cameraPresets.landscape = landscape || portrait || fallback;
        this.cameraPresets.portrait = portrait || landscape || fallback;

        if (!this.cameraPresets.landscape) return;

        const { x, y, z } = this.app.config.cameraOffset;
        this.app.cameraController.setCameraOffset(x, y, z, true);

        this.updateCameraForViewport(
            this.app.sizes.width,
            this.app.sizes.height,
            true,
        );

        // 若开启自动入场推进，且外部尚未手动触发进/离场，则播放入场动画
        if (
            this.app.config.sceneTransition.autoEnter &&
            this.app.cameraController.dolly.mode === "idle"
        ) {
            this.app.cameraController.enter();
        }

        // 立刻同步首帧位置，避免出现 1 帧跳变
        this.app.cameraController.update(0);
    }

    extractCameraPreset(gltf, targetName) {
        const node = gltf.scene.getObjectByName(targetName);
        if (node) {
            const cam = node.isCamera
                ? node
                : node.children.find((child) => child.isCamera);
            if (cam) return this.buildPresetFromCamera(cam);
        }

        const matched = (gltf.cameras || []).find(
            (cam) =>
                cam.name === targetName ||
                cam.parent?.name === targetName ||
                cam.name.includes(targetName),
        );
        return matched ? this.buildPresetFromCamera(matched) : null;
    }

    buildPresetFromCamera(cam) {
        cam.updateMatrixWorld(true);
        const position = new THREE.Vector3();
        const quaternion = new THREE.Quaternion();
        cam.getWorldPosition(position);
        cam.getWorldQuaternion(quaternion);

        return {
            position,
            quaternion,
            fov: cam.isPerspectiveCamera ? cam.fov : 45,
            near: 0.1,
            far: 200,
        };
    }

    getResolvedCameraPreset(mode) {
        const base = this.cameraPresets[mode];
        if (!base) return null;

        const tuning = this.app.config.cameras?.[mode] || {};
        const offset = tuning.offset || { x: 0, y: 0, z: 0 };
        const rot = tuning.rotationOffset || { x: 0, y: 0, z: 0 };

        const position = base.position
            .clone()
            .add(new THREE.Vector3(offset.x || 0, offset.y || 0, offset.z || 0));

        const rotOffsetQuat = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(
                THREE.MathUtils.degToRad(rot.x || 0),
                THREE.MathUtils.degToRad(rot.y || 0),
                THREE.MathUtils.degToRad(rot.z || 0),
                "YXZ",
            ),
        );
        const quaternion = base.quaternion.clone().multiply(rotOffsetQuat);

        const baseFov =
            typeof tuning.fov === "number" ? tuning.fov : base.fov;
        const fov = THREE.MathUtils.clamp(
            baseFov + (tuning.fovOffset || 0),
            10,
            120,
        );

        return {
            position,
            quaternion,
            fov,
            near: base.near,
            far: base.far,
        };
    }

    refreshActiveCamera(immediate = false) {
        if (!this.activeCameraMode) return;
        const preset = this.getResolvedCameraPreset(this.activeCameraMode);
        if (preset) {
            this.app.cameraController.setPreset(preset, immediate);
        }
    }

    onResize(width, height) {
        this.updateCameraForViewport(width, height, false);
    }

    updateCameraForViewport(width, height, immediate = false) {
        if (!this.cameraPresets.landscape || height <= 0) return;

        const targetMode = width / height < 1 ? "portrait" : "landscape";
        if (!immediate && targetMode === this.activeCameraMode) return;

        this.activeCameraMode = targetMode;
        const resolvedPreset = this.getResolvedCameraPreset(targetMode);
        this.app.cameraController.setPreset(resolvedPreset, immediate);
    }

    applyCameraOffset(x = 0, y = 0, z = 0) {
        this.app.cameraController?.setCameraOffset(x, y, z, false);
    }

    applyBakedTexture(mesh) {
        const texturePath = `${this.basePath}/textures/${mesh.name}.${this.textureExt}`;
        const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
        mesh.material = material;

        this.textureLoader.load(
            texturePath,
            (texture) => {
                if (this.app.isDisposed) {
                    texture.dispose();
                    return;
                }
                texture.flipY = false;
                texture.colorSpace = THREE.SRGBColorSpace;
                material.map = texture;
                material.needsUpdate = true;
            },
            undefined,
            () => {
                console.warn(
                    `未找到匹配贴图: ${texturePath} (物体名: "${mesh.name}")`,
                );
            },
        );
    }

    setScreenImage(imageUrl) {
        if (!imageUrl) return;

        if (!this.screenMaterial) {
            this.pendingScreenImage = imageUrl;
            return;
        }

        const requestId = ++this.screenRequestId;

        this.textureLoader.load(
            imageUrl,
            (newTexture) => {
                if (
                    this.app.isDisposed ||
                    requestId !== this.screenRequestId
                ) {
                    newTexture.dispose();
                    return;
                }

                newTexture.flipY = false;
                newTexture.colorSpace = THREE.SRGBColorSpace;
                newTexture.minFilter = THREE.LinearFilter;
                newTexture.magFilter = THREE.LinearFilter;

                if (!this.hasLoadedInitialScreen) {
                    const oldTexture =
                        this.screenMaterial.uniforms.uTexture.value;
                    this.screenMaterial.uniforms.uTexture.value = newTexture;
                    if (oldTexture) oldTexture.dispose();
                    this.hasLoadedInitialScreen = true;
                    return;
                }

                if (this.screenTransition.nextTexture) {
                    this.screenTransition.nextTexture.dispose();
                }

                this.screenTransition.nextTexture = newTexture;
                this.screenTransition.active = true;
                this.screenTransition.progress = 0;
                this.screenTransition.swapped = false;
            },
            undefined,
            (err) => console.error("屏幕封面加载失败:", imageUrl, err),
        );
    }

    update(delta) {
        if (this.mixer) {
            this.mixer.update(delta);
        }

        if (this.lightBeamMaterial) {
            this.lightBeamMaterial.uniforms.uTime.value += delta;
        }

        if (this.screenMaterial) {
            this.screenMaterial.uniforms.uTime.value += delta;

            if (this.screenTransition.active) {
                this.screenTransition.progress +=
                    delta / this.screenTransition.duration;
                const p = Math.min(this.screenTransition.progress, 1.0);

                this.screenMaterial.uniforms.uTransition.value = Math.sin(
                    p * Math.PI,
                );

                if (p >= 0.5 && !this.screenTransition.swapped) {
                    const oldTexture =
                        this.screenMaterial.uniforms.uTexture.value;
                    this.screenMaterial.uniforms.uTexture.value =
                        this.screenTransition.nextTexture;
                    if (oldTexture) oldTexture.dispose();

                    this.screenTransition.nextTexture = null;
                    this.screenTransition.swapped = true;
                }

                if (p >= 1.0) {
                    this.screenTransition.active = false;
                    this.screenMaterial.uniforms.uTransition.value = 0;
                }
            }
        }
    }

    dispose() {
        if (this.dracoLoader) {
            this.dracoLoader.dispose();
            this.dracoLoader = null;
        }
        if (this.screenTransition.nextTexture) {
            this.screenTransition.nextTexture.dispose();
            this.screenTransition.nextTexture = null;
        }
    }
}