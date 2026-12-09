import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { createLightBeamMaterial } from "./LightBeamMaterial.js";
import { createCRTScreenMaterial } from "./CrtScreenMaterial.js";

export class World {
    constructor(app) {
        this.app = app;
        this.scene = app.scene;
        this.basePath = app.config.assetBasePath.replace(/\/$/, "");
        this.textureExt = app.config.textureExt || "webp";

        this.mixer = null;
        this.textureLoader = new THREE.TextureLoader();
        this.textureLoader.setCrossOrigin("anonymous"); // 支持外部 CDN / OSS 封面图链接

        this.lightBeamMaterial = null;
        this.screenMaterial = null;
        this.originalCameraPos = null;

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
                        this.screenMaterial = createCRTScreenMaterial({
                            scanlineIntensity: 0.25,
                            chromaticAberration: 0.0025,
                        });
                        child.material = this.screenMaterial;

                        // 若模型加载完成前外部已传入封面，立即加载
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

                if (gltf.cameras && gltf.cameras.length > 0) {
                    this.setupBlenderCamera(gltf.cameras[0]);
                }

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

        // 模型尚未加载完成时，缓存最新的封面地址
        if (!this.screenMaterial) {
            this.pendingScreenImage = imageUrl;
            return;
        }

        const requestId = ++this.screenRequestId;

        this.textureLoader.load(
            imageUrl,
            (newTexture) => {
                // 组件已销毁或用户已快速切换到更新的图片时，直接丢弃过期请求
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

                // 首次加载封面：直接替换默认暗屏占位，不触发换台干扰动画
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

    setupBlenderCamera(glbCamera) {
        glbCamera.updateMatrixWorld(true);
        this.scene.attach(glbCamera);

        this.originalCameraPos = glbCamera.position.clone();

        if (glbCamera.isPerspectiveCamera) {
            glbCamera.aspect = this.app.sizes.width / this.app.sizes.height;
            glbCamera.near = 0.1;
            glbCamera.far = 200;
            glbCamera.updateProjectionMatrix();
        }

        this.app.camera = glbCamera;

        if (this.app.renderPass) {
            this.app.renderPass.camera = glbCamera;
        }

        const { x, y, z } = this.app.config.cameraOffset;
        this.applyCameraOffset(x, y, z);
    }

    applyCameraOffset(x = 0, y = 0, z = 0) {
        if (!this.originalCameraPos || !this.app.camera) return;

        this.app.camera.position.set(
            this.originalCameraPos.x + x,
            this.originalCameraPos.y + y,
            this.originalCameraPos.z + z,
        );

        if (this.app.cameraController) {
            this.app.cameraController.setCamera(this.app.camera);
        }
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