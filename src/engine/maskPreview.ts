import * as THREE from "three";
import { loadMaskAsset, type MaskAssetHandle, type MaskCatalogEntry } from "./maskLoader";

interface RegisteredTile {
  entry: MaskCatalogEntry;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  handle: MaskAssetHandle | null;
  loading: boolean;
  failed: boolean;
  visible: boolean;
  phaseOffset: number;
}

// Renderer WebGL tunggal bersama untuk semua kartu preview 3D di popup.
// Memakai satu konteks WebGL saja mencegah crash akibat batas konteks browser (umumnya 8 sampai 16).
export class MaskPreviewStage {
  private readonly size: number;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pivot: THREE.Group;
  private readonly envTarget: THREE.WebGLRenderTarget;
  private readonly tiles = new Map<string, RegisteredTile>();
  private readonly reducedMotion: boolean;

  private rafId: number | null = null;
  private disposed = false;
  private lastTs: number | null = null;
  private angleRad = 0;

  constructor(size = 240) {
    this.size = size;
    this.reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: "low-power",
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    this.scene = new THREE.Scene();
    this.envTarget = this.createPreviewEnvMap();
    this.scene.environment = this.envTarget.texture;

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
    this.camera.position.set(0, 0.04, 2.55);

    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x3a2e24, 0.85);
    const key = new THREE.DirectionalLight(0xffffff, 1.55);
    key.position.set(2.5, 3.2, 4.0);
    const fill = new THREE.DirectionalLight(0xfff1de, 0.55);
    fill.position.set(-2.8, 0.6, 2.6);
    const rim = new THREE.DirectionalLight(0xdce8f8, 0.75);
    rim.position.set(-1.5, 2.0, -3.5);
    this.scene.add(hemi, key, fill, rim);

    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);
  }

  private createPreviewEnvMap(): THREE.WebGLRenderTarget {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x08090c);

    const panels: Array<{ pos: [number, number, number]; scale: [number, number, number]; color: number; intensity: number }> = [
      { pos: [0, 7, 2], scale: [6, 0.4, 2.5], color: 0xffffff, intensity: 2.5 },
      { pos: [8, 3, 5], scale: [0.3, 5, 2.6], color: 0xffefd6, intensity: 2.1 },
      { pos: [-8, 2, 4], scale: [0.3, 4.5, 2.4], color: 0xdbeafe, intensity: 1.7 },
    ];
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const mats: THREE.MeshBasicMaterial[] = [];
    for (const p of panels) {
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color).multiplyScalar(p.intensity) });
      mats.push(mat);
      const mesh = new THREE.Mesh(boxGeo, mat);
      mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
      mesh.scale.set(p.scale[0], p.scale[1], p.scale[2]);
      envScene.add(mesh);
    }

    const target = pmrem.fromScene(envScene, 0.04);
    boxGeo.dispose();
    for (const m of mats) m.dispose();
    pmrem.dispose();
    return target;
  }

  registerTile(entry: MaskCatalogEntry, canvas: HTMLCanvasElement, index: number): void {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (canvas.width !== this.size || canvas.height !== this.size) {
      canvas.width = this.size;
      canvas.height = this.size;
    }

    const existing = this.tiles.get(entry.id);
    if (existing) {
      existing.canvas = canvas;
      existing.ctx = ctx;
      return;
    }

    this.tiles.set(entry.id, {
      entry,
      canvas,
      ctx,
      handle: null,
      loading: false,
      failed: false,
      visible: false,
      phaseOffset: index * 0.42,
    });
  }

  setTileVisible(id: string, visible: boolean): void {
    const tile = this.tiles.get(id);
    if (!tile) return;
    tile.visible = visible;
    if (visible && !tile.handle && !tile.loading && !tile.failed) {
      void this.loadTile(tile);
    }
  }

  start(): void {
    if (this.disposed || this.rafId !== null) return;
    this.lastTs = null;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private async loadTile(tile: RegisteredTile): Promise<void> {
    tile.loading = true;
    try {
      // Pakai peta detail 256 px agar 16 kartu cepat dimuat namun tetap berkilau seperti di kamera.
      const handle = await loadMaskAsset(tile.entry, 2, 256);
      if (this.disposed) {
        handle.dispose();
        return;
      }

      // Sesuaikan jarak kamera kartu terhadap lebar model supaya topeng bermahkota lebar tidak terpotong tepi.
      const box = new THREE.Box3().setFromObject(handle.group);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      const maxDim = Math.max(sz.x, sz.y, sz.z, 0.01);
      const fitScale = 1.15 / maxDim;
      handle.group.scale.setScalar(fitScale);
      handle.setOpacity(1);

      tile.handle = handle;
      if (this.reducedMotion) {
        this.renderSingleTile(tile, 0);
      }
    } catch {
      tile.failed = true;
    } finally {
      tile.loading = false;
    }
  }

  private renderSingleTile(tile: RegisteredTile, baseAngle: number): void {
    if (!tile.handle) return;
    this.pivot.clear();
    this.pivot.add(tile.handle.group);
    this.pivot.rotation.set(0.05, baseAngle + tile.phaseOffset, 0, "YXZ");
    this.renderer.render(this.scene, this.camera);

    tile.ctx.clearRect(0, 0, this.size, this.size);
    tile.ctx.drawImage(this.renderer.domElement, 0, 0, this.size, this.size);
  }

  private readonly tick = (now: number): void => {
    if (this.disposed) return;

    const dtSec = this.lastTs === null ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
    this.lastTs = now;

    if (!this.reducedMotion) {
      this.angleRad += dtSec * 0.58;
    }

    for (const tile of this.tiles.values()) {
      if (!tile.visible || !tile.handle) continue;
      this.renderSingleTile(tile, this.angleRad);
    }

    this.pivot.clear();
    this.rafId = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    for (const tile of this.tiles.values()) {
      tile.handle?.dispose();
    }
    this.tiles.clear();
    this.pivot.clear();
    this.scene.environment = null;
    this.envTarget.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
