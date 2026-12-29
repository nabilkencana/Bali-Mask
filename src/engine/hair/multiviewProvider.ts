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

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;

  void main() {
    vLocalPos = position;
    vLocalNormal = normalize(normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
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
  uniform float uLayerAlpha;
  uniform float uBlendPower;

  uniform float uTexMedianLum;
  uniform float uLightExposure;
  uniform vec3 uLightTint;
  uniform float uLightDirX;
  uniform vec3 uTargetHairColor;
  uniform float uColorMatchStrength;
  uniform float uBrightness;

  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;

  vec4 sampleClamped(sampler2D tex, vec2 uv) {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      return vec4(0.0);
    }
    return texture2D(tex, uv);
  }

  void main() {
    vec3 p = vLocalPos;
    vec3 n = normalize(vLocalNormal);

    float sideV = uSideVCenter + p.y * uSideVHalf;
    vec2 uvFront = vec2(uFrontU.x + p.x * uFrontU.y, sideV);
    vec2 uvBack = vec2(uBackU.x - p.x * uBackU.y, sideV);
    // Sisi +X adalah telinga kiri subjek; hidung (+Z) mengarah ke tepi kiri tekstur left.png.
    vec2 uvLeft = vec2(uLeftU.x - p.z * uLeftU.y, sideV);
    // Sisi -X adalah telinga kanan subjek; hidung (+Z) mengarah ke tepi kanan tekstur right.png.
    vec2 uvRight = vec2(uRightU.x + p.z * uRightU.y, sideV);
    // Pada top.png, poni (+Z) menghadap ke tepi bawah sehingga tanda Z dibalik.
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

    // Campur warna dengan bobot premultiplied alpha agar tepi fade tidak menghitam.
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

    float alpha = (aWeighted / wSum) * uOpacity * uLayerAlpha;
    if (alpha < 0.025) discard;

    vec3 rgb = rgbSum / max(aWeighted, 1e-4);

    // Pertahankan detail helai dari tekstur sambil menyamakan warna dasar & cahaya ruangan.
    float texLum = max(dot(rgb, vec3(0.2126, 0.7152, 0.0722)), 0.001);
    float detailRatio = clamp(texLum / max(uTexMedianLum, 0.05), 0.35, 2.25);
    vec3 roomLit = rgb * uLightTint * uLightExposure;
    vec3 hairMatched = uTargetHairColor * mix(detailRatio, pow(detailRatio, 0.85), 0.45);

    float dirShade = 1.0 + uLightDirX * clamp(n.x, -1.0, 1.0) * 0.24;
    float topShade = mix(0.86, 1.08, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
    rgb = mix(roomLit, hairMatched, uColorMatchStrength) * dirShade * topShade * uBrightness;

    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), alpha);
  }
`;

function createSculptedShellGeometry(extraTopVolume: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 56, 42);
  const pos = geo.getAttribute("position");

  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const topMask = Math.max(0, Math.min(1, (y - 0.12) / 0.55));
    const frontLift = Math.max(0, z) * Math.max(0, Math.min(1, (y + 0.05) / 0.5));
    const radialPush = 1 + extraTopVolume * (topMask * 0.85 + frontLift * 0.25);

    x *= radialPush;
    y *= 1 + extraTopVolume * topMask;
    z *= radialPush;

    if (extraTopVolume > 0 && topMask > 0.2) {
      const tuft = Math.sin(x * 13.0) * Math.cos(z * 11.0) * 0.018 * topMask;
      y += tuft;
      z += tuft * 0.5;
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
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
  const makeMaterial = (layerAlpha: number) =>
    new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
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
        uLayerAlpha: { value: layerAlpha },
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

  const group = new THREE.Group();
  group.name = `hair-${spec.id}`;

  const innerGeo = createSculptedShellGeometry(0.02);
  const innerMat = makeMaterial(1.0);
  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  innerMesh.renderOrder = 2;

  const outerGeo = createSculptedShellGeometry(0.065);
  const outerMat = makeMaterial(0.45);
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.renderOrder = 3;

  group.add(innerMesh, outerMesh);

  const materials = [innerMat, outerMat];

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
    for (const mat of materials) {
      mat.uniforms.uOpacity.value = clamped;
    }
    group.visible = clamped > 0.01;
  };

  const setLighting = (lighting: HairLightingState, appearance: HairAppearanceOptions) => {
    for (const mat of materials) {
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
    innerGeo.dispose();
    outerGeo.dispose();
    innerMat.dispose();
    outerMat.dispose();
    for (const tex of textures) tex.dispose();
  };

  return { id: spec.id, group, setOpacity, applyCalibration, setLighting, dispose };
}
