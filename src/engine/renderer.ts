import * as THREE from "three";
import type { AutoFitResult } from "./autoFit";
import { loadMaskAsset, type MaskAssetHandle, type MaskCatalogEntry } from "./maskLoader";
import type { PoseSample } from "./smoothing";
import type { CameraLightSample, DebugFlags, HeadPoseAngles } from "./types";

// MediaPipe Canonical Face Model memakai kamera virtual dengan FOV vertikal 63 derajat (satuan cm).
const MEDIAPIPE_VERTICAL_FOV_DEG = 63;

// Proporsi occluder kepala dirampingkan agar topeng bisa menempel rapat sesuai ukuran wajah asli.
const OCCLUDER_SKULL_SCALE = new THREE.Vector3(5.6, 8.1, 7.3);
const OCCLUDER_SKULL_POS = new THREE.Vector3(0, 1.2, -3.6);
const OCCLUDER_NECK_POS = new THREE.Vector3(0, -10.5, -4.8);

export class HeadSceneRenderer {
  readonly domElement: HTMLCanvasElement;
  readonly maskContainer: THREE.Group;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly headAnchor: THREE.Group;
  private readonly envTarget: THREE.WebGLRenderTarget;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly axesHelper: THREE.AxesHelper;
  private readonly occluderDebugGroup: THREE.Group;
  private readonly depthArcGroup: THREE.Group;

  private activeMask: MaskAssetHandle | null = null;
  private activeMaskOpacity = 1;
  private showMask = true;
  private maskLoadToken = 0;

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
    this.renderer.toneMappingExposure = 0.96;
    this.domElement = this.renderer.domElement;

    this.scene = new THREE.Scene();
    this.envTarget = this.createStudioEnvMap();
    this.scene.environment = this.envTarget.texture;

    this.camera = new THREE.PerspectiveCamera(MEDIAPIPE_VERTICAL_FOV_DEG, safeW / safeH, 1, 2000);
    this.camera.position.set(0, 0, 0);

    // Pencahayaan 4 titik ringan (key mengikuti arah lampu kamera, fill lembut, rim belakang, dan hemi ruangan).
    this.hemiLight = new THREE.HemisphereLight(0xf6f8fc, 0x261f19, 0.58);
    this.scene.add(this.hemiLight);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.65);
    this.keyLight.position.set(12, 20, 28);
    this.scene.add(this.keyLight);
    this.fillLight = new THREE.DirectionalLight(0xfff1de, 0.38);
    this.fillLight.position.set(-18, 4, 18);
    this.scene.add(this.fillLight);
    this.rimLight = new THREE.DirectionalLight(0xdce8f8, 0.65);
    this.rimLight.position.set(-14, 12, -24);
    this.scene.add(this.rimLight);

    this.headAnchor = new THREE.Group();
    this.headAnchor.visible = false;
    this.scene.add(this.headAnchor);

    // Sumbu XYZ (X merah, Y hijau, Z biru) selalu tampak di mode debug agar arah kepala mudah diperiksa.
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

    const neckGeo = new THREE.CylinderGeometry(4.5, 5.4, 12, 20);
    const neckDepthMesh = new THREE.Mesh(neckGeo, occluderDepthMat);
    neckDepthMesh.position.copy(OCCLUDER_NECK_POS);
    neckDepthMesh.renderOrder = -10;
    this.headAnchor.add(neckDepthMesh);

    // Visual biru transparan terpisah untuk debug supaya depth buffer occluder tetap aktif di semua mode.
    this.occluderDebugGroup = new THREE.Group();
    const debugFillMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      wireframe: true,
      transparent: true,
      opacity: 0.4,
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

    this.maskContainer = new THREE.Group();
    this.maskContainer.name = "mask-container";
    this.headAnchor.add(this.maskContainer);

    // Benda uji kedalaman di belakang kepala untuk membuktikan occluder menyembunyikan objek belakang.
    this.depthArcGroup = new THREE.Group();
    const arcGeo = new THREE.TorusGeometry(8.4, 0.5, 12, 48, Math.PI * 1.2);
    const arcMat = new THREE.MeshBasicMaterial({
      color: 0xd4a64a,
      depthTest: true,
      depthWrite: false,
    });
    const arcMesh = new THREE.Mesh(arcGeo, arcMat);
    arcMesh.rotation.x = -Math.PI / 2;
    arcMesh.rotation.z = -Math.PI * 0.1;
    arcMesh.position.set(0, 1.4, OCCLUDER_SKULL_POS.z);
    arcMesh.renderOrder = 4;

    const backBeadGeo = new THREE.SphereGeometry(1.15, 16, 12);
    const backBeadMat = new THREE.MeshBasicMaterial({
      color: 0xf07b74,
      depthTest: true,
      depthWrite: false,
    });
    const backBead = new THREE.Mesh(backBeadGeo, backBeadMat);
    backBead.position.set(0, 1.4, OCCLUDER_SKULL_POS.z - OCCLUDER_SKULL_SCALE.z - 0.8);
    backBead.renderOrder = 4;

    this.depthArcGroup.add(arcMesh, backBead);
    this.depthArcGroup.visible = false;
    this.headAnchor.add(this.depthArcGroup);
  }

  get aspect(): number {
    return this.camera.aspect;
  }

  // Bangun peta pantulan studio prosedural (tanpa file HDR/CDN) agar pernis clearcoat berkilau tajam.
  private createStudioEnvMap(): THREE.WebGLRenderTarget {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x0b0c0f);

    const panels: Array<{ pos: [number, number, number]; scale: [number, number, number]; color: number; intensity: number }> = [
      { pos: [0, 8, 2], scale: [9, 0.4, 7], color: 0xffffff, intensity: 3.0 },
      { pos: [9, 3, 7], scale: [0.4, 6, 6], color: 0xfff3e0, intensity: 2.3 },
      { pos: [-9, 2, 6], scale: [0.4, 5, 5], color: 0xdbeafe, intensity: 1.7 },
      { pos: [0, 1, 10], scale: [5, 2.5, 0.4], color: 0xf8fafc, intensity: 0.9 },
      { pos: [0, -7, 0], scale: [14, 0.5, 14], color: 0x261c15, intensity: 0.3 },
    ];
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const createdMats: THREE.MeshBasicMaterial[] = [];
    for (const p of panels) {
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color).multiplyScalar(p.intensity) });
      createdMats.push(mat);
      const mesh = new THREE.Mesh(boxGeo, mat);
      mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
      mesh.scale.set(p.scale[0], p.scale[1], p.scale[2]);
      envScene.add(mesh);
    }

    const target = pmrem.fromScene(envScene, 0.04);
    boxGeo.dispose();
    for (const m of createdMats) m.dispose();
    pmrem.dispose();
    return target;
  }

  async setMask(entry: MaskCatalogEntry): Promise<void> {
    const token = ++this.maskLoadToken;
    const handle = await loadMaskAsset(entry, this.renderer.capabilities.getMaxAnisotropy());

    if (token !== this.maskLoadToken) {
      handle.dispose();
      return;
    }

    if (this.activeMask) {
      this.maskContainer.remove(this.activeMask.group);
      this.activeMask.dispose();
    }

    this.activeMask = handle;
    handle.setOpacity(this.showMask ? this.activeMaskOpacity : 0);
    this.maskContainer.add(handle.group);
  }

  applyAutoFit(fit: AutoFitResult): void {
    this.activeMask?.applyAutoFit(fit);
  }

  applyLighting(light: CameraLightSample | null): void {
    if (!light) {
      this.hemiLight.intensity = 0.58;
      this.hemiLight.color.setRGB(0.96, 0.97, 0.99);
      this.keyLight.intensity = 1.65;
      this.keyLight.position.set(12, 20, 28);
      this.keyLight.color.setRGB(1, 1, 1);
      this.fillLight.intensity = 0.38;
      this.rimLight.intensity = 0.65;
      this.activeMask?.setEnvIntensity(0.85);
      this.renderer.toneMappingExposure = 0.96;
      return;
    }

    const exp = light.exposure;
    this.hemiLight.intensity = 0.55 * exp;
    this.hemiLight.color.setRGB(light.tint[0], light.tint[1], light.tint[2]);

    // Geser arah lampu utama mengikuti sisi terang wajah/ruangan pengguna agar kilau pernis ikut bergerak.
    this.keyLight.intensity = 1.7 * exp;
    this.keyLight.position.set(light.dirX * 28, 12 + light.dirY * 18, 26);
    this.keyLight.color.setRGB(light.tint[0], light.tint[1], light.tint[2]);

    this.fillLight.intensity = 0.36 * exp;
    this.fillLight.position.set(-light.dirX * 20, 4, 18);
    this.rimLight.intensity = 0.65 * exp;
    this.activeMask?.setEnvIntensity(0.75 + 0.28 * exp);
    this.renderer.toneMappingExposure = 0.88 + 0.14 * exp;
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
    this.showMask = debug.showMask;
    this.activeMask?.setOpacity(this.showMask ? this.activeMaskOpacity : 0);
  }

  renderPose(pose: PoseSample | null, opacity: number): boolean {
    if (!pose || opacity <= 0.01) {
      this.headAnchor.visible = false;
      this.renderer.clear();
      return false;
    }

    this.activeMaskOpacity = opacity;
    this.headAnchor.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.headAnchor.quaternion.set(pose.quaternion.x, pose.quaternion.y, pose.quaternion.z, pose.quaternion.w);
    this.headAnchor.scale.set(pose.scale.x, pose.scale.y, pose.scale.z);
    this.headAnchor.visible = true;

    this.activeMask?.setOpacity(this.showMask ? opacity : 0);
    this.renderer.render(this.scene, this.camera);
    return true;
  }

  dispose(): void {
    this.maskLoadToken += 1;
    if (this.activeMask) {
      this.maskContainer.remove(this.activeMask.group);
      this.activeMask.dispose();
      this.activeMask = null;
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

    this.scene.environment = null;
    this.envTarget.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
