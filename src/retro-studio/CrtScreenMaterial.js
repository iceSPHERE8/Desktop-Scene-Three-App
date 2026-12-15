import * as THREE from "three";

export function createCRTScreenMaterial({
    texture = null,
    scanlineCount = 260.0,
    scanlineIntensity = 0.38,
    chromaticAberration = 0.002,
    vignette = 0.42,
    brightness = 1.22,
    flicker = 0.035,
    curvature = 0.0,          // 显像管球面曲率（若 Blender 屏幕网格本身已有弧度，可设为 0）
    phosphorCount = 300.0,    // RGB 荧光栅格密度
    phosphorIntensity = 0.22, // RGB 荧光栅格强度
    noiseIntensity = 0.065,   // 常驻模拟底噪强度
    rollBarIntensity = 0.35,  // 刷新率滚动光带强度
    glitchIntensity = 1.0,    // 常驻微弱行同步抖动强度（0 为关闭）
} = {}) {
    // 外部封面尚未加载完成时的 1x1 暗屏占位纹理
    const initialTexture =
        texture ||
        (() => {
            const dataTex = new THREE.DataTexture(
                new Uint8Array([8, 10, 14, 255]),
                1,
                1,
            );
            dataTex.needsUpdate = true;
            return dataTex;
        })();

    return new THREE.ShaderMaterial({
        uniforms: {
            uTexture: { value: initialTexture },
            uTime: { value: 0 },
            uTransition: { value: 0 },
            uScanlineCount: { value: scanlineCount },
            uScanlineIntensity: { value: scanlineIntensity },
            uChromaticAberration: { value: chromaticAberration },
            uVignette: { value: vignette },
            uBrightness: { value: brightness },
            uFlicker: { value: flicker },
            uCurvature: { value: curvature },
            uPhosphorCount: { value: phosphorCount },
            uPhosphorIntensity: { value: phosphorIntensity },
            uNoiseIntensity: { value: noiseIntensity },
            uRollBarIntensity: { value: rollBarIntensity },
            uGlitchIntensity: { value: glitchIntensity },
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: /* glsl */ `
            uniform sampler2D uTexture;
            uniform float uTime;
            uniform float uTransition;
            uniform float uScanlineCount;
            uniform float uScanlineIntensity;
            uniform float uChromaticAberration;
            uniform float uVignette;
            uniform float uBrightness;
            uniform float uFlicker;
            uniform float uCurvature;
            uniform float uPhosphorCount;
            uniform float uPhosphorIntensity;
            uniform float uNoiseIntensity;
            uniform float uRollBarIntensity;
            uniform float uGlitchIntensity;

            varying vec2 vUv;

            const float PI2 = 6.2831853;

            float rand(vec2 co) {
                return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
            }

            // 显像管玻璃桶形畸变
            vec2 curveUV(vec2 uv, float amount) {
                if (amount <= 0.0001) return uv;
                vec2 c = uv * 2.0 - 1.0;
                float r2 = dot(c, c);
                c *= 1.0 + amount * r2;
                return c * 0.5 + 0.5;
            }

            void main() {
                // 1. 屏幕球面曲率变形与边缘裁切遮罩
                vec2 uv = curveUV(vUv, uCurvature);
                float borderMask =
                    smoothstep(0.0, 0.012, uv.x) * smoothstep(1.0, 0.988, uv.x) *
                    smoothstep(0.0, 0.012, uv.y) * smoothstep(1.0, 0.988, uv.y);

                // 2. 常驻极微弱的行同步抖动（让静态画面也有模拟信号呼吸感）
                if (uGlitchIntensity > 0.001) {
                    float microLine = floor(uv.y * uScanlineCount * 0.5);
                    float microHit = step(0.985, rand(vec2(microLine, floor(uTime * 18.0))));
                    uv.x += (rand(vec2(microLine, uTime)) - 0.5) * 0.006 * microHit * uGlitchIntensity;
                }

                // 3. CRT 换台强干扰（外部调用 setScreenImage 触发）
                if (uTransition > 0.001) {
                    float slice = floor(uv.y * 35.0);
                    float tear = (rand(vec2(slice, floor(uTime * 40.0))) - 0.5) * 0.18 * uTransition;
                    uv.x = fract(uv.x + tear);
                    uv.y = fract(uv.y + (rand(vec2(uTime, 1.0)) - 0.5) * 0.04 * uTransition);
                }

                // 4. 边缘增强型 RGB 色散（越靠近屏幕四角色散越明显，换台时动态放大）
                float radialDist = length(uv - 0.5) * 1.414;
                float ca = uChromaticAberration * (0.55 + radialDist * 1.65)
                    + uTransition * 0.035;

                vec2 uvR = clamp(uv + vec2(ca, ca * 0.15), 0.0, 1.0);
                vec2 uvG = clamp(uv, 0.0, 1.0);
                vec2 uvB = clamp(uv - vec2(ca, ca * 0.15), 0.0, 1.0);

                vec3 color = vec3(
                    texture2D(uTexture, uvR).r,
                    texture2D(uTexture, uvG).g,
                    texture2D(uTexture, uvB).b
                );

                // 5. 换台雪花噪点 + 闪白
                if (uTransition > 0.001) {
                    float snow = rand(uv * 400.0 + fract(uTime * 60.0));
                    color = mix(color, vec3(snow), uTransition * 0.85);
                    color += vec3(0.25) * pow(uTransition, 3.0);
                }

                // 6. 横向扫描线（轻微锐化暗纹对比）
                float scanline = sin(uv.y * uScanlineCount * PI2 - uTime * 2.2) * 0.5 + 0.5;
                scanline = pow(scanline, 1.35);
                color *= 1.0 - uScanlineIntensity * (1.0 - scanline);

                // 7. 纵向 RGB 荧光条纹（能量归一化，避免过度压暗画面）
                if (uPhosphorIntensity > 0.001) {
                    float px = uv.x * uPhosphorCount * PI2;
                    vec3 phosphor = vec3(
                        0.5 + 0.5 * cos(px),
                        0.5 + 0.5 * cos(px - 2.0943951),
                        0.5 + 0.5 * cos(px - 4.1887902)
                    );
                    color *= mix(vec3(1.0), 0.55 + phosphor * 0.9, uPhosphorIntensity);
                }

                // 8. 缓慢滚动的刷新率光带（模拟相机拍摄 CRT 的 60Hz 滚动条）
                if (uRollBarIntensity > 0.001) {
                    float rollY = fract(uv.y + uTime * 0.18);
                    float rollBar = smoothstep(0.0, 0.14, rollY) * smoothstep(0.32, 0.14, rollY);
                    color += color * rollBar * uRollBarIntensity;
                }

                // 9. 常驻模拟底噪 + 显像管不规则微弱闪烁
                float grain = (rand(uv * 320.0 + fract(uTime * 47.0)) - 0.5) * uNoiseIntensity;
                color += grain;

                float flickerVal = 1.0 - uFlicker * (0.5 + 0.5 * sin(uTime * 37.0) * sin(uTime * 13.0));
                color *= flickerVal;

                // 10. 四周暗角 + 曲率外框黑边
                vec2 vigUV = clamp(uv, 0.0, 1.0) * (1.0 - clamp(uv, 0.0, 1.0).yx);
                float vig = pow(max(vigUV.x * vigUV.y * 15.0, 0.0), uVignette);
                color *= clamp(vig, 0.0, 1.0);

                color = max(color, 0.0) * uBrightness * borderMask;

                gl_FragColor = vec4(color, 1.0);
            }
        `,
    });
}