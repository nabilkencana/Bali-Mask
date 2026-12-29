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

// 8 lapis hair shell (base padat + 7 lapis tekstur berpuncak runcing) memberi volume 3D nyata.
const VOLUME_SHELL_COUNT = 7;

const SHELL_VERTEX_SHADER = /* glsl */ `
  uniform float uShellLevel;

  varying vec3 vBasePos;
  varying vec3 vLocalNormal;
  varying float vCrownWeight;

  void main() {
    vBasePos = position;
    vLocalNormal = normalize(normal);
    // Ekstrusi volume fokus di mahkota & poni maju; area fade samping tetap menempel rapat.
    float topZone = smoothstep(0.05, 0.55, position.y);
    float forwardZone = smoothstep(-0.35, 0.75, position.z) * smoothstep(-0.08, 0.42, position.y);
    float crownW = clamp(topZone * 0.92 + forwardZone * 0.35, 0.0, 1.0);
    vCrownWeight = crownW;

    vec3 extruded = position;
    float lift = uShellLevel * crownW;
    extruded.x *= 1.0 + lift * 0.065;
    extruded.y += lift * 0.14;
    extruded.z += lift * (0.045 + smoothstep(-0.1, 0.9, position.z) * 0.09);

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

    // Lapisan shell atas diukir menjadi gumpalan/helaian tajam searah tumbuhnya French Crop.
    float shellMask = 1.0;
    if (uShellLevel > 0.01) {
      if (vCrownWeight < 0.14) discard;
      // Tarik pola noise searah depan-ke-belakang (sumbu Z) agar terlihat seperti helaian maju.
      vec2 clumpCoord = vec2(p.x * 11.5, p.z * 4.8 - uShellLevel * 1.15);
      float clump = valueNoise(clumpCoord) * 0.65 + valueNoise(clumpCoord * 2.3 + 4.1) * 0.35;
      float detailBoost = clamp(texLum / max(uTexMedianLum, 0.05), 0.75, 1.35);
      float lockHeight = clump * detailBoost * 0.92;
      float threshold = uShellLevel * 0.88;
      shellMask = smoothstep(threshold - 0.12, threshold + 0.14, lockHeight) * smoothstep(0.14, 0.42, vCrownWeight);
      if (shellMask < 0.06) discard;
    }

    float alpha = baseAlpha * shellMask * uOpacity;
    if (alpha < 0.03) discard;

    // Ambient occlusion: akar (shell 0) lebih gelap agar celah antar jambul terlihat dalam & 3D.
    float ao = uShellLevel <= 0.01 ? 0.72 : mix(0.68, 1.18, uShellLevel);

    float detailRatio = clamp(texLum / max(uTexMedianLum, 0.05), 0.35, 2.25);
    vec3 roomLit = rgb * uLightTint * uLightExposure;
    vec3 hairMatched = uTargetHairColor * mix(detailRatio, pow(detailRatio, 0.85), 0.45);

    float dirShade = 1.0 + uLightDirX * clamp(n.x, -1.0, 1.0) * 0.25;
    float topShade = mix(0.84, 1.12, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
    rgb = mix(roomLit, hairMatched, uColorMatchStrength) * ao * dirShade * topShade * uBrightness;

    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), alpha);
  }
`;

// Kartu rambut 3D melengkung untuk membentuk siluet ujung poni & jambul atas yang tidak bulat.
const CARD_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vHeight;
  varying vec3 vNorm;

  void main() {
    vUv = uv;
    vHeight = uv.y;
    vNorm = normalize(normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CARD_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTopTex;
  uniform float uOpacity;
  uniform float uTexMedianLum;
  uniform float uLightExposure;
  uniform vec3 uLightTint;
  uniform float uLightDirX;
  uniform vec3 uTargetHairColor;
  uniform float uColorMatchStrength;
  uniform float uBrightness;
  uniform vec2 uUvOffset;

  varying vec2 vUv;
  varying float vHeight;
  varying vec3 vNorm;

  void main() {
    // Bentuk helaian meruncing dari pangkal lebar menuju ujung lancip alami.
    float widthAtT = mix(0.48, 0.08, pow(vHeight, 1.35));
    float edgeDist = abs(vUv.x - 0.5);
    float blade = 1.0 - smoothstep(widthAtT * 0.55, widthAtT, edgeDist);
    float tipFade = 1.0 - smoothstep(0.72, 1.0, vHeight);
    float rootFade = smoothstep(0.0, 0.14, vHeight);

    // Ambil tekstur serat asli dari top.png agar warna & alur helaian senada.
    vec2 sampleUv = clamp(vec2(0.32 + vUv.x * 0.36 + uUvOffset.x, 0.25 + vHeight * 0.5 + uUvOffset.y), 0.15, 0.85);
    vec4 tex = texture2D(uTopTex, sampleUv);
    float strandNoise = 0.72 + 0.28 * sin(vUv.x * 46.0 + uUvOffset.x * 18.0);

    float alpha = blade * tipFade * rootFade * tex.a * uOpacity * 0.92;
    if (alpha < 0.05) discard;

    float texLum = max(dot(tex.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.001);
    float detailRatio = clamp((texLum * strandNoise) / max(uTexMedianLum, 0.05), 0.4, 2.1);
    vec3 roomLit = tex.rgb * uLightTint * uLightExposure;
    vec3 hairMatched = uTargetHairColor * mix(detailRatio, pow(detailRatio, 0.82), 0.45);
    float ao = mix(0.65, 1.18, vHeight);
    float dirShade = 1.0 + uLightDirX * clamp(vNorm.x, -1.0, 1.0) * 0.22;

    vec3 rgb = mix(roomLit, hairMatched, uColorMatchStrength) * ao * dirShade * uBrightness;
    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), alpha);
  }
`;

// Ubah bola licin menjadi bentuk batok French Crop yang lebih kotak di sisi dan tinggi miring ke depan.
function sculptFrenchCropBase(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute("position");
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Sedikit ratakan puncak atas & pertegas sudut samping atas (siluet potongan barber pria).
    if (y > 0.25) {
      const t = (y - 0.25) / 0.75;
      const sideFullness = 1 + 0.14 * t * (1 - t * 0.45);
      x *= sideFullness;
      // Angkat bagian depan atas sedikit lebih tinggi dibanding belakang mahkota.
      const frontSlope = Math.max(-0.2, z) * 0.12 * t;
      y = y * (1 - 0.06 * t * t) + frontSlope + 0.04 * t;
    }

    // Sedikit ratakan lengkungan depan dahi agar poni jatuh tegas seperti potongan French Crop.
    if (z > 0.45 && y > -0.1 && y < 0.65) {
      z = 0.45 + (z - 0.45) * 0.88;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
}

function createCrownShellGeometry(): THREE.BufferGeometry {
  // Hanya bangun belahan atas (phi/theta terbatas) agar 7 lapis tambahan tetap ringan.
  const geo = new THREE.SphereGeometry(1, 34, 18, 0, Math.PI * 2, 0, Math.PI * 0.52);
  sculptFrenchCropBase(geo);
  return geo;
}

function createHairCardGeometry(): THREE.BufferGeometry {
  const segs = 4;
  const geo = new THREE.PlaneGeometry(0.24, 0.42, 1, segs);
  const pos = geo.getAttribute("position");
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const t = (y + 0.21) / 0.42;
    // Geser pivot ke pangkal akar dan lengkungkan helai ke depan/bawah.
    const archY = t * 0.36;
    const archZ = Math.sin(t * Math.PI * 0.7) * 0.11 + t * t * 0.08;
    pos.setXYZ(i, x, archY, archZ);
  }
  geo.computeVertexNormals();
  return geo;
}

function seededRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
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
  const cardMaterials: THREE.ShaderMaterial[] = [];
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

  // Base padat dengan bentuk French Crop kotak miring agar fade samping & garis leher utuh.
  const baseGeo = new THREE.SphereGeometry(1, 48, 36);
  sculptFrenchCropBase(baseGeo);
  geometries.push(baseGeo);
  const baseMesh = new THREE.Mesh(baseGeo, makeShellMaterial(0));
  baseMesh.renderOrder = 2;
  group.add(baseMesh);

  // 7 lapis shell atas membentuk jambul & kedalaman 3D di seluruh puncak kepala.
  const crownGeo = createCrownShellGeometry();
  geometries.push(crownGeo);
  for (let i = 1; i <= VOLUME_SHELL_COUNT; i += 1) {
    const level = i / VOLUME_SHELL_COUNT;
    const shell = new THREE.Mesh(crownGeo, makeShellMaterial(level));
    shell.renderOrder = 2 + i * 0.1;
    group.add(shell);
  }

  // 32 kartu rambut 3D melengkung di atas mahkota & barisan poni agar siluet pecah alami.
  const cardGeo = createHairCardGeometry();
  geometries.push(cardGeo);
  const cardCount = 32;
  for (let i = 0; i < cardCount; i += 1) {
    const r1 = seededRand(i * 3.1 + 1);
    const r2 = seededRand(i * 7.3 + 2);
    const r3 = seededRand(i * 11.7 + 3);
    const isFringe = i < 12;

    const mat = new THREE.ShaderMaterial({
      vertexShader: CARD_VERTEX_SHADER,
      fragmentShader: CARD_FRAGMENT_SHADER,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTopTex: { value: tTop },
        uOpacity: { value: 1 },
        uTexMedianLum: { value: texMedianLum },
        uLightExposure: { value: 1 },
        uLightTint: { value: new THREE.Vector3(1, 1, 1) },
        uLightDirX: { value: 0 },
        uTargetHairColor: { value: new THREE.Vector3(medianRgb[0] / 255, medianRgb[1] / 255, medianRgb[2] / 255) },
        uColorMatchStrength: { value: 0.78 },
        uBrightness: { value: 1 },
        uUvOffset: { value: new THREE.Vector2((r1 - 0.5) * 0.2, (r2 - 0.5) * 0.2) },
      },
    });
    cardMaterials.push(mat);

    const card = new THREE.Mesh(cardGeo, mat);
    if (isFringe) {
      // Barisan poni atas mengarah turun ke depan untuk memecah garis datar dahi.
      const frac = (i / 11) * 2 - 1;
      card.position.set(frac * 0.62, 0.52 + (1 - frac * frac) * 0.14, 0.68 - Math.abs(frac) * 0.24);
      card.rotation.set(1.22 + (r2 - 0.5) * 0.22, frac * 0.35 + (r1 - 0.5) * 0.18, (r3 - 0.5) * 0.24);
      card.scale.set(0.75 + r1 * 0.3, 0.75 + r2 * 0.3, 1);
    } else {
      // Jambul mahkota bertekstur maju agar siluet atas tidak terlihat bulat rata.
      const idx = i - 12;
      const row = Math.floor(idx / 5);
      const col = (idx % 5) / 4 * 2 - 1;
      const z = -0.35 + row * 0.28 + (r2 - 0.5) * 0.12;
      const x = col * (0.68 - Math.abs(z) * 0.22) + (r1 - 0.5) * 0.12;
      const y = Math.sqrt(Math.max(0.25, 1 - x * x * 0.7 - z * z * 0.6)) + 0.04;
      card.position.set(x, y, z);
      card.rotation.set(0.55 + row * 0.16 + (r3 - 0.5) * 0.28, (r1 - 0.5) * 0.5, (r2 - 0.5) * 0.35);
      card.scale.set(0.9 + r2 * 0.35, 0.65 + r3 * 0.45, 1);
    }
    card.renderOrder = 3.2;
    group.add(card);
  }

  const allMaterials = [...shellMaterials, ...cardMaterials];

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
    for (const mat of allMaterials) {
      mat.uniforms.uOpacity.value = clamped;
    }
    group.visible = clamped > 0.01;
  };

  const setLighting = (lighting: HairLightingState, appearance: HairAppearanceOptions) => {
    for (const mat of allMaterials) {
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
    for (const mat of allMaterials) mat.dispose();
    for (const tex of textures) tex.dispose();
  };

  return { id: spec.id, group, setOpacity, applyCalibration, setLighting, dispose };
}
