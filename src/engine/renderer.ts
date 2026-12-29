import * as THREE from "three";
import { loadHairAsset } from "./hair/loader";
import {
  DEFAULT_HAIR_APPEARANCE,
  DEFAULT_HAIR_CALIBRATION,
  type HairAppearanceOptions,
  type HairAssetHandle,
  type HairAssetSpec,
  type HairCalibration,
} from "./hair/types";
import type { HairLightingState } from "./lighting";
import type { PoseSample } from "./smoothing";
import type { DebugFlags, HeadPoseAngles, SkullCoverage } from "./types";

// MediaPipe Canonical Face Model memakai kamera virtual dengan FOV vertikal 63 derajat (satuan cm).
const MEDIAPIPE_VERTICAL_FOV_DEG = 63;

const OCCLUDER_SKULL_SCALE = new THREE.Vector3(7.9, 10.6, 9.6);
const OCCLUDER_SKULL_POS = new THREE.Vector3(0, 2.0, -3.4);
const OCCLUDER_NECK_POS = new THREE.Vector3(0, -11.5, -4.8);
const OCCLUDER_EAR_BASE_SCALE = new THREE.Vector3(1.28, 2.6, 2.05);

export class HeadSceneRenderer {
  readonly domElement: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly headAnchor: THREE.Group;

  private readonly axesHelper: THREE.AxesHelper;
  private readonly occluderDebugGroup: THREE.Group;
  private readonly earDebugGroup: THREE.Group;
  private readonly earLeftDepth: THREE.Mesh;
  private readonly earRightDepth: THREE.Mesh;
  private readonly earLeftWire: THREE.Mesh;
  private readonly earRightWire: THREE.Mesh;
  private readonly depthArcGroup: THREE.Group;
  private readonly hairContainer: THREE.Group;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;

  private activeHair: HairAssetHandle | null = null;
  private activeHairOpacity = 1;
  private calibration: HairCalibration = { ...DEFAULT_HAIR_CALIBRATION };
  private appearance: HairAppearanceOptions = { ...DEFAULT_HAIR_APPEARANCE };
  private showHair = true;
  private hairLoadToken = 0;

  private readonly matrixScratch = new THREE.Matrix4();
  private readonly posScratch = new THREE.Vector3();
  private readonly quatScratch = new THREE.Quaternion();
  private readonly scaleScratch = new THREE.Vector3();
  private readonly eulerScratch = new THREE.Euler(0, 0, 0, "YXZ");

  constructor(width: number, height: number) {
    const safeW = width > 0 ? width : 1280;
    const safeH = height > 0 ? height : 720;

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(safeW, safeH, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.sortObjects = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.domElement = this.renderer.domElement;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(MEDIAPIPE_VERTICAL_FOV_DEG, safeW / safeH, 1, 2000);
    this.camera.position.set(0, 0, 0);

    // Pencahayaan PBR agar normal map pada model rambut GLB menampilkan volume dan serat alami.
    this.hemiLight = new THREE.HemisphereLight(0xf0f5ff, 0x3b3532, 1.3);
    this.scene.add(this.hemiLight);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
    this.keyLight.position.set(10, 24, 28);
    this.scene.add(this.keyLight);
    this.rimLight = new THREE.DirectionalLight(0xcfe0ff, 0.32);
    this.rimLight.position.set(-14, 10, -24);
    this.scene.add(this.rimLight);

    this.headAnchor = new THREE.Group();
    this.headAnchor.visible = false;
    this.scene.add(this.headAnchor);

    // Sumbu XYZ (X merah, Y hijau, Z biru) memakai depthTest=false agar selalu terbaca saat debug.
    this.axesHelper = new THREE.AxesHelper(11);
    const axesMat = this.axesHelper.material;
    if (Array.isArray(axesMat)) {
      for (const m of axesMat) {
        m.depthTest = false;
        m.depthWrite = false;
      }
    } else {
      axesMat.depthTest = false;
      axesMat.depthWrite = false;
    }
    this.axesHelper.renderOrder = 10;
    this.headAnchor.add(this.axesHelper);

    // Occluder depth-only wajib opaque (transparent=false) agar Three.js menggambarnya sebelum objek lain.
    const occluderDepthMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      transparent: false,
      side: THREE.FrontSide,
    });

    const skullGeo = new THREE.SphereGeometry(1, 32, 24);
    const skullDepthMesh = new THREE.Mesh(skullGeo, occluderDepthMat);
    skullDepthMesh.position.copy(OCCLUDER_SKULL_POS);
    skullDepthMesh.scale.copy(OCCLUDER_SKULL_SCALE);
    skullDepthMesh.renderOrder = -10;
    this.headAnchor.add(skullDepthMesh);

    const neckGeo = new THREE.CylinderGeometry(4.8, 5.6, 12, 20);
    const neckDepthMesh = new THREE.Mesh(neckGeo, occluderDepthMat);
    neckDepthMesh.position.copy(OCCLUDER_NECK_POS);
    neckDepthMesh.renderOrder = -10;
    this.headAnchor.add(neckDepthMesh);

    // Occluder telinga kiri dan kanan agar kuping asli selalu tampil di depan rambut saat menoleh.
    const earGeo = new THREE.SphereGeometry(1, 20, 16);
    this.earLeftDepth = new THREE.Mesh(earGeo, occluderDepthMat);
    this.earLeftDepth.rotation.y = -0.16;
    this.earLeftDepth.renderOrder = -9;
    this.earRightDepth = new THREE.Mesh(earGeo, occluderDepthMat);
    this.earRightDepth.rotation.y = 0.16;
    this.earRightDepth.renderOrder = -9;
    this.headAnchor.add(this.earLeftDepth, this.earRightDepth);

    // Visual biru transparan terpisah untuk tengkorak/leher, dan kuning khusus panduan kuping.
    this.occluderDebugGroup = new THREE.Group();
    const debugFillMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const earDebugMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      wireframe: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      wireframe: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const skullFill = new THREE.Mesh(skullGeo, debugFillMat);
    skullFill.position.copy(OCCLUDER_SKULL_POS);
    skullFill.scale.copy(OCCLUDER_SKULL_SCALE);
    skullFill.renderOrder = 1;
    const neckFill = new THREE.Mesh(neckGeo, debugFillMat);
    neckFill.position.copy(OCCLUDER_NECK_POS);
    neckFill.renderOrder = 1;
    const skullWire = new THREE.Mesh(skullGeo, wireMat);
    skullWire.position.copy(OCCLUDER_SKULL_POS);
    skullWire.scale.copy(OCCLUDER_SKULL_SCALE);
    skullWire.renderOrder = 1;
    const neckWire = new THREE.Mesh(neckGeo, wireMat);
    neckWire.position.copy(OCCLUDER_NECK_POS);
    neckWire.renderOrder = 1;
    this.occluderDebugGroup.add(skullFill, neckFill, skullWire, neckWire);
    this.occluderDebugGroup.visible = false;
    this.headAnchor.add(this.occluderDebugGroup);

    this.earDebugGroup = new THREE.Group();
    this.earLeftWire = new THREE.Mesh(earGeo, earDebugMat);
    this.earLeftWire.rotation.copy(this.earLeftDepth.rotation);
    this.earLeftWire.renderOrder = 6;
    this.earRightWire = new THREE.Mesh(earGeo, earDebugMat);
    this.earRightWire.rotation.copy(this.earRightDepth.rotation);
    this.earRightWire.renderOrder = 6;
    this.earDebugGroup.add(this.earLeftWire, this.earRightWire);
    this.earDebugGroup.visible = false;
    this.headAnchor.add(this.earDebugGroup);

    this.applyEarCalibration(this.calibration);

    this.hairContainer = new THREE.Group();
    this.headAnchor.add(this.hairContainer);

    // Benda uji kedalaman di belakang kepala untuk membuktikan occluder bekerja.
    this.depthArcGroup = new THREE.Group();
    const arcGeo = new THREE.TorusGeometry(10.2, 0.55, 12, 48, Math.PI * 1.2);
    const arcMat = new THREE.MeshBasicMaterial({
      color: 0xd4a64a,
      depthTest: true,
      depthWrite: false,
    });
    const arcMesh = new THREE.Mesh(arcGeo, arcMat);
    arcMesh.rotation.x = -Math.PI / 2;
    arcMesh.rotation.z = -Math.PI * 0.1;
    arcMesh.position.set(0, 2.2, OCCLUDER_SKULL_POS.z);
    arcMesh.renderOrder = 4;

    const backBeadGeo = new THREE.SphereGeometry(1.1, 16, 12);
    const backBeadMat = new THREE.MeshBasicMaterial({
      color: 0xf07b74,
      depthTest: true,
      depthWrite: false,
    });
    const backBead = new THREE.Mesh(backBeadGeo, backBeadMat);
    backBead.position.set(0, 2.2, OCCLUDER_SKULL_POS.z - OCCLUDER_SKULL_SCALE.z - 0.8);
    backBead.renderOrder = 4;

    this.depthArcGroup.add(arcMesh, backBead);
    this.headAnchor.add(this.depthArcGroup);
  }

  async setHairAsset(spec: HairAssetSpec): Promise<void> {
    const token = ++this.hairLoadToken;
    const handle = await loadHairAsset(spec);

    // Abaikan hasil muat lama bila pengguna keburu berganti model atau menutup engine.
    if (token !== this.hairLoadToken) {
      handle.dispose();
      return;
    }

    if (this.activeHair) {
      this.hairContainer.remove(this.activeHair.group);
      this.activeHair.dispose();
    }

    this.activeHair = handle;
    handle.applyCalibration(this.calibration);
    handle.setOpacity(this.showHair ? this.activeHairOpacity : 0);
    this.hairContainer.add(handle.group);
  }

  setCalibration(cal: HairCalibration): void {
    this.calibration = { ...cal };
    this.applyEarCalibration(this.calibration);
    this.activeHair?.applyCalibration(this.calibration);
  }

  private applyEarCalibration(cal: HairCalibration): void {
    const sx = OCCLUDER_EAR_BASE_SCALE.x * cal.earScale;
    const sy = OCCLUDER_EAR_BASE_SCALE.y * cal.earScale;
    const sz = OCCLUDER_EAR_BASE_SCALE.z * cal.earScale;

    this.earLeftDepth.position.set(cal.earOffsetX, cal.earOffsetY, cal.earOffsetZ);
    this.earLeftDepth.scale.set(sx, sy, sz);
    this.earRightDepth.position.set(-cal.earOffsetX, cal.earOffsetY, cal.earOffsetZ);
    this.earRightDepth.scale.set(sx, sy, sz);

    this.earLeftWire.position.copy(this.earLeftDepth.position);
    this.earLeftWire.scale.copy(this.earLeftDepth.scale);
    this.earRightWire.position.copy(this.earRightDepth.position);
    this.earRightWire.scale.copy(this.earRightDepth.scale);
  }

  setAppearance(appearance: HairAppearanceOptions): void {
    this.appearance = { ...appearance };
  }

  applyLighting(lighting: HairLightingState): void {
    if (this.appearance.autoLighting) {
      const exp = Math.max(0.7, Math.min(1.3, lighting.exposure));
      this.hemiLight.intensity = 1.25 * exp;
      this.keyLight.intensity = 1.45 * exp;
      this.keyLight.position.set(lighting.dirX * 22, 24, 28);
      this.keyLight.color.setRGB(
        Math.min(1, lighting.tint[0]),
        Math.min(1, lighting.tint[1]),
        Math.min(1, lighting.tint[2]),
      );
      this.rimLight.intensity = 0.32 * exp;
    } else {
      this.hemiLight.intensity = 1.3;
      this.keyLight.intensity = 1.5;
      this.keyLight.position.set(10, 24, 28);
      this.keyLight.color.setRGB(1, 1, 1);
      this.rimLight.intensity = 0.32;
    }
    this.activeHair?.setLighting(lighting, this.appearance);
  }

  getSkullCoverage(): SkullCoverage | null {
    if (!this.activeHair) return null;
    if (this.activeHair.getDepthBounds) {
      return this.activeHair.getDepthBounds();
    }
    const zCenter = this.activeHair.group.position.z;
    const zHalf = this.activeHair.group.scale.z;
    return {
      frontCm: Number((zCenter + zHalf).toFixed(1)),
      backCm: Number((zCenter - zHalf).toFixed(1)),
    };
  }

  decomposeMatrix(matrixData: number[]): { sample: PoseSample; angles: HeadPoseAngles } | null {
    if (matrixData.length !== 16) return null;
    this.matrixScratch.fromArray(matrixData);
    this.matrixScratch.decompose(this.posScratch, this.quatScratch, this.scaleScratch);
    this.eulerScratch.setFromQuaternion(this.quatScratch, "YXZ");

    return {
      sample: {
        position: { x: this.posScratch.x, y: this.posScratch.y, z: this.posScratch.z },
        quaternion: {
          x: this.quatScratch.x,
          y: this.quatScratch.y,
          z: this.quatScratch.z,
          w: this.quatScratch.w,
        },
        scale: { x: this.scaleScratch.x, y: this.scaleScratch.y, z: this.scaleScratch.z },
      },
      angles: {
        yaw: Math.round(THREE.MathUtils.radToDeg(this.eulerScratch.y)),
        pitch: Math.round(THREE.MathUtils.radToDeg(this.eulerScratch.x)),
        roll: Math.round(THREE.MathUtils.radToDeg(this.eulerScratch.z)),
      },
    };
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    if (this.domElement.width === width && this.domElement.height === height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  setDebugFlags(debug: DebugFlags): void {
    this.axesHelper.visible = debug.showAxes;
    this.depthArcGroup.visible = debug.showDepthArc;
    this.occluderDebugGroup.visible = debug.showOccluder;
    this.earDebugGroup.visible = debug.showOccluder || debug.showEarGuide;
    this.showHair = debug.showHair;
    this.activeHair?.setOpacity(this.showHair ? this.activeHairOpacity : 0);
  }

  renderPose(pose: PoseSample | null, opacity: number): boolean {
    if (!pose || opacity <= 0.01) {
      this.headAnchor.visible = false;
      this.renderer.clear();
      return false;
    }

    this.activeHairOpacity = opacity;
    this.headAnchor.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.headAnchor.quaternion.set(pose.quaternion.x, pose.quaternion.y, pose.quaternion.z, pose.quaternion.w);
    this.headAnchor.scale.set(pose.scale.x, pose.scale.y, pose.scale.z);
    this.headAnchor.visible = true;

    this.activeHair?.setOpacity(this.showHair ? opacity : 0);
    this.renderer.render(this.scene, this.camera);
    return true;
  }

  dispose(): void {
    this.hairLoadToken += 1;
    if (this.activeHair) {
      this.hairContainer.remove(this.activeHair.group);
      this.activeHair.dispose();
      this.activeHair = null;
    }

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat && !disposedMats.has(mat)) {
            disposedMats.add(mat);
            mat.dispose();
          }
        }
      }
    });

    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
