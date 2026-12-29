import * as THREE from "three";
import type { HairLightingState } from "../lighting";
import type { HairAppearanceOptions, HairAssetHandle, HairCalibration, MultiViewHairSpec } from "./types";

interface UvSpan {
  uCenter: number;
  uHalf: number;
}

interface TopUvSpan extends UvSpan {
  vCenter: number;
  vHalf: number;
}

interface MultiViewMetadata {
  id: string;
  hairMedianRgb?: [number, number, number];
  views: {
    front: string;
    left: string;
    back: string;
    right: string;
    top: string;
  };
  uvBounds: {
    sideVCenter: number;
    sideVHalf: number;
    front: UvSpan;
    back: UvSpan;
    left: UvSpan;
    right: UvSpan;
    top: TopUvSpan;
  };
  shellFit: {
    rx: number;
    ry: number;
    rz: number;
    centerY: number;
    centerZ: number;
  };
}

// 7 lapis shell (base padat + 6 lapis mahkota & belakang kepala) untuk volume halus yang realistis.
const VOLUME_SHELL_COUNT = 6;

const SHELL_VERTEX_SHADER = /* glsl */ `
  uniform float uShellLevel;

  varying vec3 vBasePos;
  varying vec3 vLocalNormal;
  varying float vCrownWeight;

  void main() {
    vBasePos = position;
    vLocalNormal = normalize(normal);
    // Beri volume merata di mahkota atas dan belakang atas kepala; sisi fade tetap rapat ke kulit.
    float topZone = smoothstep(0.08, 0.56, position.y);
    float backCrown = smoothstep(0.15, -0.75, position.z) * smoothstep(-0.22, 0.25, position.y);
    float crownW = clamp(topZone * 0.92 + backCrown * 0.48, 0.0, 1.0);
    vCrownWeight = crownW;

    vec3 extruded = position;
    float lift = uShellLevel * crownW;
    extruded.x *= 1.0 + lift * 0.042;
    extruded.y += lift * 0.072;
    extruded.z += lift * (0.025 + smoothstep(-0.2, -0.9, position.z) * -0.055);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(extruded, 1.0);
  }
`;

const SHELL_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uFront;
  uniform sampler2D uLeft;
  uniform sampler2D uBack;
  uniform sampler2D uRight;
  uniform sampler2D uTop;

  uniform float uSideVCenter;
  uniform float uSideVHalf;
  uniform vec2 uFrontU;
  uniform vec2 uBackU;
  uniform vec2 uLeftU;
  uniform vec2 uRightU;
  uniform vec2 uTopU;
  uniform vec2 uTopV;

  uniform float uOpacity;
  uniform float uShellLevel;
  uniform float uBlendPower;

  uniform float uTexMedianLum;
  uniform float uLightExposure;
  uniform vec3 uLightTint;
  uniform float uLightDirX;
  uniform vec3 uTargetHairColor;
  uniform float uColorMatchStrength;
  uniform float uBrightness;

  varying vec3 vBasePos;
  varying vec3 vLocalNormal;
  varying float vCrownWeight;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  vec4 sampleClamped(sampler2D tex, vec2 uv) {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      return vec4(0.0);
    }
    return texture2D(tex, uv);
  }

  void main() {
    vec3 p = vBasePos;
    vec3 n = normalize(vLocalNormal);

    float sideV = uSideVCenter + p.y * uSideVHalf;
    vec2 uvFront = vec2(uFrontU.x + p.x * uFrontU.y, sideV);
    vec2 uvBack = vec2(uBackU.x - p.x * uBackU.y, sideV);
    vec2 uvLeft = vec2(uLeftU.x - p.z * uLeftU.y, sideV);
    vec2 uvRight = vec2(uRightU.x + p.z * uRightU.y, sideV);
    vec2 uvTop = vec2(uTopU.x + p.x * uTopU.y, uTopV.x - p.z * uTopV.y);

    float wFront = pow(max(n.z, 0.0), uBlendPower);
    float wBack = pow(max(-n.z, 0.0), uBlendPower);
    float wLeft = pow(max(n.x, 0.0), uBlendPower);
    float wRight = pow(max(-n.x, 0.0), uBlendPower);
    float wTop = pow(max(n.y, 0.0), uBlendPower * 0.9);

    vec4 cFront = sampleClamped(uFront, uvFront);
    vec4 cBack = sampleClamped(uBack, uvBack);
    vec4 cLeft = sampleClamped(uLeft, uvLeft);
    vec4 cRight = sampleClamped(uRight, uvRight);
    vec4 cTop = sampleClamped(uTop, uvTop);

    float wSum = wFront + wBack + wLeft + wRight + wTop;
    if (wSum < 1e-4) discard;

    vec3 rgbSum =
      cFront.rgb * cFront.a * wFront +
      cBack.rgb * cBack.a * wBack +
      cLeft.rgb * cLeft.a * wLeft +
      cRight.rgb * cRight.a * wRight +
      cTop.rgb * cTop.a * wTop;

    float aWeighted =
      cFront.a * wFront +
      cBack.a * wBack +
      cLeft.a * wLeft +
      cRight.a * wRight +
      cTop.a * wTop;

    float baseAlpha = aWeighted / wSum;
    if (baseAlpha < 0.03) discard;

    vec3 rgb = rgbSum / max(aWeighted, 1e-4);
    float texLum = max(dot(rgb, vec3(0.2126, 0.7152, 0.0722)), 0.001);

    // Tekstur shell halus searah tumbuhnya French Crop (tidak runcing seperti duri).
    float shellMask = 1.0;
    if (uShellLevel > 0.01) {
      if (vCrownWeight < 0.12) discard;
      vec2 clumpCoord = vec2(p.x * 16.5, p.z * 7.2 - uShellLevel * 0.75);
      float clump = valueNoise(clumpCoord) * 0.62 + valueNoise(clumpCoord * 2.1 + 3.7) * 0.38;
      float detailBoost = clamp(texLum / max(uTexMedianLum, 0.05), 0.8, 1.3);
      float lockHeight = clump * detailBoost;
      float threshold = uShellLevel * 0.78;
      shellMask = smoothstep(threshold - 0.18, threshold + 0.18, lockHeight) * smoothstep(0.12, 0.42, vCrownWeight);
      if (shellMask < 0.06) discard;
    }

    float alpha = baseAlpha * shellMask * uOpacity;
    if (alpha < 0.03) discard;

    float ao = uShellLevel <= 0.01 ? 0.76 : mix(0.72, 1.15, uShellLevel);

    float detailRatio = clamp(texLum / max(uTexMedianLum, 0.05), 0.38, 2.15);
    vec3 roomLit = rgb * uLightTint * uLightExposure;
    vec3 hairMatched = uTargetHairColor * mix(detailRatio, pow(detailRatio, 0.85), 0.45);

    float dirShade = 1.0 + uLightDirX * clamp(n.x, -1.0, 1.0) * 0.24;
    float topShade = mix(0.84, 1.1, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
    rgb = mix(roomLit, hairMatched, uColorMatchStrength) * ao * dirShade * topShade * uBrightness;

    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), alpha);
  }
`;

// Bayangan kontak lembut di dahi tepat di bawah poni agar rambut tampak menempel ke kulit.
const SHADOW_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHADOW_FRAGMENT_SHADER = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float vFade = smoothstep(0.0, 0.45, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
    float hFade = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
    float alpha = vFade * hFade * 0.26 * uOpacity;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(0.04, 0.04, 0.06, alpha);
  }
`;

// Bentuk dasar batok French Crop agar atas rata-miring rapi dan belakang membungkus penuh ke tengkuk.
function sculptFrenchCropBase(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute("position");
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    if (y > 0.22) {
      const t = (y - 0.22) / 0.78;
      x *= 1 + 0.12 * t * (1 - t * 0.42);
      const frontSlope = Math.max(-0.25, z) * 0.09 * t;
      y = y * (1 - 0.09 * t * t) + frontSlope + 0.02 * t;
    }

    // Perpanjang sedikit lekukan belakang kepala agar penuh saat user menoleh ke samping.
    if (z < -0.15) {
      const bz = (-z - 0.15) / 0.85;
      z -= bz * 0.09 * Math.max(0, 1 - Math.abs(y) * 0.7);
    }

    // Ratakan sedikit sisi dahi depan supaya poni tidak maju seperti topi.
    if (z > 0.5 && y > -0.15 && y < 0.65) {
      z = 0.5 + (z - 0.5) * 0.82;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
}

function createCrownShellGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.58);
  sculptFrenchCropBase(geo);
  return geo;
}

function createForeheadShadowGeometry(): THREE.BufferGeometry {
  // Pita melengkung rapat di permukaan dahi tepat di bawah batas poni tanpa melayang di profil samping.
  const geo = new THREE.CylinderGeometry(0.84, 0.85, 0.16, 28, 1, true, -Math.PI * 0.26, Math.PI * 0.52);
  geo.translate(0, 0.26, -0.02);
  return geo;
}

function loadTexture(loader: THREE.TextureLoader, url: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        resolve(tex);
      },
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(`Gagal memuat tekstur ${url}`)),
    );
  });
}

export async function loadMultiViewHairAsset(spec: MultiViewHairSpec): Promise<HairAssetHandle> {
  const metaRes = await fetch(spec.metaPath);
  if (!metaRes.ok) {
    throw new Error(`Gagal membaca metadata rambut (${metaRes.status}): ${spec.metaPath}`);
  }
  const meta = (await metaRes.json()) as MultiViewMetadata;
  const loader = new THREE.TextureLoader();

  const [tFront, tLeft, tBack, tRight, tTop] = await Promise.all([
    loadTexture(loader, `${spec.basePath}/${meta.views.front}`),
    loadTexture(loader, `${spec.basePath}/${meta.views.left}`),
    loadTexture(loader, `${spec.basePath}/${meta.views.back}`),
    loadTexture(loader, `${spec.basePath}/${meta.views.right}`),
    loadTexture(loader, `${spec.basePath}/${meta.views.top}`),
  ]);

  const medianRgb = meta.hairMedianRgb ?? [47, 43, 39];
  const texMedianLum =
    (0.2126 * medianRgb[0] + 0.7152 * medianRgb[1] + 0.0722 * medianRgb[2]) / 255;

  const textures = [tFront, tLeft, tBack, tRight, tTop];
  const shellMaterials: THREE.ShaderMaterial[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  const makeShellMaterial = (shellLevel: number) => {
    const mat = new THREE.ShaderMaterial({
      vertexShader: SHELL_VERTEX_SHADER,
      fragmentShader: SHELL_FRAGMENT_SHADER,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uFront: { value: tFront },
        uLeft: { value: tLeft },
        uBack: { value: tBack },
        uRight: { value: tRight },
        uTop: { value: tTop },
        uSideVCenter: { value: meta.uvBounds.sideVCenter },
        uSideVHalf: { value: meta.uvBounds.sideVHalf },
        uFrontU: { value: new THREE.Vector2(meta.uvBounds.front.uCenter, meta.uvBounds.front.uHalf) },
        uBackU: { value: new THREE.Vector2(meta.uvBounds.back.uCenter, meta.uvBounds.back.uHalf) },
        uLeftU: { value: new THREE.Vector2(meta.uvBounds.left.uCenter, meta.uvBounds.left.uHalf) },
        uRightU: { value: new THREE.Vector2(meta.uvBounds.right.uCenter, meta.uvBounds.right.uHalf) },
        uTopU: { value: new THREE.Vector2(meta.uvBounds.top.uCenter, meta.uvBounds.top.uHalf) },
        uTopV: { value: new THREE.Vector2(meta.uvBounds.top.vCenter, meta.uvBounds.top.vHalf) },
        uOpacity: { value: 1 },
        uShellLevel: { value: shellLevel },
        uBlendPower: { value: 3.4 },
        uTexMedianLum: { value: texMedianLum },
        uLightExposure: { value: 1 },
        uLightTint: { value: new THREE.Vector3(1, 1, 1) },
        uLightDirX: { value: 0 },
        uTargetHairColor: { value: new THREE.Vector3(medianRgb[0] / 255, medianRgb[1] / 255, medianRgb[2] / 255) },
        uColorMatchStrength: { value: 0.78 },
        uBrightness: { value: 1 },
      },
    });
    shellMaterials.push(mat);
    return mat;
  };

  const group = new THREE.Group();
  group.name = `hair-${spec.id}`;

  const shadowGeo = createForeheadShadowGeometry();
  geometries.push(shadowGeo);
  const shadowMat = new THREE.ShaderMaterial({
    vertexShader: SHADOW_VERTEX_SHADER,
    fragmentShader: SHADOW_FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: { uOpacity: { value: 1 } },
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.renderOrder = 1.8;
  group.add(shadowMesh);

  const baseGeo = new THREE.SphereGeometry(1, 52, 38);
  sculptFrenchCropBase(baseGeo);
  geometries.push(baseGeo);
  const baseMesh = new THREE.Mesh(baseGeo, makeShellMaterial(0));
  baseMesh.renderOrder = 2;
  group.add(baseMesh);

  const crownGeo = createCrownShellGeometry();
  geometries.push(crownGeo);
  for (let i = 1; i <= VOLUME_SHELL_COUNT; i += 1) {
    const level = i / VOLUME_SHELL_COUNT;
    const shell = new THREE.Mesh(crownGeo, makeShellMaterial(level));
    shell.renderOrder = 2 + i * 0.1;
    group.add(shell);
  }

  const applyCalibration = (cal: HairCalibration) => {
    group.scale.set(
      meta.shellFit.rx * cal.scale * cal.widthScale,
      meta.shellFit.ry * cal.scale * cal.heightScale,
      meta.shellFit.rz * cal.scale * cal.depthScale,
    );
    group.position.set(0, meta.shellFit.centerY + cal.offsetY, meta.shellFit.centerZ + cal.offsetZ);
  };

  const setOpacity = (opacity: number) => {
    const clamped = Math.max(0, Math.min(1, opacity));
    for (const mat of shellMaterials) {
      mat.uniforms.uOpacity.value = clamped;
    }
    shadowMat.uniforms.uOpacity.value = clamped;
    group.visible = clamped > 0.01;
  };

  const setLighting = (lighting: HairLightingState, appearance: HairAppearanceOptions) => {
    for (const mat of shellMaterials) {
      mat.uniforms.uBrightness.value = appearance.brightness;
      if (appearance.autoLighting) {
        mat.uniforms.uLightExposure.value = lighting.exposure;
        mat.uniforms.uLightTint.value.set(lighting.tint[0], lighting.tint[1], lighting.tint[2]);
        mat.uniforms.uLightDirX.value = lighting.dirX;
        mat.uniforms.uTargetHairColor.value.set(
          lighting.targetHairRgb[0] / 255,
          lighting.targetHairRgb[1] / 255,
          lighting.targetHairRgb[2] / 255,
        );
        mat.uniforms.uColorMatchStrength.value = appearance.colorMatchStrength;
      } else {
        mat.uniforms.uLightExposure.value = 1;
        mat.uniforms.uLightTint.value.set(1, 1, 1);
        mat.uniforms.uLightDirX.value = 0;
        mat.uniforms.uColorMatchStrength.value = 0;
      }
    }
  };

  const dispose = () => {
    for (const geo of geometries) geo.dispose();
    for (const mat of shellMaterials) mat.dispose();
    shadowMat.dispose();
    for (const tex of textures) tex.dispose();
  };

  return { id: spec.id, group, setOpacity, applyCalibration, setLighting, dispose };
}
