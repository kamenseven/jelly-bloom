import {
  AdditiveBlending,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  LineCurve3,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  ShadowMaterial,
  Shape,
  ShapeGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { GAME_CONFIG } from '../config/levels';
import type { JellyAssetLibrary } from './JellyMaterial';

interface GlassUniforms {
  [key: string]: { value: unknown };
  uTime: { value: number };
  uDanger: { value: number };
  uSize: { value: Vector2 };
}

function createRoundedShape(width: number, height: number, radius: number): Shape {
  const shape = new Shape();
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);
  shape.moveTo(x + r, y);
  shape.lineTo(x + width - r, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + r);
  shape.lineTo(x + width, y + height - r);
  shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  shape.lineTo(x + r, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

function roundedRectPoints(
  halfWidth: number,
  halfDepth: number,
  radius: number,
  y: number,
  cornerSteps = 7,
): Vector3[] {
  const points: Vector3[] = [];
  const r = Math.min(radius, halfWidth, halfDepth);
  const centers = [
    { cx: halfWidth - r, cz: halfDepth - r, start: 0 },
    { cx: -(halfWidth - r), cz: halfDepth - r, start: Math.PI / 2 },
    { cx: -(halfWidth - r), cz: -(halfDepth - r), start: Math.PI },
    { cx: halfWidth - r, cz: -(halfDepth - r), start: (Math.PI * 3) / 2 },
  ];
  for (const corner of centers) {
    for (let i = 0; i <= cornerSteps; i++) {
      const a = corner.start + (i / cornerSteps) * (Math.PI / 2);
      points.push(new Vector3(corner.cx + Math.cos(a) * r, y, corner.cz + Math.sin(a) * r));
    }
  }
  return points;
}

function remapShapeUVs(geometry: ShapeGeometry): void {
  geometry.computeBoundingBox();
  const bbox = geometry.boundingBox;
  if (!bbox) return;
  const uv = geometry.getAttribute('uv');
  const position = geometry.getAttribute('position');
  const width = bbox.max.x - bbox.min.x;
  const height = bbox.max.y - bbox.min.y;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(
      i,
      (position.getX(i) - bbox.min.x) / Math.max(width, 0.0001),
      (position.getY(i) - bbox.min.y) / Math.max(height, 0.0001),
    );
  }
  uv.needsUpdate = true;
}

function createBackPanelTexture(): CanvasTexture {
  const w = 640;
  const h = 920;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#d5c5ff');
  bg.addColorStop(0.24, '#efc7e2');
  bg.addColorStop(0.58, '#ffd7cb');
  bg.addColorStop(0.82, '#ffcad8');
  bg.addColorStop(1, '#f4bfdc');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const blobs: Array<[number, number, number, string]> = [
    [0.13, 0.14, 0.48, 'rgba(125, 206, 255, 0.55)'],
    [0.85, 0.2, 0.4, 'rgba(255, 148, 203, 0.48)'],
    [0.52, 0.58, 0.55, 'rgba(255, 214, 143, 0.3)'],
    [0.18, 0.83, 0.4, 'rgba(184, 147, 255, 0.35)'],
    [0.65, 0.95, 0.46, 'rgba(255, 169, 165, 0.32)'],
    [0.5, 0.1, 0.45, 'rgba(255, 250, 255, 0.28)'],
  ];
  for (const [x, y, radius, color] of blobs) {
    const grad = ctx.createRadialGradient(w * x, h * y, 0, w * x, h * y, w * radius);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Faint caustic bubbles and arcs. These give the transmissive candy
  // something rich to refract without adding any extra draw calls.
  ctx.save();
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 14; i++) {
    const x = 60 + Math.random() * (w - 120);
    const y = 140 + Math.random() * (h - 280);
    const radius = 18 + Math.random() * 95;
    ctx.strokeStyle = `rgba(255,255,255,${0.035 + Math.random() * 0.05})`;
    ctx.beginPath();
    ctx.arc(x, y, radius, Math.random() * Math.PI, Math.random() * Math.PI + 1.2);
    ctx.stroke();
    if (Math.random() > 0.45) {
      ctx.fillStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.08})`;
      ctx.beginPath();
      ctx.arc(x, y, 2 + Math.random() * 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Edge vignette gives the frosted back glass volume and a place for the
  // pearly glass frame to sit against.
  const vignette = ctx.createRadialGradient(w / 2, h * 0.46, w * 0.18, w / 2, h * 0.46, w * 0.72);
  vignette.addColorStop(0, 'rgba(88, 52, 112, 0)');
  vignette.addColorStop(0.72, 'rgba(88, 52, 112, 0.06)');
  vignette.addColorStop(1, 'rgba(72, 43, 94, 0.24)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  const floorShade = ctx.createLinearGradient(0, h * 0.68, 0, h);
  floorShade.addColorStop(0, 'rgba(105, 63, 121, 0)');
  floorShade.addColorStop(0.72, 'rgba(105, 63, 121, 0.06)');
  floorShade.addColorStop(1, 'rgba(99, 56, 111, 0.16)');
  ctx.fillStyle = floorShade;
  ctx.fillRect(0, 0, w, h);

  // Soft caustic ribbons, baked into the frosted back glass.
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 4; i++) {
    const band = ctx.createLinearGradient(0, h * (0.24 + i * 0.13), w, h * (0.14 + i * 0.13));
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.45, `rgba(255,255,255,${0.06 - i * 0.008})`);
    band.addColorStop(0.55, 'rgba(255,255,255,0)');
    band.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = band;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();

  // Inner border glow.
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 12;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.strokeStyle = 'rgba(140,114,180,0.2)';
  ctx.lineWidth = 5;
  ctx.strokeRect(28, 28, w - 56, h - 56);

  // Fine noise.
  const img = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 5;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createFloorTexture(): CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, '#fff7fc');
  grad.addColorStop(0.42, '#ffe1f0');
  grad.addColorStop(0.78, '#f2c8e7');
  grad.addColorStop(1, '#e4b8da');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 8; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 30 + Math.random() * 160;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  // A quieter, slightly amber reflection pool in the centre.
  ctx.globalCompositeOperation = 'soft-light';
  const pool = ctx.createRadialGradient(size / 2, size * 0.4, 20, size / 2, size * 0.45, size * 0.5);
  pool.addColorStop(0, 'rgba(255,241,214,0.6)');
  pool.addColorStop(0.5, 'rgba(255,209,229,0.22)');
  pool.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = pool;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createDangerZoneTexture(): CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, h, 0, 0);
  grad.addColorStop(0, 'rgba(255,255,255,0.65)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.32)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createEtchedLogo(): CanvasTexture {
  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '500 34px "Fredoka", "PingFang SC", sans-serif';
  ctx.letterSpacing = '8px';
  ctx.fillText('JELLY BLOOM', w / 2, 56);
  ctx.letterSpacing = '12px';
  ctx.font = '600 16px "Fredoka", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillText('EST. 2026 · SOFTLY MADE', w / 2, 92);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class Container {
  readonly group = new Group();
  private frontUniforms: GlassUniforms;
  private frontMaterial: ShaderMaterial;
  private dangerMaterial: MeshBasicMaterial;
  private dangerGlowMaterial: MeshBasicMaterial;
  private dangerZoneMaterial: MeshBasicMaterial;
  private backMaterial: MeshBasicMaterial;
  private shadowMaterial: ShadowMaterial;
  private backTexture: Texture;
  private floorTexture: Texture;
  private dangerZoneTexture: Texture;
  private logoTexture: Texture;
  private glassMaterials: MeshPhysicalMaterial[] = [];
  private basicMaterials: MeshBasicMaterial[] = [];
  private geometries: Array<{ dispose: () => void }> = [];
  private ribbon: Mesh;
  private dangerZone: Mesh;
  private dangerLevel = 0;
  private targetDanger = 0;
  private readonly dangerBase = new Color('#d94a6d');
  private readonly dangerHot = new Color('#e53b5d');
  private readonly dangerGlowBase = new Color('#ffc096');
  private readonly dangerGlowHot = new Color('#ff4f66');

  constructor(assets: JellyAssetLibrary) {
    const { container } = GAME_CONFIG;
    const innerW = container.innerWidth;
    const innerH = container.innerHeight;
    const innerD = container.innerDepth;
    const bottom = container.bottomY;
    const rim = container.rimY;
    const outerW = innerW + container.outerPadding * 2;
    const outerD = innerD + container.outerPadding * 2;
    const outerH = innerH + container.outerPadding * 2;
    const centerY = bottom + innerH / 2;
    const frontZ = outerD / 2;
    const backZ = -outerD / 2;
    const dangerY = container.dangerY;

    this.group.name = 'glass-container';

    // ── Frosted back glass ────────────────────────────────────────────────
    this.backTexture = createBackPanelTexture();
    const backShape = createRoundedShape(outerW + 0.04, outerH + 0.02, 0.64);
    const backGeometry = new ShapeGeometry(backShape, 16);
    remapShapeUVs(backGeometry);
    this.geometries.push(backGeometry);
    this.backMaterial = new MeshBasicMaterial({
      map: this.backTexture,
      color: 0xffffff,
      toneMapped: false,
    });
    const back = new Mesh(backGeometry, this.backMaterial);
    back.position.set(0, centerY, backZ + 0.015);
    this.group.add(back);

    // A transparent shadow catcher lets the candy cast soft shadows onto the
    // hand-painted back glass without washing the artwork out under lights.
    const shadowGeom = new ShapeGeometry(createRoundedShape(outerW - 0.1, outerH - 0.08, 0.6), 16);
    this.geometries.push(shadowGeom);
    this.shadowMaterial = new ShadowMaterial({
      color: 0x4b2e5f,
      opacity: 0.2,
      transparent: true,
      depthWrite: false,
    });
    const shadowPanel = new Mesh(shadowGeom, this.shadowMaterial);
    shadowPanel.position.set(0, centerY, backZ + 0.035);
    shadowPanel.receiveShadow = true;
    this.group.add(shadowPanel);

    // A thin pearl halo just behind the back panel to lift it from the sky.
    const haloMat = new MeshBasicMaterial({
      color: 0xfff3ff,
      transparent: true,
      opacity: 0.22,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.basicMaterials.push(haloMat);
    const haloGeom = new ShapeGeometry(createRoundedShape(outerW + 0.22, outerH + 0.22, 0.7), 16);
    this.geometries.push(haloGeom);
    const halo = new Mesh(haloGeom, haloMat);
    halo.position.set(0, centerY, backZ - 0.03);
    this.group.add(halo);

    // ── Inside floor ─────────────────────────────────────────────────────
    this.floorTexture = createFloorTexture();
    const floorMat = new MeshPhysicalMaterial({
      map: this.floorTexture,
      color: 0xf9b9d8,
      roughness: 0.2,
      metalness: 0.02,
      clearcoat: 0.92,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.05,
      transparent: true,
      opacity: 0.97,
    });
    this.glassMaterials.push(floorMat);
    const floorGeom = new PlaneGeometry(innerW + 0.06, innerD + 0.06);
    this.geometries.push(floorGeom);
    const floor = new Mesh(floorGeom, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, bottom + 0.002, 0);
    floor.receiveShadow = true;
    floor.renderOrder = 1;
    this.group.add(floor);

    // ── Base plinth ───────────────────────────────────────────────────────
    const baseShape = createRoundedShape(outerW + 0.12, outerD + 0.16, 0.46);
    const baseGeom = new ExtrudeGeometry(baseShape, {
      depth: 0.3,
      bevelEnabled: true,
      bevelSegments: 4,
      steps: 1,
      bevelSize: 0.045,
      bevelThickness: 0.04,
      curveSegments: 20,
    });
    baseGeom.rotateX(-Math.PI / 2);
    baseGeom.center();
    this.geometries.push(baseGeom);
    const baseMat = new MeshPhysicalMaterial({
      color: 0xdcc8ff,
      roughness: 0.07,
      metalness: 0.03,
      transmission: 0.58,
      thickness: 0.5,
      ior: 1.42,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.6,
      transparent: true,
      opacity: 0.78,
      emissive: new Color('#ffdff7'),
      emissiveIntensity: 0.03,
    });
    this.glassMaterials.push(baseMat);
    const base = new Mesh(baseGeom, baseMat);
    base.position.set(0, bottom - 0.17, 0);
    base.castShadow = false;
    base.receiveShadow = true;
    this.group.add(base);
    this.baseMesh = base;

    const trimPts = roundedRectPoints(outerW / 2 + 0.085, outerD / 2 + 0.105, 0.46, 0, 6);
    const trimCurve = new CatmullRomCurve3(trimPts, true, 'centripetal', 0.5);
    const trimGeom = new TubeGeometry(trimCurve, 200, 0.018, 6, true);
    this.geometries.push(trimGeom);
    const trimMat = new MeshPhysicalMaterial({
      color: 0xffdff1,
      roughness: 0.04,
      metalness: 0.32,
      clearcoat: 1,
      envMapIntensity: 2.1,
      transparent: true,
      opacity: 0.72,
    });
    this.glassMaterials.push(trimMat);
    const trim = new Mesh(trimGeom, trimMat);
    trim.position.y = bottom - 0.01;
    this.group.add(trim);

    // ── Glass edge frame ─────────────────────────────────────────────────
    const frameMat = new MeshPhysicalMaterial({
      color: 0xd9ecff,
      roughness: 0.035,
      metalness: 0.02,
      transmission: 0.72,
      thickness: 0.38,
      ior: 1.46,
      clearcoat: 1,
      clearcoatRoughness: 0.025,
      envMapIntensity: 2.15,
      transparent: false,
      opacity: 1,
      emissive: new Color('#dfefff'),
      emissiveIntensity: 0.012,
    });
    this.glassMaterials.push(frameMat);

    const topPts = roundedRectPoints(outerW / 2, outerD / 2, 0.56, 0, 8);
    const topCurve = new CatmullRomCurve3(topPts, true, 'centripetal', 0.4);
    const topGeom = new TubeGeometry(topCurve, 240, 0.044, 10, true);
    this.geometries.push(topGeom);
    const topRim = new Mesh(topGeom, frameMat);
    topRim.position.y = rim + 0.02;
    topRim.castShadow = false;
    this.group.add(topRim);

    const bottomPts = roundedRectPoints(outerW / 2, outerD / 2, 0.56, 0, 8);
    const bottomCurve = new CatmullRomCurve3(bottomPts, true, 'centripetal', 0.4);
    const bottomGeom = new TubeGeometry(bottomCurve, 240, 0.035, 8, true);
    this.geometries.push(bottomGeom);
    const bottomRim = new Mesh(bottomGeom, frameMat);
    bottomRim.position.y = bottom + 0.005;
    this.group.add(bottomRim);

    // Corner posts connect rim and base. They are placed on the rounded
    // corner arcs so the silhouette reads as one continuous glass shell.
    const postMat = new MeshBasicMaterial({
      color: 0xf3fbff,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      toneMapped: false,
    });
    this.basicMaterials.push(postMat);
    const cornerR = 0.56;
    const cornerAngle = Math.PI / 4;
    const posts = [
      [outerW / 2 - cornerR + Math.cos(cornerAngle) * cornerR, outerD / 2 - cornerR + Math.sin(cornerAngle) * cornerR],
      [-(outerW / 2 - cornerR) - Math.cos(cornerAngle) * cornerR, outerD / 2 - cornerR + Math.sin(cornerAngle) * cornerR],
      [-(outerW / 2 - cornerR) - Math.cos(cornerAngle) * cornerR, -(outerD / 2 - cornerR) - Math.sin(cornerAngle) * cornerR],
      [outerW / 2 - cornerR + Math.cos(cornerAngle) * cornerR, -(outerD / 2 - cornerR) - Math.sin(cornerAngle) * cornerR],
    ];
    for (const [x, z] of posts) {
      const curve = new LineCurve3(
        new Vector3(x, bottom + 0.02, z),
        new Vector3(x, rim + 0.02, z),
      );
      const geom = new TubeGeometry(curve, 2, 0.018, 6, false);
      this.geometries.push(geom);
      const post = new Mesh(geom, postMat);
      this.group.add(post);
    }

    // Inner light catcher along the top lip.
    const glintMat = new MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.basicMaterials.push(glintMat);
    const glintPts = roundedRectPoints(outerW / 2 - 0.1, outerD / 2 - 0.07, 0.44, 0, 8);
    const glintCurve = new CatmullRomCurve3(glintPts, true, 'centripetal', 0.4);
    const glintGeom = new TubeGeometry(glintCurve, 200, 0.012, 5, true);
    this.geometries.push(glintGeom);
    const glint = new Mesh(glintGeom, glintMat);
    glint.position.y = rim + 0.075;
    this.group.add(glint);

    // ── Front glass pane (screen-space rounded-rect SDF shader) ───────────
    this.frontUniforms = {
      uTime: { value: 0 },
      uDanger: { value: 0 },
      uSize: { value: new Vector2(outerW, outerH) },
    };
    this.frontMaterial = new ShaderMaterial({
      uniforms: this.frontUniforms,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv;
        uniform vec2 uSize;
        uniform float uTime;
        uniform float uDanger;

        float roundedRectSDF(vec2 p, vec2 halfSize, float radius) {
          vec2 q = abs(p) - halfSize + radius;
          return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
        }

        void main() {
          vec2 p = (vUv - 0.5) * uSize;
          vec2 halfSize = uSize * 0.5;
          float d = roundedRectSDF(p, halfSize - 0.02, 0.6);
          float mask = smoothstep(0.7, -0.2, d);
          if (mask < 0.01) discard;

          // A soft, candy-glass pane: mostly transparent, with restrained
          // diagonal reflections and a bright rounded border.
          float edge = smoothstep(-0.16, 0.0, d) * smoothstep(0.08, -0.02, d);
          float innerEdge = smoothstep(-0.55, -0.28, d) * smoothstep(-0.08, -0.22, d);

          float diag = sin((p.x * 0.42 + p.y) * 0.72 + uTime * 0.01);
          float streak = smoothstep(0.84, 0.995, diag) * 0.05;
          float streak2 = smoothstep(0.62, 0.99, sin((p.x * 0.2 - p.y * 1.15) * 0.48 - 1.3)) * 0.018;
          float sideGlow = smoothstep(halfSize.x * 0.62, halfSize.x, abs(p.x)) * 0.03;

          vec3 glassTint = mix(vec3(0.82, 0.92, 1.0), vec3(1.0, 0.85, 0.95), vUv.y);
          vec3 col = glassTint * (0.012 + streak + streak2);
          col += vec3(1.0, 0.96, 1.0) * edge * 0.36;
          col += vec3(0.86, 0.95, 1.0) * innerEdge * 0.045;
          col = mix(col, vec3(1.0, 0.58, 0.62), uDanger * 0.25);

          float alpha = mask * (0.016 + streak + streak2 + sideGlow + edge * 0.55 + innerEdge * 0.1);
          alpha += uDanger * mask * 0.012;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.46));
        }
      `,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    });
    const frontGeom = new PlaneGeometry(outerW, outerH);
    this.geometries.push(frontGeom);
    const front = new Mesh(frontGeom, this.frontMaterial);
    front.position.set(0, centerY, frontZ + 0.035);
    front.renderOrder = 8;
    this.group.add(front);

    // Vertical side glass hints. They catch the studio highlight and make
    // the tank read as a volume even on a flat phone screen.
    const sideMat = new MeshBasicMaterial({
      color: 0xffefff,
      transparent: true,
      opacity: 0.06,
      blending: AdditiveBlending,
      side: DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.basicMaterials.push(sideMat);
    const sideGeom = new PlaneGeometry(innerD + 0.1, innerH * 0.88);
    this.geometries.push(sideGeom);
    for (const x of [-innerW / 2 - 0.02, innerW / 2 + 0.02]) {
      const side = new Mesh(sideGeom, sideMat);
      side.rotation.y = Math.PI / 2;
      side.position.set(x, centerY, 0);
      side.renderOrder = 7;
      this.group.add(side);
    }

    // ── Danger line & warming zone ────────────────────────────────────────
    const glowMat = new MeshBasicMaterial({
      map: assets.getDangerTexture(),
      transparent: true,
      opacity: 0.3,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      color: new Color('#ff9c88'),
    });
    this.basicMaterials.push(glowMat);
    this.dangerGlowMaterial = glowMat;
    const glowGeom = new PlaneGeometry(innerW * 0.98, 0.5);
    this.geometries.push(glowGeom);
    const dangerGlow = new Mesh(glowGeom, glowMat);
    dangerGlow.position.set(0, dangerY, frontZ + 0.045);
    dangerGlow.renderOrder = 29;
    this.group.add(dangerGlow);

    const ribbonMat = new MeshBasicMaterial({
      map: assets.getDangerTexture(),
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      toneMapped: false,
      color: new Color('#d94a6d'),
    });
    this.basicMaterials.push(ribbonMat);
    this.dangerMaterial = ribbonMat;
    const ribbonGeom = new PlaneGeometry(innerW * 0.98, 0.34);
    this.geometries.push(ribbonGeom);
    this.ribbon = new Mesh(ribbonGeom, ribbonMat);
    this.ribbon.position.set(0, dangerY, frontZ + 0.055);
    this.ribbon.renderOrder = 30;
    this.group.add(this.ribbon);

    this.dangerZoneTexture = createDangerZoneTexture();
    const zoneMat = new MeshBasicMaterial({
      map: this.dangerZoneTexture,
      transparent: true,
      opacity: 0,
      color: new Color('#ff6f6c'),
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    });
    this.basicMaterials.push(zoneMat);
    this.dangerZoneMaterial = zoneMat;
    const zoneGeom = new PlaneGeometry(innerW * 0.98, 2.0);
    this.geometries.push(zoneGeom);
    this.dangerZone = new Mesh(zoneGeom, zoneMat);
    this.dangerZone.position.set(0, dangerY + 1.0, backZ + 0.035);
    this.dangerZone.renderOrder = 2;
    this.group.add(this.dangerZone);

    // ── Etched branding on the front glass ───────────────────────────────
    this.logoTexture = createEtchedLogo();
    const logoMat = new MeshBasicMaterial({
      map: this.logoTexture,
      transparent: true,
      opacity: 0.28,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      color: 0xffffff,
    });
    this.basicMaterials.push(logoMat);
    const logoGeom = new PlaneGeometry(1.9, 0.475);
    this.geometries.push(logoGeom);
    const logo = new Mesh(logoGeom, logoMat);
    logo.position.set(0, bottom + 0.72, frontZ + 0.045);
    logo.renderOrder = 31;
    this.group.add(logo);

    // A delicate little star glint at the top left of the glass.
    const sparkleMat = new MeshBasicMaterial({
      map: assets.textures.getSparkleTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.basicMaterials.push(sparkleMat);
    const sparkleGeom = new PlaneGeometry(0.64, 0.64);
    this.geometries.push(sparkleGeom);
    const sparkle = new Mesh(sparkleGeom, sparkleMat);
    sparkle.position.set(-outerW / 2 + 0.34, centerY + outerH / 2 - 0.33, frontZ + 0.06);
    sparkle.renderOrder = 32;
    this.group.add(sparkle);

    this.group.position.z = 0;
  }

  private baseMesh: Mesh | null = null;

  setDanger(level: number): void {
    this.targetDanger = Math.min(1, Math.max(0, level));
  }

  update(dt: number, elapsed: number, dangerLevel: number): void {
    this.targetDanger = dangerLevel;
    this.dangerLevel += (this.targetDanger - this.dangerLevel) * Math.min(1, dt * 7);

    this.frontUniforms.uTime.value = elapsed;
    this.frontUniforms.uDanger.value = this.dangerLevel;

    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 4.3);
    this.dangerMaterial.opacity = 0.72 + this.dangerLevel * (0.22 + pulse * 0.08);
    this.dangerMaterial.color.copy(this.dangerBase).lerp(this.dangerHot, this.dangerLevel);
    this.dangerGlowMaterial.opacity = 0.24 + this.dangerLevel * (0.28 + pulse * 0.18);
    this.dangerGlowMaterial.color.copy(this.dangerGlowBase).lerp(this.dangerGlowHot, this.dangerLevel);
    this.dangerZoneMaterial.opacity = this.dangerLevel * (0.13 + pulse * 0.1);
    this.ribbon.position.y = GAME_CONFIG.container.dangerY + Math.sin(elapsed * 1.4) * 0.004;

    if (this.baseMesh) {
      const mat = this.baseMesh.material as MeshPhysicalMaterial;
      mat.emissiveIntensity = 0.05 + this.dangerLevel * 0.05;
    }
  }

  get groupBottom(): number {
    return GAME_CONFIG.container.bottomY;
  }

  dispose(): void {
    this.backTexture.dispose();
    this.floorTexture.dispose();
    this.dangerZoneTexture.dispose();
    this.logoTexture.dispose();
    this.frontMaterial.dispose();
    this.backMaterial.dispose();
    this.shadowMaterial.dispose();
    for (const mat of this.glassMaterials) mat.dispose();
    for (const mat of this.basicMaterials) mat.dispose();
    for (const geom of this.geometries) geom.dispose();
    this.glassMaterials.length = 0;
    this.basicMaterials.length = 0;
    this.geometries.length = 0;
    this.group.clear();
  }
}
