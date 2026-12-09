export const ColorGradingShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSaturation: { value: 1.0 }, // 饱和度：1.0 为原图，>1.0 增强，0.0 为黑白
    uContrast: { value: 1.0 },   // 对比度：1.0 为原图，>1.0 增强
    uBrightness: { value: 0.0 }, // 亮度微调：0.0 为原图，正数变亮，负数变暗
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uBrightness;
    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 color = texel.rgb;

      // 1. 亮度微调
      color += uBrightness;

      // 2. 对比度（以中灰 0.5 为中心拉伸）
      color = (color - 0.5) * uContrast + 0.5;

      // 3. 饱和度（基于 Rec.709 亮度权重）
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(luma), color, uSaturation);

      gl_FragColor = vec4(clamp(color, 0.0, 1.0), texel.a);
    }
  `,
};