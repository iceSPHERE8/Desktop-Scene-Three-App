import * as THREE from "three";

export function createCRTScreenMaterial({
    texture = null,
    scanlineCount = 320.0,
    scanlineIntensity = 0.25,
    chromaticAberration = 0.003,
    vignette = 0.35,
    brightness = 1.15,
    flicker = 0.02,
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

            varying vec2 vUv;

            float rand(vec2 co) {
                return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
            }

            void main() {
                vec2 uv = vUv;

                // --- CRT 换台干扰 ---
                if (uTransition > 0.001) {
                    // 1. 横向扫描线撕裂错位
                    float slice = floor(uv.y * 35.0);
                    float tear = (rand(vec2(slice, floor(uTime * 40.0))) - 0.5) * 0.18 * uTransition;
                    uv.x = fract(uv.x + tear);

                    // 2. 轻微的垂直信号抖动
                    uv.y = fract(uv.y + (rand(vec2(uTime, 1.0)) - 0.5) * 0.04 * uTransition);
                }

                // RGB 色散（切换时动态放大色散偏移）
                float ca = uChromaticAberration + uTransition * 0.035;
                float r = texture2D(uTexture, uv + vec2(ca, 0.0)).r;
                float g = texture2D(uTexture, uv).g;
                float b = texture2D(uTexture, uv - vec2(ca, 0.0)).b;
                vec3 color = vec3(r, g, b);

                // 切换峰值混入雪花噪点 + 瞬间闪白
                if (uTransition > 0.001) {
                    float snow = rand(uv * 400.0 + fract(uTime * 60.0));
                    color = mix(color, vec3(snow), uTransition * 0.85);
                    color += vec3(0.25) * pow(uTransition, 3.0);
                }

                // 横向扫描线
                float scanline = sin(uv.y * uScanlineCount * 3.14159 * 2.0 - uTime * 2.0) * 0.5 + 0.5;
                color *= 1.0 - uScanlineIntensity * (1.0 - scanline);

                // 显像管微弱闪烁
                float flickerVal = 1.0 - uFlicker * (0.5 + 0.5 * sin(uTime * 35.0));
                color *= flickerVal;

                // 四周暗角
                vec2 vigUV = uv * (1.0 - uv.yx);
                float vig = pow(vigUV.x * vigUV.y * 15.0, uVignette);
                color *= clamp(vig, 0.0, 1.0);

                color *= uBrightness;

                gl_FragColor = vec4(color, 1.0);
            }
        `,
    });
}