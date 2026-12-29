import * as THREE from "three";
import type { DebugFlags, HeadPoseAngles } from "./types";

// MediaPipe Canonical Face Model memakai kamera virtual dengan FOV vertikal 63 derajat (satuan cm).
const MEDIAPIPE_VERTICAL_FOV_DEG = 63;

const OCCLUDER_SKULL_SCALE = new THREE.Vector3(7.8, 10.6, 9.6);
const OCCLUDER_SKULL_POS = new THREE.Vector3(0, 1.8, -3.4);
const OCCLUDER_NECK_POS = new THREE.Vector3(0, -11.5, -4.8);

export class HeadSceneRenderer {
  readonly domElement: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly headAnchor: THREE.Group;

  private readonly axesHelper: THREE.AxesHelper;
  private readonly occluderSolidMat: THREE.MeshBasicMaterial;
  private readonly occluderWireGroup: THREE.Group;
  private readonly depthArcGroup: THREE.Group;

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
    this.domElement = this.renderer.domElement;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(MEDIAPIPE_VERTICAL_FOV_DEG, safeW / safeH, 1, 2000);
    this.camera.position.set(0, 0, 0);

    this.headAnchor = new THREE.Group();
    // Matriks disalin langsung dari output MediaPipe sehingga auto-update posisi/rotasi dimatikan.
    this.headAnchor.matrixAutoUpdate = false;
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

    // Head occluder default: tidak menggambar warna (colorWrite=false) tapi tetap menulis depth buffer.
    this.occluderSolidMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      colorWrite: false,
      depthWrite: true,
      transparent: true,
      opacity: 0.28,
      side: THREE.FrontSide,
    });

    const skullGeo = new THREE.SphereGeometry(1, 32, 24);
    const skullMesh = new THREE.Mesh(skullGeo, this.occluderSolidMat);
    skullMesh.position.copy(OCCLUDER_SKULL_POS);
    skullMesh.scale.copy(OCCLUDER_SKULL_SCALE);
    skullMesh.renderOrder = 0;
    this.headAnchor.add(skullMesh);

    const neckGeo = new THREE.CylinderGeometry(4.8, 5.6, 12, 20);
    const neckMesh = new THREE.Mesh(neckGeo, this.occluderSolidMat);
    neckMesh.position.copy(OCCLUDER_NECK_POS);
    neckMesh.renderOrder = 0;
    this.headAnchor.add(neckMesh);

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      wireframe: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.occluderWireGroup = new THREE.Group();
    const skullWire = new THREE.Mesh(skullGeo, wireMat);
    skullWire.position.copy(OCCLUDER_SKULL_POS);
    skullWire.scale.copy(OCCLUDER_SKULL_SCALE);
    skullWire.renderOrder = 1;
    const neckWire = new THREE.Mesh(neckGeo, wireMat);
    neckWire.position.copy(OCCLUDER_NECK_POS);
    neckWire.renderOrder = 1;
    this.occluderWireGroup.add(skullWire, neckWire);
    this.occluderWireGroup.visible = false;
    this.headAnchor.add(this.occluderWireGroup);

    // Benda uji kedalaman di belakang kepala untuk membuktikan occluder benar-benar menyembunyikan bagian belakang.
    this.depthArcGroup = new THREE.Group();
    const arcGeo = new THREE.TorusGeometry(10.2, 0.55, 12, 48, Math.PI * 1.2);
    const arcMat = new THREE.MeshBasicMaterial({
      color: 0xd4a64a,
      depthTest: true,
      depthWrite: false,
    });
    const arcMesh = new THREE.Mesh(arcGeo, arcMat);
    // Rotasi -PI/2 pada sumbu X mengarahkan lengkungan torus ke sisi belakang kepala (-Z).
    arcMesh.rotation.x = -Math.PI / 2;
    arcMesh.rotation.z = -Math.PI * 0.1;
    arcMesh.position.set(0, 2.2, OCCLUDER_SKULL_POS.z);
    arcMesh.renderOrder = 2;

    const backBeadGeo = new THREE.SphereGeometry(1.1, 16, 12);
    const backBeadMat = new THREE.MeshBasicMaterial({
      color: 0xf07b74,
      depthTest: true,
      depthWrite: false,
    });
    const backBead = new THREE.Mesh(backBeadGeo, backBeadMat);
    backBead.position.set(0, 2.2, OCCLUDER_SKULL_POS.z - OCCLUDER_SKULL_SCALE.z - 0.8);
    backBead.renderOrder = 2;

    this.depthArcGroup.add(arcMesh, backBead);
    this.headAnchor.add(this.depthArcGroup);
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

    // Mode debug menampilkan occluder transparan; mode normal tetap menyembunyikan warna tapi menulis depth.
    this.occluderSolidMat.colorWrite = debug.showOccluder;
    this.occluderSolidMat.needsUpdate = true;
    this.occluderWireGroup.visible = debug.showOccluder;
  }

  updateAndRender(matrixData: number[] | null): HeadPoseAngles | null {
    if (!matrixData || matrixData.length !== 16) {
      this.headAnchor.visible = false;
      this.renderer.clear();
      return null;
    }

    this.matrixScratch.fromArray(matrixData);
    this.headAnchor.matrix.copy(this.matrixScratch);
    this.headAnchor.visible = true;

    this.renderer.render(this.scene, this.camera);

    this.matrixScratch.decompose(this.posScratch, this.quatScratch, this.scaleScratch);
    this.eulerScratch.setFromQuaternion(this.quatScratch, "YXZ");
    return {
      yaw: Math.round(THREE.MathUtils.radToDeg(this.eulerScratch.y)),
      pitch: Math.round(THREE.MathUtils.radToDeg(this.eulerScratch.x)),
      roll: Math.round(THREE.MathUtils.radToDeg(this.eulerScratch.z)),
    };
  }

  dispose(): void {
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
