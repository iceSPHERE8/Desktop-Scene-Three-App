import * as THREE from 'three';

export class CameraParallax {
  constructor(
    camera,
    {
      rangeX = 0.35,    // 左右最大移动幅度
      rangeY = 0.2,     // 上下最大移动幅度
      damping = 3.5,    // 阻尼系数
      lookDistance = 5, // 沿相机正前方取观察点的距离（越大转动角度越小）
    } = {}
  ) {
    this.rangeX = rangeX;
    this.rangeY = rangeY;
    this.damping = damping;
    this.lookDistance = lookDistance;

    this.basePosition = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.targetPosition = new THREE.Vector3();
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.mouse = { x: 0, y: 0 };

    this.setCamera(camera);

    this.onPointerMove = (e) => {
      this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    };
    window.addEventListener('pointermove', this.onPointerMove);
  }

  // 接管 Blender 相机，自动保留其原本的机位和朝向
  setCamera(camera) {
    this.camera = camera;
    this.basePosition.copy(camera.position);

    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    this.target.copy(this.basePosition).addScaledVector(forward, this.lookDistance);

    const quat = new THREE.Quaternion();
    camera.getWorldQuaternion(quat);
    this.right.set(1, 0, 0).applyQuaternion(quat);
    this.up.set(0, 1, 0).applyQuaternion(quat);
  }

  update(delta) {
    this.targetPosition
      .copy(this.basePosition)
      .addScaledVector(this.right, this.mouse.x * this.rangeX)
      .addScaledVector(this.up, this.mouse.y * this.rangeY);

    const factor = 1 - Math.exp(-this.damping * delta);
    this.camera.position.lerp(this.targetPosition, factor);
    this.camera.lookAt(this.target);
  }

  dispose() {
    window.removeEventListener('pointermove', this.onPointerMove);
  }
}