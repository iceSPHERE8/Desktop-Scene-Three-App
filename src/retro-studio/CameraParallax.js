import * as THREE from "three";

const MAX_DOLLY_RATIO = 0.92; // 推进上限，防止穿模进入 Screen 内部

export class CameraParallax {
    constructor(
        camera,
        {
            rangeX = 0.1,
            rangeY = 0.1,
            damping = 3.0,
            lookDistance = 5,
            switchDamping = 5.0,
            enterSpeed = 1.2, // 初始入场推进速度（1.0 约耗时 1 秒，越大越快）
            enterAmplitude = 0.25, // 初始入场推进幅度（相对相机到 Screen 距离的比例）
            focusSpeed = 1.6, // 点击打开列表：向 Screen 推进的速度
            focusAmplitude = 0.55, // 点击打开列表：向 Screen 推进的幅度（0 ~ 0.92）
            returnSpeed = 1.4, // 点击回到主页面：从 Screen 退回正常机位的速度
        } = {},
    ) {
        this.camera = camera;
        this.rangeX = rangeX;
        this.rangeY = rangeY;
        this.damping = damping;
        this.lookDistance = lookDistance;
        this.switchDamping = switchDamping;

        this.enterSpeed = enterSpeed;
        this.enterAmplitude = enterAmplitude;
        this.focusSpeed = focusSpeed;
        this.focusAmplitude = focusAmplitude;
        this.returnSpeed = returnSpeed;

        // 目标机位预设与外部微调偏移
        this.presetPosition = camera.position.clone();
        this.presetQuaternion = camera.quaternion.clone();
        this.cameraOffset = new THREE.Vector3();
        this.targetFov = camera.fov;

        // 当前平滑过渡中的基准机位
        this.basePosition = camera.position.clone();
        this.baseQuaternion = camera.quaternion.clone();
        this.currentFov = camera.fov;

        // 焦点目标（Screen 的原始世界中心）
        this.lookTarget = new THREE.Vector3();
        this.hasLookTarget = false;

        // 视差相关向量
        this.target = new THREE.Vector3();
        this.right = new THREE.Vector3(1, 0, 0);
        this.up = new THREE.Vector3(0, 1, 0);
        this.currentParallax = new THREE.Vector3();
        this.mouse = { x: 0, y: 0 };

        // 推进与聚焦状态机
        this.dolly = {
            active: false,
            mode: "idle", // 'idle' | 'enter' | 'focus' | 'return'
            progress: 1,
            speed: enterSpeed,
            fromRatio: 0,
            toRatio: 0,
            currentRatio: 0,
            fromParallaxWeight: 1,
            toParallaxWeight: 1,
            parallaxWeight: 1,
            resolve: null,
            promise: null,
        };

        // 复用临时对象，避免每帧产生 GC
        this._desiredBasePos = new THREE.Vector3();
        this._forward = new THREE.Vector3();
        this._desiredParallax = new THREE.Vector3();
        this._dollyVector = new THREE.Vector3();
        this._baseToTarget = new THREE.Vector3();
        this._camToTarget = new THREE.Vector3();
        this._deltaQuat = new THREE.Quaternion();

        this.onPointerMove = (e) => {
            this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
            this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
        };
        window.addEventListener("pointermove", this.onPointerMove);
    }

    /** 设置视差与推进的目标点（Screen 的世界坐标） */
    setLookTarget(target) {
        if (!target) {
            this.hasLookTarget = false;
            return;
        }
        this.lookTarget.copy(target);
        this.hasLookTarget = true;
    }

    /** 切换摄像机预设（immediate = true 时立即落位，false 时平滑过渡） */
    setPreset(preset, immediate = false) {
        if (!preset) return;

        this.presetPosition.copy(preset.position);
        this.presetQuaternion.copy(preset.quaternion);
        this.targetFov = preset.fov;

        if (immediate) {
            this.basePosition
                .copy(this.presetPosition)
                .add(this.cameraOffset);
            this.baseQuaternion.copy(this.presetQuaternion);
            this.currentFov = this.targetFov;

            this.camera.position.copy(this.basePosition);
            this.camera.quaternion.copy(this.baseQuaternion);
            this.camera.fov = this.currentFov;
            this.camera.near = preset.near;
            this.camera.far = preset.far;
            this.camera.updateProjectionMatrix();
        }
    }

    /** 设置相对机位预设的微调偏移 */
    setCameraOffset(x = 0, y = 0, z = 0, immediate = false) {
        this.cameraOffset.set(x, y, z);
        if (immediate) {
            this.basePosition
                .copy(this.presetPosition)
                .add(this.cameraOffset);
        }
    }

    /**
     * 1. 页面初次加载的入场推进：从基准位后方（-amplitude）推入至正常机位（0）
     */
    enter({ speed = this.enterSpeed, amplitude = this.enterAmplitude } = {}) {
        return this._startDolly({
            mode: "enter",
            speed,
            fromRatio: -amplitude,
            toRatio: 0,
            fromParallaxWeight: 0,
            toParallaxWeight: 1,
            snapStart: true,
        });
    }

    /**
     * 2. 打开列表浮层：从当前位置向 Screen 推进（+amplitude），并平滑冻结鼠标视差
     */
    focusScreen({
        speed = this.focusSpeed,
        amplitude = this.focusAmplitude,
    } = {}) {
        const clampedAmplitude = Math.min(amplitude, MAX_DOLLY_RATIO);
        return this._startDolly({
            mode: "focus",
            speed,
            fromRatio: this.dolly.currentRatio,
            toRatio: clampedAmplitude,
            fromParallaxWeight: this.dolly.parallaxWeight,
            toParallaxWeight: 0,
            snapStart: false,
        });
    }

    /**
     * 3. 关闭列表回到主页面：从当前推进位置平滑退回正常机位（0），并恢复鼠标视差
     */
    returnToScene({ speed = this.returnSpeed } = {}) {
        return this._startDolly({
            mode: "return",
            speed,
            fromRatio: this.dolly.currentRatio,
            toRatio: 0,
            fromParallaxWeight: this.dolly.parallaxWeight,
            toParallaxWeight: 1,
            snapStart: false,
        });
    }

    _startDolly({
        mode,
        speed,
        fromRatio,
        toRatio,
        fromParallaxWeight,
        toParallaxWeight,
        snapStart,
    }) {
        // 正在朝同一目标移动时，直接复用当前 Promise，防止连点卡顿
        if (
            !snapStart &&
            this.dolly.active &&
            this.dolly.mode === mode &&
            Math.abs(this.dolly.toRatio - toRatio) < 1e-4 &&
            this.dolly.promise
        ) {
            return this.dolly.promise;
        }

        // 已经在目标位置且静止时，直接完成
        if (
            !snapStart &&
            !this.dolly.active &&
            Math.abs(this.dolly.currentRatio - toRatio) < 1e-4
        ) {
            this.dolly.mode = mode;
            this.dolly.parallaxWeight = toParallaxWeight;
            return Promise.resolve();
        }

        // 若上一次反向动画尚未结束，先 resolve 旧 Promise 避免外部 await 挂起
        if (this.dolly.resolve) {
            const prevResolve = this.dolly.resolve;
            this.dolly.resolve = null;
            this.dolly.promise = null;
            prevResolve();
        }

        this.dolly.active = true;
        this.dolly.mode = mode;
        this.dolly.progress = 0;
        this.dolly.speed = Math.max(speed, 0.01);
        this.dolly.fromRatio = fromRatio;
        this.dolly.toRatio = toRatio;
        this.dolly.fromParallaxWeight = fromParallaxWeight;
        this.dolly.toParallaxWeight = toParallaxWeight;

        if (snapStart) {
            this.dolly.currentRatio = fromRatio;
            this.dolly.parallaxWeight = fromParallaxWeight;
            this.currentParallax.set(0, 0, 0);
        }

        this.dolly.promise = new Promise((resolve) => {
            this.dolly.resolve = resolve;
        });
        return this.dolly.promise;
    }

    update(delta) {
        const dt = Math.min(Math.max(delta, 0), 0.1);
        const switchFactor =
            dt > 0 ? 1 - Math.exp(-this.switchDamping * dt) : 0;

        // 1. 平滑过渡基准位置、朝向与 FOV（完全保留原机位构图）
        this._desiredBasePos.copy(this.presetPosition).add(this.cameraOffset);
        if (dt > 0) {
            this.basePosition.lerp(this._desiredBasePos, switchFactor);
            this.baseQuaternion.slerp(this.presetQuaternion, switchFactor);
            this.currentFov = THREE.MathUtils.lerp(
                this.currentFov,
                this.targetFov,
                switchFactor,
            );

            if (Math.abs(this.camera.fov - this.currentFov) > 0.001) {
                this.camera.fov = this.currentFov;
                this.camera.updateProjectionMatrix();
            }
        }

        // 2. 驱动推进/退回动画（easeOutCubic：点击即响应，落位丝滑减速）
        if (this.dolly.active && dt > 0) {
            this.dolly.progress = Math.min(
                this.dolly.progress + dt * this.dolly.speed,
                1,
            );

            const p = this.dolly.progress;
            const eased = 1 - Math.pow(1 - p, 3);

            this.dolly.currentRatio = THREE.MathUtils.lerp(
                this.dolly.fromRatio,
                this.dolly.toRatio,
                eased,
            );
            this.dolly.parallaxWeight = THREE.MathUtils.lerp(
                this.dolly.fromParallaxWeight,
                this.dolly.toParallaxWeight,
                eased,
            );

            if (this.dolly.progress >= 1) {
                this.dolly.active = false;
                this.dolly.currentRatio = this.dolly.toRatio;
                this.dolly.parallaxWeight = this.dolly.toParallaxWeight;
                const resolve = this.dolly.resolve;
                this.dolly.resolve = null;
                this.dolly.promise = null;
                resolve?.();
            }
        }

        // 3. 根据基准朝向计算视差平移的局部右轴和上轴
        this.right.set(1, 0, 0).applyQuaternion(this.baseQuaternion);
        this.up.set(0, 1, 0).applyQuaternion(this.baseQuaternion);

        // 4. 计算平滑鼠标视差（聚焦浮层时权重降至 0，退回主页面时平滑恢复）
        this._desiredParallax
            .set(0, 0, 0)
            .addScaledVector(
                this.right,
                this.mouse.x * this.rangeX * this.dolly.parallaxWeight,
            )
            .addScaledVector(
                this.up,
                this.mouse.y * this.rangeY * this.dolly.parallaxWeight,
            );

        if (dt > 0) {
            const parallaxFactor = 1 - Math.exp(-this.damping * dt);
            this.currentParallax.lerp(this._desiredParallax, parallaxFactor);
        }

        // 5. 叠加沿「基准机位 -> Screen」方向的推进位移
        const safeRatio = Math.min(this.dolly.currentRatio, MAX_DOLLY_RATIO);
        if (this.hasLookTarget) {
            this._dollyVector.subVectors(this.lookTarget, this.basePosition);
        } else {
            this._forward.set(0, 0, -1).applyQuaternion(this.baseQuaternion);
            this._dollyVector
                .copy(this._forward)
                .multiplyScalar(this.lookDistance);
        }

        this.camera.position
            .copy(this.basePosition)
            .addScaledVector(this._dollyVector, safeRatio)
            .add(this.currentParallax);

        // 6. 计算最终朝向（增量四元数保持原构图，移动时聚焦 Screen）
        if (this.hasLookTarget) {
            this._baseToTarget.subVectors(this.lookTarget, this.basePosition);
            this._camToTarget.subVectors(this.lookTarget, this.camera.position);

            if (
                this._baseToTarget.lengthSq() > 1e-6 &&
                this._camToTarget.lengthSq() > 1e-6
            ) {
                this._baseToTarget.normalize();
                this._camToTarget.normalize();
                this._deltaQuat.setFromUnitVectors(
                    this._baseToTarget,
                    this._camToTarget,
                );
                this.camera.quaternion
                    .copy(this._deltaQuat)
                    .multiply(this.baseQuaternion);
            } else {
                this.camera.quaternion.copy(this.baseQuaternion);
            }
        } else {
            this.target
                .copy(this.basePosition)
                .addScaledVector(this._forward, this.lookDistance);
            this.camera.lookAt(this.target);
        }
    }

    dispose() {
        window.removeEventListener("pointermove", this.onPointerMove);
        if (this.dolly.resolve) {
            const resolve = this.dolly.resolve;
            this.dolly.resolve = null;
            this.dolly.promise = null;
            resolve();
        }
    }
}