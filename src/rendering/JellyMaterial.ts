import {
  Color,
  DoubleSide,
  MeshPhysicalMaterial,
  SpriteMaterial,
  Texture,
  Vector2,
} from 'three';
import type { JellyLevel } from '../config/levels';
import { JellyGeometryLibrary } from './JellyGeometry';
import { JellyTextures } from './JellyTextures';

const VERTEX_PARS = /* glsl */ `
uniform float uJellyTime;

float jbNoise(vec3 p) {
  return sin(p.x * 3.7 + p.y * 2.9 + p.z * 4.3) * 0.5 +
         sin(p.x * 7.1 - p.y * 5.3 + p.z * 2.2) * 0.28 +
         sin(p.y * 8.4 + p.z * 6.7) * 0.22;
}
`;

const VERTEX_WOBBLE = /* glsl */ `
#include <begin_vertex>
{
  float jbSeed = dot(modelMatrix[3].xyz, vec3(3.17, 5.31, 2.79));
  float jbWave =
    sin(uJellyTime * 1.65 + jbSeed + position.y * 4.2 + position.x * 2.7) * 0.0085 +
    sin(uJellyTime * 1.08 + jbSeed * 1.7 + position.z * 5.1 - position.y * 2.1) * 0.0055 +
    jbNoise(position * 2.6 + jbSeed * 0.31) * 0.006;
  transformed += normalize(objectNormal) * jbWave;
}
`;

const FRAGMENT_PARS = /* glsl */ `
uniform vec3 uJellyColor;
uniform vec3 uJellyGlow;
uniform float uJellyRainbow;
uniform float uJellyTime;
uniform float uJellyMode;

vec3 jbRainbowTint(float t) {
  return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
}
`;

const FRAGMENT_GLOW = /* glsl */ `
#include <emissivemap_fragment>
{
  vec3 jbViewDir = normalize(vViewPosition);
  float jbFacing = saturate(dot(normal, jbViewDir));
  float jbRim = pow(1.0 - jbFacing, 2.35);
  float jbRimTight = pow(1.0 - jbFacing, 5.0);

  // Faux subsurface scattering: warm, candy-like light bleeding through thin edges.
  vec3 jbScatterDir = normalize(vec3(-0.38, 0.72, 0.58));
  float jbScatter = pow(saturate(dot(normal, jbScatterDir)), 1.7);
  vec3 jbScatterLight = uJellyColor * (0.028 + jbScatter * 0.055);

  // Broad glowing rim, tinted with the jelly's own colour.
  totalEmissiveRadiance += uJellyGlow * (jbRim * 0.11 + jbRimTight * 0.16);
  totalEmissiveRadiance += jbScatterLight;

  // Iridescent rim for the rare candy tiers. Kept tight so it reads as wet gloss,
  // not as a sci-fi hologram.
  if (uJellyRainbow > 0.01) {
    float jbAngle = atan(normal.y, normal.x + 0.0001);
    vec3 jbRainbow = jbRainbowTint(jbAngle * 0.16 + uJellyTime * 0.018);
    totalEmissiveRadiance += jbRainbow * jbRimTight * uJellyRainbow * 0.22;
  }

  // A cool kiss of light on the upper-left side sells the wet candy surface.
  float jbTop = saturate(normal.y * 0.5 + 0.5);
  totalEmissiveRadiance += vec3(0.09, 0.11, 0.14) * pow(jbTop, 5.0) * 0.22;

  // Studio-window glint: a reliable screen-space-ish specular bloom on every
  // jelly. This is the detail that reads as "wet candy" even at a glance.
  float jbWindow = pow(saturate(dot(normal, normalize(vec3(-0.42, 0.7, 0.58)))), 12.0);
  float jbWindowCore = pow(saturate(dot(normal, normalize(vec3(-0.44, 0.73, 0.52)))), 42.0);
  float jbWindowSoft = pow(saturate(dot(normal, normalize(vec3(-0.4, 0.66, 0.63)))), 4.0);
  totalEmissiveRadiance += vec3(1.0, 0.98, 1.0) * (jbWindow * 0.16 + jbWindowCore * 0.8 + jbWindowSoft * 0.07);
  totalEmissiveRadiance += uJellyColor * pow(saturate(dot(normal, vec3(0.44, -0.32, 0.84))), 7.0) * 0.04;
}
`;

interface JellyUniforms {
  uJellyTime: { value: number };
  uJellyColor: { value: Color };
  uJellyGlow: { value: Color };
  uJellyRainbow: { value: number };
  uJellyMode: { value: number };
}

function applyJellyShader(
  material: MeshPhysicalMaterial,
  level: JellyLevel,
  uniformsRef: JellyUniforms,
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uJellyTime = uniformsRef.uJellyTime;
    shader.uniforms.uJellyColor = uniformsRef.uJellyColor;
    shader.uniforms.uJellyGlow = uniformsRef.uJellyGlow;
    shader.uniforms.uJellyRainbow = uniformsRef.uJellyRainbow;
    shader.uniforms.uJellyMode = uniformsRef.uJellyMode;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', VERTEX_WOBBLE);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <emissivemap_fragment>', FRAGMENT_GLOW)
      .replace(
        '#include <lights_physical_fragment>',
        /* glsl */ `
        if (uJellyMode > 0.5 && uJellyMode < 1.5) {
          // The rainbow tier: visible spectral ribbons that survive the hot
          // studio key light and the candy's own transmission.
          float jbBand = atan(normal.y, normal.x + 0.0001) * 0.15915;
          vec3 jbSpectrum = jbRainbowTint(jbBand * 0.9 + normal.z * 0.22 + 0.12 + uJellyTime * 0.012);
          float jbFres = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, jbSpectrum, 0.7);
          totalEmissiveRadiance += jbSpectrum * (0.11 + jbFres * 0.18);
        } else if (uJellyMode > 1.5 && uJellyMode < 2.5) {
          // Pearl: warm-cream to cool-aqua sheen, plus a milk-soft core.
          float jbPearl = dot(normal, normalize(vec3(-0.32, 0.45, 0.82))) * 0.5 + 0.5;
          vec3 jbPearlTint = mix(vec3(1.0, 0.76, 0.84), vec3(0.72, 0.9, 1.0), jbPearl);
          float jbPearlEdge = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.2);
          diffuseColor.rgb = mix(diffuseColor.rgb, jbPearlTint, 0.42);
          totalEmissiveRadiance += jbPearlTint * (0.075 + jbPearlEdge * 0.16);
        } else if (uJellyMode > 2.5) {
          float jbCosmic = dot(normal, normalize(vec3(0.55, 0.25, 0.8))) * 0.5 + 0.5;
          vec3 jbCosmicTint = mix(vec3(1.0, 0.72, 0.46), vec3(0.78, 0.7, 1.0), jbCosmic);
          diffuseColor.rgb = mix(diffuseColor.rgb, jbCosmicTint, 0.45);
          totalEmissiveRadiance += jbCosmicTint * 0.09;
        }
        #include <lights_physical_fragment>
        `,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        {
          float jbShade = saturate(normal.y * 0.5 + 0.5);
          outgoingLight *= mix(0.82, 1.035, smoothstep(0.0, 0.92, jbShade));
          outgoingLight += uJellyColor * 0.012 * pow(jbShade, 2.0);
        }
        #include <opaque_fragment>
        `,
      );
  };
  material.customProgramCacheKey = () => `jelly-v9-${level.special ?? 'classic'}`;
}

export class JellyAssetLibrary {
  readonly textures: JellyTextures;
  readonly geometries: JellyGeometryLibrary;
  private materials = new Map<number, MeshPhysicalMaterial>();
  private previewMaterials = new Map<number, MeshPhysicalMaterial>();
  private labelMaterials = new Map<number, SpriteMaterial>();
  private uniforms = new Map<number, JellyUniforms>();

  constructor(maxAnisotropy = 1) {
    this.textures = new JellyTextures(maxAnisotropy);
    this.geometries = new JellyGeometryLibrary();
  }

  getMaterial(level: JellyLevel): MeshPhysicalMaterial {
    const existing = this.materials.get(level.value);
    if (existing) return existing;

    const map = this.textures.getSurface(level);
    const normalMap = this.textures.getNormalMap();
    const roughnessMap = this.textures.getRoughnessMap();
    const useIridescence = level.rainbow > 0.25;
    const isRainbow = level.special === 'rainbow';
    const isPearl = level.special === 'pearl' || level.special === 'cosmic';
    const material = new MeshPhysicalMaterial({
      name: `jelly-${level.value}`,
      color: isPearl ? 0xffd7c9 : 0xffffff,
      map,
      normalMap,
      normalScale: new Vector2(0.05, 0.05),
      roughnessMap,
      roughness: level.special ? 0.075 : 0.115,
      metalness: 0,
      // The rare tiers need their painted rainbow / pearl maps to survive the
      // bright studio light, so they transmit a little less than the candies.
      transmission: isRainbow ? 0.12 : isPearl ? 0.28 : 0.52,
      thickness: isPearl ? 1.15 : isRainbow ? 0.55 : 0.82,
      ior: 1.44,
      attenuationColor: new Color(level.color),
      attenuationDistance: isRainbow ? 2.8 : isPearl ? 2.0 : 0.42,
      clearcoat: isRainbow || isPearl ? 0.7 : 1,
      clearcoatRoughness: level.special ? 0.025 : 0.035,
      envMapIntensity: isRainbow ? 0.9 : isPearl ? 1.02 : 1.35,
      specularIntensity: 1,
      specularColor: new Color('#ffffff'),
      sheen: isPearl ? 0.55 : 0.12,
      sheenColor: new Color(level.pale),
      sheenRoughness: 0.38,
      iridescence: useIridescence ? 1 : 0,
      iridescenceIOR: 1.6,
      emissive: new Color(level.special ? '#ffffff' : level.glow),
      emissiveMap: useIridescence ? map : null,
      emissiveIntensity: isRainbow ? 0.34 : isPearl ? 0.24 : level.special ? 0.045 : 0.022,
      transparent: false,
      toneMapped: true,
    });
    material.iridescenceThicknessMinimum = 100;
    material.iridescenceThicknessMaximum = 580;

    const uniforms: JellyUniforms = {
      uJellyTime: { value: 0 },
      uJellyColor: { value: new Color(level.color) },
      uJellyGlow: { value: new Color(level.glow) },
      uJellyRainbow: { value: level.rainbow },
      uJellyMode: {
        value:
          level.special === 'rainbow' ? 1 : level.special === 'pearl' ? 2 : level.special === 'cosmic' ? 3 : 0,
      },
    };
    applyJellyShader(material, level, uniforms);
    this.uniforms.set(level.value, uniforms);
    this.materials.set(level.value, material);
    return material;
  }

  getPreviewMaterial(level: JellyLevel): MeshPhysicalMaterial {
    const existing = this.previewMaterials.get(level.value);
    if (existing) return existing;

    const normalMap = this.textures.getNormalMap();
    const material = new MeshPhysicalMaterial({
      name: `jelly-preview-${level.value}`,
      color: new Color(level.color),
      map: this.textures.getSurface(level),
      normalMap,
      normalScale: new Vector2(0.07, 0.07),
      roughness: 0.16,
      metalness: 0,
      transmission: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.5,
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
      emissive: new Color(level.glow),
      emissiveIntensity: 0.16,
      side: DoubleSide,
      toneMapped: true,
    });
    this.previewMaterials.set(level.value, material);
    return material;
  }

  getLabelMaterial(level: JellyLevel): SpriteMaterial {
    const existing = this.labelMaterials.get(level.value);
    if (existing) return existing;
    const material = new SpriteMaterial({
      map: this.textures.getLabel(level),
      transparent: true,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
      color: 0xffffff,
      alphaTest: 0.02,
      sizeAttenuation: true,
    });
    this.labelMaterials.set(level.value, material);
    return material;
  }

  getLabelTexture(level: JellyLevel): Texture {
    return this.textures.getLabel(level);
  }

  getParticleTexture(): Texture {
    return this.textures.getParticleTexture();
  }

  getGlowTexture(): Texture {
    return this.textures.getGlowTexture();
  }

  getRingTexture(): Texture {
    return this.textures.getRingTexture();
  }

  getBokehTexture(): Texture {
    return this.textures.getBokehTexture();
  }

  getDangerTexture(): Texture {
    return this.textures.getDangerRibbon();
  }

  getArrowTexture(): Texture {
    return this.textures.getArrowTexture();
  }

  updateTime(time: number): void {
    for (const uniforms of this.uniforms.values()) {
      uniforms.uJellyTime.value = time;
    }
  }

  /** Called by the quality manager to trade transmission quality for frame rate. */
  setTransmissionScale(scale: number): void {
    for (const material of this.materials.values()) {
      const base = material.userData.baseTransmission ?? material.transmission;
      if (material.userData.baseTransmission === undefined) {
        material.userData.baseTransmission = base;
      }
      material.transmission = base * scale;
    }
  }

  dispose(): void {
    for (const material of this.materials.values()) material.dispose();
    for (const material of this.previewMaterials.values()) material.dispose();
    for (const material of this.labelMaterials.values()) material.dispose();
    this.materials.clear();
    this.previewMaterials.clear();
    this.labelMaterials.clear();
    this.geometries.dispose();
    this.textures.dispose();
  }
}
