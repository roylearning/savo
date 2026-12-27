import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

import type { ResolvedTheme } from '../utils/theme';
import {
  createMoncySpherePhysics,
  type MoncySphereInit,
  type MoncySpherePhysicsInstance,
  type MoncyViewportBounds,
} from './moncySpherePhysics';
import {
  createAccentOrbTexture,
  createPlatformSphereMaps,
  type AccentOrbVariant,
  type SphereLogoPlatform,
} from './platformSpheresTextures';
import {
  computeAnchorWorldFromRect,
  computeViewportWorldMetrics,
  type Vec3,
} from './sphereFieldPhysics';

interface PlatformSpheresSceneProps {
  reduceMotion: boolean;
  isAnalyzing?: boolean;
  theme?: ResolvedTheme;
  compact?: boolean;
  anchorRef?: RefObject<HTMLDivElement | null>;
}

interface SphereBlueprint {
  id: string;
  platform: SphereLogoPlatform | null;
  orbVariant?: AccentOrbVariant;
  radius: number;
  restOffset: [number, number, number];
  basePitch: number;
  baseYaw: number;
  desktopOnly?: boolean;
}

/**
 * Full-viewport physics-driven 3D social platform sphere ecosystem powered by Rapier3D.
 *
 * Features all 11 requested platform emblems (YouTube, Instagram, TikTok, Facebook, X,
 * Vimeo, Twitch, Reddit, Dailymotion, SoundCloud, Spotify) paired with glossy iridescent
 * and smoked-titanium accent orbs.
 *
 * Desktop: 20 spheres (11 unique platform spheres + 9 accent orbs).
 * Mobile (compact): 14 spheres (11 unique platform spheres + 3 accent orbs).
 */
const SPHERE_BLUEPRINTS: SphereBlueprint[] = [
  // ── 11 Unique Platform Emblem Spheres ──
  {
    id: 'yt-flagship',
    platform: 'youtube',
    radius: 0.56,
    restOffset: [-0.22, 0.34, 0.66],
    basePitch: -0.04,
    baseYaw: 0.08,
  },
  {
    id: 'ig-flagship',
    platform: 'instagram',
    radius: 0.52,
    restOffset: [0.68, 0.54, 0.44],
    basePitch: 0.04,
    baseYaw: -0.14,
  },
  {
    id: 'tt-flagship',
    platform: 'tiktok',
    radius: 0.5,
    restOffset: [0.44, -0.36, 0.56],
    basePitch: 0.06,
    baseYaw: -0.08,
  },
  {
    id: 'fb-flagship',
    platform: 'facebook',
    radius: 0.49,
    restOffset: [-0.46, -0.44, 0.46],
    basePitch: 0.03,
    baseYaw: 0.14,
  },
  {
    id: 'x-flagship',
    platform: 'x',
    radius: 0.47,
    restOffset: [-1.06, 0.12, 0.24],
    basePitch: 0.04,
    baseYaw: 0.18,
  },
  {
    id: 'vm-flagship',
    platform: 'vimeo',
    radius: 0.48,
    restOffset: [1.24, -0.02, 0.16],
    basePitch: -0.04,
    baseYaw: -0.2,
  },
  {
    id: 'tw-flagship',
    platform: 'twitch',
    radius: 0.46,
    restOffset: [-0.94, -0.82, 0.14],
    basePitch: 0.06,
    baseYaw: 0.12,
  },
  {
    id: 'rd-flagship',
    platform: 'reddit',
    radius: 0.46,
    restOffset: [1.08, 0.96, 0.06],
    basePitch: -0.05,
    baseYaw: -0.16,
  },
  {
    id: 'sp-flagship',
    platform: 'spotify',
    radius: 0.48,
    restOffset: [0.06, 1.06, 0.18],
    basePitch: -0.03,
    baseYaw: 0.06,
  },
  {
    id: 'sc-flagship',
    platform: 'soundcloud',
    radius: 0.45,
    restOffset: [0.92, -0.92, 0.14],
    basePitch: 0.05,
    baseYaw: -0.14,
  },
  {
    id: 'dm-flagship',
    platform: 'dailymotion',
    radius: 0.44,
    restOffset: [-0.08, -1.04, 0.1],
    basePitch: 0.04,
    baseYaw: 0.04,
  },

  // ── 3 Core Sculptural Accent Orbs (Visible on Desktop & Mobile) ──
  {
    id: 'orb-cyan-1',
    platform: null,
    orbVariant: 'cyan-pearl',
    radius: 0.27,
    restOffset: [-0.84, 0.98, 0.16],
    basePitch: 0,
    baseYaw: 0,
  },
  {
    id: 'orb-titanium-1',
    platform: null,
    orbVariant: 'smoked-titanium',
    radius: 0.3,
    restOffset: [0.4, 0.16, -0.28],
    basePitch: 0,
    baseYaw: 0,
  },
  {
    id: 'orb-rose-1',
    platform: null,
    orbVariant: 'rose-aurora',
    radius: 0.25,
    restOffset: [-1.52, -0.34, -0.16],
    basePitch: 0,
    baseYaw: 0,
  },

  // ── 6 Additional Depth & Atmospheric Accent Orbs (Desktop only) ──
  {
    id: 'orb-violet-1',
    platform: null,
    orbVariant: 'violet-prism',
    radius: 0.29,
    restOffset: [1.66, 0.48, -0.22],
    basePitch: 0,
    baseYaw: 0,
    desktopOnly: true,
  },
  {
    id: 'orb-cyan-2',
    platform: null,
    orbVariant: 'cyan-pearl',
    radius: 0.31,
    restOffset: [1.64, -0.62, -0.34],
    basePitch: 0,
    baseYaw: 0,
    desktopOnly: true,
  },
  {
    id: 'orb-titanium-2',
    platform: null,
    orbVariant: 'smoked-titanium',
    radius: 0.25,
    restOffset: [-1.48, 0.58, -0.32],
    basePitch: 0,
    baseYaw: 0,
    desktopOnly: true,
  },
  {
    id: 'orb-rose-2',
    platform: null,
    orbVariant: 'rose-aurora',
    radius: 0.26,
    restOffset: [0.28, 1.48, -0.36],
    basePitch: 0,
    baseYaw: 0,
    desktopOnly: true,
  },
  {
    id: 'orb-violet-2',
    platform: null,
    orbVariant: 'violet-prism',
    radius: 0.22,
    restOffset: [-0.62, 1.44, -0.44],
    basePitch: 0,
    baseYaw: 0,
    desktopOnly: true,
  },
  {
    id: 'orb-cyan-3',
    platform: null,
    orbVariant: 'cyan-pearl',
    radius: 0.27,
    restOffset: [0.38, -1.44, -0.36],
    basePitch: 0,
    baseYaw: 0,
    desktopOnly: true,
  },
];

// Pre-allocated raycasting & quaternion math helpers (zero GC in hot loops)
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _planeNormal = new THREE.Vector3(0, 0, 1);
const _pointerPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const _hitPoint = new THREE.Vector3();
const _currQuat = new THREE.Quaternion();
const _targetQuat = new THREE.Quaternion();
const _targetEuler = new THREE.Euler();

const TOTAL_UNIQUE_LOGOS = SPHERE_BLUEPRINTS.filter((bp) => bp.platform !== null).length;

/**
 * Full-viewport fixed WebGL 3D proximity-repulsion sphere ecosystem portaled to document.body.
 *
 * - Strictly pointer-events: none so every input, button, link, navbar control, theme toggle,
 *   and mobile scroll works natively with zero blocking overlays.
 * - Passive window pointer/touch listeners move an invisible kinematic Rapier3D collider plus
 *   a smooth radial proximity force-field through the cluster on hover (no click required).
 * - Realistic sphere-to-sphere collisions, tumbling spin, linear/angular damping, soft
 *   viewport bounds containment, and smooth regrouping back to the right-side hero anchor.
 */
export default function PlatformSpheresScene({
  reduceMotion,
  isAnalyzing = false,
  theme = 'dark',
  compact = false,
  anchorRef,
}: PlatformSpheresSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const analyzingRef = useRef(isAnalyzing);
  const reduceMotionRef = useRef(reduceMotion);
  const themeRef = useRef<ResolvedTheme>(theme);
  const anchorRefStable = useRef<RefObject<HTMLDivElement | null> | undefined>(anchorRef);
  const wakeRef = useRef<(() => void) | null>(null);

  const [contextLost, setContextLost] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  useEffect(() => {
    analyzingRef.current = isAnalyzing;
    wakeRef.current?.();
  }, [isAnalyzing]);

  useEffect(() => {
    reduceMotionRef.current = reduceMotion;
    wakeRef.current?.();
  }, [reduceMotion]);

  useEffect(() => {
    themeRef.current = theme;
    wakeRef.current?.();
  }, [theme]);

  useEffect(() => {
    anchorRefStable.current = anchorRef;
  }, [anchorRef]);

  useEffect(() => {
    if (!portalTarget) return;
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const viewW = Math.max(window.innerWidth, 320);
    const viewH = Math.max(window.innerHeight, 320);
    const cameraZ = compact ? 9.6 : 10.6;
    const fovDeg = compact ? 38 : 37;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(fovDeg, viewW / viewH, 0.1, 50);
    camera.position.set(0, 0, cameraZ);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: compact ? 'low-power' : 'high-performance',
      });
    } catch {
      setContextLost(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.88;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, compact ? 1.5 : 2),
    );
    renderer.setSize(viewW, viewH);
    renderer.shadowMap.enabled = false;

    container.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-hidden', 'true');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    const handleLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleRestored);

    // Procedural HDR studio environment reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    // Multi-point warm/cool studio lighting rig
    const hemi = new THREE.HemisphereLight(0xf0f9ff, 0x334155, 0.68);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6e8, 1.32);
    keyLight.position.set(6.5, 6.8, 7.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rimLight.position.set(-7.5, 3.0, -4.5);
    scene.add(rimLight);

    const accentRim = new THREE.DirectionalLight(0x818cf8, 0.7);
    accentRim.position.set(5.2, -5.0, -3.5);
    scene.add(accentRim);

    const cursorLight = new THREE.PointLight(0x7dd3fc, compact ? 0.55 : 1.15, 18);
    cursorLight.position.set(2.5, 1.2, 4.5);
    scene.add(cursorLight);

    let softboxLight: THREE.RectAreaLight | null = null;
    if (!isSoftwareGl && !compact) {
      RectAreaLightUniformsLib.init();
      softboxLight = new THREE.RectAreaLight(0xffffff, 1.75, 7.5, 3.2);
      softboxLight.position.set(-4.5, 5.2, 5.5);
      softboxLight.lookAt(0, 0, 0);
      scene.add(softboxLight);
    }

    const disposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    const segW = compact ? 36 : 56;
    const segH = compact ? 26 : 42;
    const sharedGeo = track(new THREE.SphereGeometry(1, segW, segH));
    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const activeBlueprints = compact
      ? SPHERE_BLUEPRINTS.filter((bp) => !bp.desktopOnly)
      : SPHERE_BLUEPRINTS;

    const orbTextures = new Map<AccentOrbVariant, THREE.CanvasTexture>();
    const orbVariants: AccentOrbVariant[] = [
      'cyan-pearl',
      'rose-aurora',
      'violet-prism',
      'smoked-titanium',
    ];
    for (const variant of orbVariants) {
      orbTextures.set(variant, track(createAccentOrbTexture(variant, maxAniso)));
    }

    const rScale = compact ? 0.49 : 0.78;
    const offsetScale = compact ? 0.52 : 0.84;
    const scaledConfigs: SphereBlueprint[] = activeBlueprints.map((bp) => ({
      ...bp,
      radius: bp.radius * rScale,
      restOffset: [
        bp.restOffset[0] * offsetScale,
        bp.restOffset[1] * offsetScale,
        bp.restOffset[2] * offsetScale,
      ],
    }));

    const restQuats = scaledConfigs.map((cfg) =>
      new THREE.Quaternion().setFromEuler(new THREE.Euler(cfg.basePitch, cfg.baseYaw, 0)),
    );

    const sphereMats: THREE.MeshPhysicalMaterial[] = [];
    const baseEmissiveIntensity: number[] = [];

    const meshes: THREE.Mesh[] = scaledConfigs.map((cfg, idx) => {
      let mat: THREE.MeshPhysicalMaterial;
      if (cfg.platform) {
        const maps = createPlatformSphereMaps(cfg.platform, maxAniso, compact);
        track(maps.map);
        track(maps.bumpMap);
        track(maps.roughnessMap);

        mat = track(
          new THREE.MeshPhysicalMaterial({
            map: maps.map,
            bumpMap: maps.bumpMap,
            bumpScale: 0.032,
            roughnessMap: maps.roughnessMap,
            roughness: 1.0,
            metalness: 0.04,
            emissive: 0x38bdf8,
            emissiveIntensity: 0,
            clearcoat: 1.0,
            clearcoatRoughness: 0.06,
            reflectivity: 0.9,
            iridescence: 0.08,
            iridescenceIOR: 1.3,
            envMapIntensity: 0.65,
          }),
        );
        baseEmissiveIntensity.push(0);
      } else {
        const variant = cfg.orbVariant ?? 'cyan-pearl';
        const tex = orbTextures.get(variant)!;
        if (variant === 'smoked-titanium') {
          mat = track(
            new THREE.MeshPhysicalMaterial({
              map: tex,
              color: 0xcbd5e1,
              emissive: 0x38bdf8,
              emissiveIntensity: 0,
              metalness: 0.78,
              roughness: 0.18,
              clearcoat: 1.0,
              clearcoatRoughness: 0.05,
              reflectivity: 0.95,
              envMapIntensity: 1.18,
            }),
          );
          baseEmissiveIntensity.push(0);
        } else {
          const emissiveHex =
            variant === 'cyan-pearl'
              ? 0x0284c7
              : variant === 'rose-aurora'
                ? 0xdb2777
                : 0x6d28d9;
          mat = track(
            new THREE.MeshPhysicalMaterial({
              map: tex,
              color: 0xffffff,
              emissive: emissiveHex,
              emissiveIntensity: 0.14,
              roughness: 0.07,
              metalness: 0.05,
              clearcoat: 1.0,
              clearcoatRoughness: 0.04,
              iridescence: 0.78,
              iridescenceIOR: 1.36,
              ior: 1.52,
              transmission: isSoftwareGl || compact ? 0 : 0.45,
              thickness: 0.65,
              transparent: true,
              opacity: isSoftwareGl || compact ? 0.86 : 0.94,
              envMapIntensity: 1.15,
            }),
          );
          baseEmissiveIntensity.push(0.14);
        }
      }
      sphereMats.push(mat);

      const mesh = new THREE.Mesh(sharedGeo, mat);
      mesh.scale.setScalar(cfg.radius);
      mesh.userData.sphereIndex = idx;
      mesh.userData.sphereId = cfg.id;
      scene.add(mesh);
      return mesh;
    });

    let metrics = computeViewportWorldMetrics(cameraZ, fovDeg, viewW / viewH);

    const computeBounds = (): MoncyViewportBounds => ({
      minX: -metrics.halfW0 + 0.08,
      maxX: metrics.halfW0 - 0.08,
      minY: -metrics.halfH0 + 0.08,
      maxY: metrics.halfH0 - 0.08,
      minZ: -1.55,
      maxZ: 2.0,
    });

    const computeCurrentAnchor = (): Vec3 => {
      const el = anchorRefStable.current?.current;
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 10 && rect.height > 10) {
          const anchorVec = computeAnchorWorldFromRect(
            rect.left + rect.width * 0.5,
            rect.top + rect.height * 0.5,
            w,
            h,
            metrics,
          );
          if (!compact) {
            anchorVec.x -= 0.42;
          }
          return anchorVec;
        }
      }
      return computeAnchorWorldFromRect(
        compact ? w * 0.5 : w * 0.8,
        compact ? h * 0.6 : h * 0.34,
        w,
        h,
        metrics,
      );
    };

    let anchor: Vec3 = computeCurrentAnchor();
    let bounds: MoncyViewportBounds = computeBounds();

    const buildInitSpecs = (center: Vec3): MoncySphereInit[] =>
      scaledConfigs.map((cfg, i) => ({
        scale: cfg.radius,
        position: [
          center.x + cfg.restOffset[0],
          center.y + cfg.restOffset[1],
          center.z + cfg.restOffset[2],
        ],
        homeOffset: cfg.restOffset,
        rotation: [restQuats[i].x, restQuats[i].y, restQuats[i].z, restQuats[i].w],
      }));

    // Place meshes at initial rest positions immediately while Rapier WASM initializes
    for (let i = 0; i < scaledConfigs.length; i += 1) {
      const cfg = scaledConfigs[i];
      meshes[i].position.set(
        anchor.x + cfg.restOffset[0],
        anchor.y + cfg.restOffset[1],
        anchor.z + cfg.restOffset[2],
      );
      meshes[i].quaternion.copy(restQuats[i]);
    }

    function applyThemeLighting(isLight: boolean) {
      if (isLight) {
        renderer.toneMappingExposure = 0.88;
        hemi.color.setHex(0xffffff);
        hemi.groundColor.setHex(0x64748b);
        hemi.intensity = 0.68;
        keyLight.color.setHex(0xfffaf2);
        keyLight.intensity = 1.24;
        rimLight.color.setHex(0x0284c7);
        rimLight.intensity = 0.98;
        accentRim.color.setHex(0x6366f1);
        accentRim.intensity = 0.5;
        cursorLight.intensity = compact ? 0.35 : 0.72;
        if (softboxLight) softboxLight.intensity = 1.35;
      } else {
        renderer.toneMappingExposure = 0.82;
        hemi.color.setHex(0xdbeafe);
        hemi.groundColor.setHex(0x1e293b);
        hemi.intensity = 0.6;
        keyLight.color.setHex(0xfff2dc);
        keyLight.intensity = 1.32;
        rimLight.color.setHex(0x38bdf8);
        rimLight.intensity = 1.35;
        accentRim.color.setHex(0x818cf8);
        accentRim.intensity = 0.7;
        cursorLight.intensity = compact ? 0.55 : 1.18;
        if (softboxLight) softboxLight.intensity = 1.75;
      }

      for (let i = 0; i < scaledConfigs.length; i += 1) {
        const cfg = scaledConfigs[i];
        const m = sphereMats[i];
        if (cfg.platform) {
          m.color.setHex(isLight ? 0xf1f5f9 : 0xe8edf5);
          m.envMapIntensity = isLight ? 0.58 : 0.66;
          baseEmissiveIntensity[i] = 0;
        } else if (cfg.orbVariant === 'smoked-titanium') {
          m.color.setHex(isLight ? 0x94a3b8 : 0xcbd5e1);
          m.envMapIntensity = isLight ? 1.0 : 1.18;
          baseEmissiveIntensity[i] = 0;
        } else {
          m.envMapIntensity = isLight ? 0.94 : 1.15;
          baseEmissiveIntensity[i] = isLight ? 0.08 : 0.16;
        }
      }
    }

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // ── Passive Proximity Pointer & Touch Tracking (zero click blocking) ──
    let physics: MoncySpherePhysicsInstance | null = null;
    let physicsReady = false;
    let disposed = false;
    let pointerActive = false;
    let pointerWorldX = anchor.x;
    let pointerWorldY = anchor.y;
    let touchParkTimer: number | null = null;
    let lastDebugUpdateTs = 0;
    let currentMaxDisplacement = 0;
    let currentActiveMovingCount = 0;
    let currentAllInBounds = true;

    const clearTouchParkTimer = () => {
      if (touchParkTimer !== null) {
        window.clearTimeout(touchParkTimer);
        touchParkTimer = null;
      }
    };

    const projectClientToPointerWorld = (clientX: number, clientY: number) => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(rect.width || window.innerWidth, 1);
      const h = Math.max(rect.height || window.innerHeight, 1);
      _ndc.set(
        ((clientX - rect.left) / w) * 2 - 1,
        -(((clientY - rect.top) / h) * 2 - 1),
      );
      camera.updateMatrixWorld();
      _pointerPlane.set(_planeNormal, -anchor.z);
      _raycaster.setFromCamera(_ndc, camera);
      if (_raycaster.ray.intersectPlane(_pointerPlane, _hitPoint)) {
        pointerWorldX = _hitPoint.x;
        pointerWorldY = _hitPoint.y;
        pointerActive = true;
        if (physics && !reduceMotionRef.current) {
          physics.setPointerTarget(_hitPoint.x, _hitPoint.y, anchor.z);
        }
      }
    };

    const deactivatePointer = () => {
      pointerActive = false;
      clearTouchParkTimer();
      physics?.parkPointer();
      container.setAttribute('data-pointer-active', 'false');
    };

    const updateDebugAttrs = (force = false) => {
      const now = performance.now();
      if (!force && now - lastDebugUpdateTs < 80) return;
      lastDebugUpdateTs = now;
      container.setAttribute('data-physics-ready', physicsReady ? 'true' : 'false');
      container.setAttribute('data-pointer-active', pointerActive ? 'true' : 'false');
      container.setAttribute('data-max-displacement', currentMaxDisplacement.toFixed(3));
      container.setAttribute('data-active-moving-count', String(currentActiveMovingCount));
      container.setAttribute('data-all-in-bounds', currentAllInBounds ? 'true' : 'false');
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      if (reduceMotionRef.current) return;
      if (e.pointerType === 'touch') return;
      projectClientToPointerWorld(e.clientX, e.clientY);
      container.setAttribute('data-pointer-active', 'true');
      wakeRef.current?.();
    };

    // Passive touch listeners keep vertical page scrolling 100% native on mobile
    const onWindowTouchStart = (e: TouchEvent) => {
      if (reduceMotionRef.current) return;
      clearTouchParkTimer();
      const t = e.touches[0];
      if (!t) return;
      projectClientToPointerWorld(t.clientX, t.clientY);
      container.setAttribute('data-pointer-active', 'true');
      wakeRef.current?.();
    };

    const onWindowTouchMove = (e: TouchEvent) => {
      if (reduceMotionRef.current) return;
      const t = e.touches[0];
      if (!t) return;
      projectClientToPointerWorld(t.clientX, t.clientY);
      container.setAttribute('data-pointer-active', 'true');
      wakeRef.current?.();
    };

    const onWindowTouchEnd = () => {
      clearTouchParkTimer();
      touchParkTimer = window.setTimeout(() => {
        touchParkTimer = null;
        deactivatePointer();
        wakeRef.current?.();
      }, 360);
    };

    const onDocumentMouseLeave = () => {
      deactivatePointer();
      wakeRef.current?.();
    };

    const onWindowBlur = () => {
      deactivatePointer();
      wakeRef.current?.();
    };

    const onResize = () => {
      if (disposed) return;
      const nextW = Math.max(window.innerWidth, 240);
      const nextH = Math.max(window.innerHeight, 240);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      renderer.setSize(nextW, nextH);
      metrics = computeViewportWorldMetrics(cameraZ, fovDeg, nextW / nextH);
      anchor = computeCurrentAnchor();
      bounds = computeBounds();
      physics?.setAnchor(anchor.x, anchor.y, anchor.z);
      physics?.setBounds(bounds);
      if (reduceMotionRef.current) {
        renderFrame(0, 0.016, true);
      }
    };

    const onScroll = () => {
      anchor = computeCurrentAnchor();
      physics?.setAnchor(anchor.x, anchor.y, anchor.z);
      if (reduceMotionRef.current) {
        renderFrame(0, 0.016, true);
      }
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
    window.addEventListener('touchstart', onWindowTouchStart, { passive: true });
    window.addEventListener('touchmove', onWindowTouchMove, { passive: true });
    window.addEventListener('touchend', onWindowTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onWindowTouchEnd, { passive: true });
    document.addEventListener('mouseleave', onDocumentMouseLeave);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });

    let frameId = 0;
    let loopRunning = false;
    let lastTs = performance.now();
    const startTs = lastTs;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        frameId = window.setTimeout(cb, 85);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    }

    function applyStaticLayout() {
      currentMaxDisplacement = 0;
      currentActiveMovingCount = 0;
      currentAllInBounds = true;
      for (let i = 0; i < scaledConfigs.length; i += 1) {
        const cfg = scaledConfigs[i];
        const m = meshes[i];
        m.position.set(
          anchor.x + cfg.restOffset[0],
          anchor.y + cfg.restOffset[1],
          anchor.z + cfg.restOffset[2],
        );
        m.quaternion.copy(restQuats[i]);
        m.scale.setScalar(cfg.radius);
        sphereMats[i].emissiveIntensity = baseEmissiveIntensity[i];
      }
    }

    function renderFrame(elapsedSec: number, dt: number, isStatic: boolean) {
      applyThemeLighting(themeRef.current === 'light');
      anchor = computeCurrentAnchor();

      if (isStatic || !physics || !physicsReady) {
        if (isStatic && physics) {
          physics.parkPointer();
          pointerActive = false;
          physics.resetBodies(buildInitSpecs(anchor));
        }
        applyStaticLayout();
        cursorLight.position.set(anchor.x + 1.2, anchor.y + 1.0, 4.5);
        renderer.render(scene, camera);
        updateDebugAttrs(true);
        return;
      }

      // Subtle living breathing shift around hero anchor when idle
      const breathX = Math.sin(elapsedSec * 0.55) * 0.04;
      const breathY = Math.cos(elapsedSec * 0.48) * 0.05;
      physics.setAnchor(anchor.x + breathX, anchor.y + breathY, anchor.z);
      physics.setBounds(bounds);

      const impulseScale = analyzingRef.current ? 1.35 : 1.0;
      physics.step(dt, impulseScale);

      let maxDisp = 0;
      let movingCount = 0;
      let allInBounds = true;

      for (let i = 0; i < scaledConfigs.length; i += 1) {
        const cfg = scaledConfigs[i];
        const state = physics.getBodyState(i);
        const vel = physics.getBodyVelocity(i);
        if (!state) continue;

        const { translation: pos, rotation: rot } = state;
        const m = meshes[i];
        m.position.set(pos.x, pos.y, pos.z);
        m.scale.setScalar(cfg.radius);

        // Compute displacement from initial home offset around hero anchor
        const homeX = anchor.x + cfg.restOffset[0];
        const homeY = anchor.y + cfg.restOffset[1];
        const homeZ = anchor.z + cfg.restOffset[2];
        const disp = Math.hypot(pos.x - homeX, pos.y - homeY, (pos.z - homeZ) * 0.4);
        if (disp > maxDisp) maxDisp = disp;

        const linSpeed = vel ? Math.hypot(vel.linvel.x, vel.linvel.y, vel.linvel.z) : 0;
        const angSpeed = vel ? Math.hypot(vel.angvel.x, vel.angvel.y, vel.angvel.z) : 0;
        if (linSpeed > 0.16) movingCount += 1;

        const tol = cfg.radius + 0.35;
        if (
          pos.x < bounds.minX - tol ||
          pos.x > bounds.maxX + tol ||
          pos.y < bounds.minY - tol ||
          pos.y > bounds.maxY + tol
        ) {
          allInBounds = false;
        }

        // Authentic free tumbling during collisions; gently turn logos forward again once calm
        _currQuat.set(rot.x, rot.y, rot.z, rot.w);
        if (cfg.platform && linSpeed < 1.15 && angSpeed < 2.2) {
          const slerpRate = pointerActive ? 1.15 : 2.6;
          const alpha = Math.min(1, dt * slerpRate);
          _currQuat.slerp(restQuats[i], alpha);
          physics.setBodyRotation(i, {
            x: _currQuat.x,
            y: _currQuat.y,
            z: _currQuat.z,
            w: _currQuat.w,
          });
        } else if (!cfg.platform && linSpeed < 0.35 && angSpeed < 0.5) {
          _targetEuler.set(0, elapsedSec * 0.15 + i, 0);
          _targetQuat.setFromEuler(_targetEuler);
          _currQuat.slerp(_targetQuat, Math.min(1, dt * 0.2));
        }

        m.quaternion.copy(_currQuat);

        // Subtle crisp emissive lift only on fast motion for translucent accent orbs
        const motionGlow = Math.min(1, linSpeed / 4.0);
        const boost = cfg.platform ? motionGlow * 0.025 : motionGlow * 0.2;
        sphereMats[i].emissiveIntensity = baseEmissiveIntensity[i] + boost;
      }

      currentMaxDisplacement = maxDisp;
      currentActiveMovingCount = movingCount;
      currentAllInBounds = allInBounds;

      // Guide specular highlight light smoothly toward the cursor force field
      const lightTargetX = pointerActive ? pointerWorldX : anchor.x + 1.2;
      const lightTargetY = pointerActive ? pointerWorldY : anchor.y + 1.0;
      cursorLight.position.x = THREE.MathUtils.damp(cursorLight.position.x, lightTargetX, 5.5, dt);
      cursorLight.position.y = THREE.MathUtils.damp(cursorLight.position.y, lightTargetY, 5.5, dt);

      renderer.render(scene, camera);
      updateDebugAttrs();
    }

    function tick() {
      if (disposed) {
        loopRunning = false;
        return;
      }
      const now = performance.now();
      const dt = Math.min(0.04, Math.max(0.008, (now - lastTs) * 0.001));
      lastTs = now;
      const elapsedSec = (now - startTs) * 0.001;

      if (reduceMotionRef.current) {
        loopRunning = false;
        renderFrame(0, 0.016, true);
        return;
      }

      loopRunning = true;
      renderFrame(elapsedSec, dt, false);
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    wakeRef.current = () => {
      if (disposed) return;
      if (reduceMotionRef.current) {
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        loopRunning = false;
        renderFrame(0, 0.016, true);
      } else if (!loopRunning) {
        lastTs = performance.now();
        tick();
      }
    };

    // Paint initial static frame immediately, then boot Rapier3D physics asynchronously
    renderFrame(0, 0.016, reduceMotionRef.current);

    void createMoncySpherePhysics(buildInitSpecs(anchor), {
      anchor,
      bounds,
      pointerRadius: compact ? 0.65 : 0.9,
      pointerLerp: 0.28,
      forceFieldRadius: compact ? 0.78 : 1.12,
      forceFieldStrength: compact ? 24 : 36,
      wakeStrength: compact ? 0.06 : 0.09,
      homeBias: 0.78,
      useMassNormalizedImpulse: true,
      returnStrength: 1.15,
      linearDamping: 1.22,
      angularDamping: 0.5,
      restitution: 0.42,
      friction: 0.22,
      containmentStrength: 38,
      maxLinearSpeed: 12,
      maxAngularSpeed: 8,
    })
      .then((instance) => {
        if (disposed) {
          instance.dispose();
          return;
        }
        physics = instance;
        physicsReady = true;
        updateDebugAttrs(true);
        if (reduceMotionRef.current) {
          renderFrame(0, 0.016, true);
        } else {
          lastTs = performance.now();
          if (!loopRunning) {
            tick();
          }
        }
      })
      .catch(() => {
        // Fallback softly to static glass sphere layout if WASM fails to initialize
        if (!disposed) {
          setContextLost(true);
        }
      });

    return () => {
      disposed = true;
      wakeRef.current = null;
      clearTouchParkTimer();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      physics?.dispose();
      physics = null;
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('touchstart', onWindowTouchStart);
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('touchend', onWindowTouchEnd);
      window.removeEventListener('touchcancel', onWindowTouchEnd);
      document.removeEventListener('mouseleave', onDocumentMouseLeave);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll);
      renderer.domElement.removeEventListener('webglcontextlost', handleLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleRestored);
      for (const d of disposables) d.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [compact, portalTarget]);

  if (!portalTarget) return null;

  if (contextLost) {
    return createPortal(
      <div
        data-testid="savo-spheres-fallback"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[25] overflow-hidden"
      >
        <div className="absolute right-[10%] top-[18%] h-56 w-56 opacity-80">
          <div className="absolute left-12 top-6 h-20 w-20 rounded-full border border-white/40 bg-gradient-to-br from-white/90 via-sky-100/80 to-sky-300/60 shadow-xl" />
          <div className="absolute right-6 top-14 h-16 w-16 rounded-full border border-white/40 bg-gradient-to-br from-white/90 via-rose-100/80 to-rose-200/60 shadow-lg" />
          <div className="absolute bottom-6 left-16 h-18 w-18 rounded-full border border-white/40 bg-gradient-to-br from-white/90 via-violet-100/80 to-cyan-200/60 shadow-lg" />
          <div className="absolute bottom-14 right-14 h-12 w-12 rounded-full border border-white/40 bg-gradient-to-br from-white/90 via-cyan-100/75 to-sky-200/50 shadow-md" />
        </div>
      </div>,
      portalTarget,
    );
  }

  return createPortal(
    <div
      ref={mountRef}
      data-testid="savo-3d-prism"
      data-scene="platform-spheres"
      data-layer="full-viewport"
      data-interaction-mode="physics-repulsion"
      data-physics-ready="false"
      data-pointer-active="false"
      data-sphere-count={compact ? 14 : 20}
      data-logo-count={TOTAL_UNIQUE_LOGOS}
      data-max-displacement="0.000"
      data-active-moving-count="0"
      data-all-in-bounds="true"
      className="pointer-events-none fixed inset-0 z-[25] select-none overflow-hidden"
      aria-hidden="true"
    />,
    portalTarget,
  );
}
