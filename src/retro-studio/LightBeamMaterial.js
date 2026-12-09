import * as THREE from "three";

export function createLightBeamMaterial({
    color = "#ffda75",
    opacity = 0.5,
    fadePower = 1.8,
    edgeBlur = 0.3,
    edgePower = 1.5,
    topBlur = 0.08,
    time = 0,
} = {}) {
    return new THREE.ShaderMaterial({
        uniforms: {
            uColor: { value: new THREE.Color(color) },
            uOpacity: { value: opacity },
            uFadePower: { value: fadePower },
            uEdgeBlur: { value: edgeBlur },
            uEdgePower: { value: edgePower },
            uTopBlur: { value: topBlur },
            uTime: { value: time },
        },
        vertexShader: /* glsl */ `
      varying vec2 vUv;

      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
        fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uFadePower;
      uniform float uEdgeBlur;
      uniform float uEdgePower;
      uniform float uTopBlur;
      uniform float uTime;

      varying vec2 vUv;

      void main() {
        // 逆时针旋转 90 度（如果旋转后发现亮暗首尾颠倒，改成顺时针：vec2(1.0 - vUv.y, vUv.x)）
        vec2 uv = vec2(1.0 - vUv.y, vUv.x);

        // 1. 底部垂直渐变：uv.y = 0.0 完全透明，1.0 最亮
        float verticalFade = pow(clamp(uv.y, 0.0, 1.0), uFadePower);

        // 2. 顶部边缘微柔化
        float topFade = uTopBlur > 0.0
            ? smoothstep(1.0, 1.0 - uTopBlur, uv.y)
            : 1.0;

        // 3. 左右边缘模糊
        float blurWidth = clamp(uEdgeBlur, 0.001, 0.5);
        float leftEdge = smoothstep(0.0, blurWidth, uv.x);
        float rightEdge = smoothstep(1.0, 1.0 - blurWidth, uv.x);
        float edgeBlur = pow(leftEdge * rightEdge, uEdgePower);

        // 4. 轻微的光束流动感
        float shimmer = 0.92 + 0.08 * sin(uv.x * 12.0 + uTime * 0.8);

        float alpha = verticalFade * topFade * edgeBlur * shimmer * uOpacity;
        vec3 finalColor = mix(uColor, vec3(1.0, 0.96, 0.85), verticalFade * edgeBlur * 0.35);

        gl_FragColor = vec4(finalColor, alpha);
        }
    `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
    });
}
