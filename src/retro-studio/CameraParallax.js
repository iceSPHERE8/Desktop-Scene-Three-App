import * as THREE from "three";

export class CameraParallax {
    constructor(
        camera,
        {
            rangeX = 0.1,
            rangeY = 0.1,
            damping = 3.0,
            lookDistance = 5,
            switchDamping = 5.0,
        } = {},
    ) {
        this.camera = camera;
        this.rangeX = rangeX;
        this.rangeY = rangeY;
        this.damping = damping;
        this.lookDistance = lookDistance;
        this.switchDamping = switchDamping;

        // 目标机位预设与外部微调偏移
        this.presetPosition = camera.position.clone();
        this.presetQuaternion = camera.quaternion.clone();
        this.cameraOffset = new THREE.Vector3();
        this.targetFov = camera.fov;

        // 当前平滑过渡中的基准机位
        this.basePosition = camera.position.clone();
        this.baseQuaternion = camera.quaternion.clone();
        this.currentFov = camera.fov;

        // 焦点目标（设置为 Screen 的原始世界中心，但不改变静止构图）
        this.lookTarget = new THREE.Vector3();
        this.hasLookTarget = false;

        // 视差相关向量
        this.target = new THREE.Vector3();
        this.right = new THREE.Vector3(1, 0, 0);
        this.up = new THREE.Vector3(0, 1, 0);
        this.currentParallax = new THREE.Vector3();
        this.mouse = { x: 0, y: 0 };

        // 复用临时对象，避免每帧产生 GC
        this._desiredBasePos = new THREE.Vector3();
        this._forward = new THREE.Vector3();
        this._desiredParallax = new THREE.Vector3();
        this._baseToTarget = new THREE.Vector3();
        this._camToTarget = new THREE.Vector3();
        this._deltaQuat = new THREE.Quaternion();

        this.onPointerMove = (e) => {
            this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
            this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
        };
        window.addEventListener("pointermove", this.onPointerMove);
    }

    /** 设置视差围绕的焦点（Screen 的世界坐标） */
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

    update(delta) {
        const dt = Math.min(delta, 0.1);
        const switchFactor = 1 - Math.exp(-this.switchDamping * dt);

        // 1. 平滑过渡基准位置、朝向与 FOV（完全保留原机位构图）
        this._desiredBasePos.copy(this.presetPosition).add(this.cameraOffset);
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

        // 2. 根据基准朝向计算视差平移的局部右轴和上轴
        this.right.set(1, 0, 0).applyQuaternion(this.baseQuaternion);
        this.up.set(0, 1, 0).applyQuaternion(this.baseQuaternion);

        // 3. 计算平滑鼠标视差并叠加到相机位置
        this._desiredParallax
            .set(0, 0, 0)
            .addScaledVector(this.right, this.mouse.x * this.rangeX)
            .addScaledVector(this.up, this.mouse.y * this.rangeY);

        const parallaxFactor = 1 - Math.exp(-this.damping * dt);
        this.currentParallax.lerp(this._desiredParallax, parallaxFactor);

        this.camera.position
            .copy(this.basePosition)
            .add(this.currentParallax);

        // 4. 计算最终朝向
        if (this.hasLookTarget) {
            // 只叠加因视差位移产生的相对偏转，保证静止构图不变、移动时聚焦在 Screen 上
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
            // 未找到 Screen 时的兜底逻辑
            this._forward.set(0, 0, -1).applyQuaternion(this.baseQuaternion);
            this.target
                .copy(this.basePosition)
                .addScaledVector(this._forward, this.lookDistance);
            this.camera.lookAt(this.target);
        }
    }

    dispose() {
        window.removeEventListener("pointermove", this.onPointerMove);
    }
}