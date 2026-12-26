// Loads an athlete (skinned body, kit, hair, shoes) and builds the materials.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const texLoader = new THREE.TextureLoader();
const cache = new Map();
function tex(url, srgb = true) {
  if (!cache.has(url)) {
    cache.set(url, texLoader.loadAsync(url).then((t) => {
      t.flipY = false;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = 8;
      return t;
    }));
  }
  return cache.get(url);
}

// Tileable normal maps made on the fly: knitted jersey and skin pores.
function normalFrom(size, height, strength) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / size, x, y);
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (a, b) => h[((b + size) % size) * size + ((a + size) % size)];
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y - 1) - at(x, y + 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
    px[i] = (dx / l * 0.5 + 0.5) * 255; px[i + 1] = (dy / l * 0.5 + 0.5) * 255; px[i + 2] = (1 / l * 0.5 + 0.5) * 255; px[i + 3] = 255;
  }
  const t = new THREE.DataTexture(px, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
let knit, pores;
function detailMaps() {
  if (knit) return;
  knit = normalFrom(64, (u, v) => Math.abs(Math.sin((u * 4 + Math.abs(((v * 4) % 1) - 0.5)) * Math.PI)) + 0.3 * Math.sin(v * 8 * Math.PI), 1.1);
  const n = 128, cells = Array.from({ length: 420 }, () => [Math.random(), Math.random(), 0.6 + Math.random()]);
  pores = normalFrom(n, (u, v) => {
    let m = 0;
    for (const [a, b, s] of cells) {
      const dx = Math.abs(u - a), dy = Math.abs(v - b);
      const d = Math.hypot(Math.min(dx, 1 - dx), Math.min(dy, 1 - dy)) * n / (1.6 * s);
      if (d < 1) m = Math.max(m, 1 - d);
    }
    return -m;
  }, 1.2);
}

// Cloth keeps moving after the body stops. uLag is the garment's inertia in body space; the baked
// vertex colour says how loose each spot is.
function clothPhysics(mat, uniforms) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = 'attribute vec4 color;\nuniform vec3 uLag; uniform float uTime, uFlap;\n' + sh.vertexShader.replace('#include <skinning_vertex>', `
      #include <skinning_vertex>
      {
        float loose = color.r;
        float ph = position.x * 23.0 + position.y * 17.0 + position.z * 19.0;
        vec3 lag = uLag * loose;
        lag *= 0.75 + 0.35 * sin(uTime * 13.0 + ph * 0.6);
        float ripple = sin(uTime * 21.0 + ph * 1.7) * uFlap * loose;
        transformed += lag + objectNormal * (ripple * 0.010 + length(lag) * 0.18);
      }`);
  };
}

// Light bleeds through skin: soften and redden the shadow edge.
function skinShading(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_pars_fragment>', `
      #include <lights_physical_pars_fragment>
      void RE_Direct_Skin( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
        RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
        float nl = dot( geometryNormal, directLight.direction );
        vec3 wrap = clamp( ( vec3( nl ) + vec3( 0.42, 0.16, 0.10 ) ) / ( 1.0 + vec3( 0.42, 0.16, 0.10 ) ), 0.0, 1.0 );
        vec3 extra = max( wrap - vec3( clamp( nl, 0.0, 1.0 ) ), 0.0 );
        reflectedLight.directDiffuse += extra * directLight.color * BRDF_Lambert( material.diffuseColor ) * vec3( 0.55, 0.26, 0.18 );
      }
      #undef RE_Direct
      #define RE_Direct RE_Direct_Skin`);
  };
}

export async function loadCharacter(id, roster, base = 'assets') {
  detailMaps();
  const cfg = roster[id];
  const gltf = await new GLTFLoader().loadAsync(`${base}/players/${id}.glb`);
  const root = gltf.scene;
  const T = `${base}/tex`;
  const [skin, eyes, brows, lashes, hair, shoes, shirt, bottom] = await Promise.all([
    tex(`${T}/skin-${cfg.skin}.webp`), tex(`${T}/${cfg.eyes}.webp`), tex(`${T}/eyebrows-${cfg.brows}.webp`),
    tex(`${T}/eyelashes-${cfg.lashes}.webp`), tex(`${T}/hair-${cfg.hair}.webp`), tex(`${T}/clothes-shoes05.webp`),
    tex(`${base}/players/${id}_shirt.webp`), tex(`${base}/players/${id}_bottom.webp`),
  ]);
  const cloth = { uLag: { value: new THREE.Vector3() }, uTime: { value: 0 }, uFlap: { value: 0 } };
  const knitMap = (rx, ry) => { const t = knit.clone(); t.repeat.set(rx, ry); t.needsUpdate = true; return t; };
  const fabric = (map, rep) => {
    const m = new THREE.MeshPhysicalMaterial({ map, roughness: 0.82, side: THREE.DoubleSide, sheen: 0.35, sheenRoughness: 0.6,
      sheenColor: new THREE.Color(0.5, 0.5, 0.52), normalMap: rep ? knitMap(rep * 2, rep) : null, normalScale: new THREE.Vector2(0.35, 0.35) });
    clothPhysics(m, cloth);
    return m;
  };
  const poreMap = pores.clone(); poreMap.repeat.set(26, 26); poreMap.needsUpdate = true;
  const mats = {
    skin: new THREE.MeshPhysicalMaterial({ map: skin, color: cfg.skinTint, roughness: 0.5, specularIntensity: 0.75, normalMap: poreMap, normalScale: new THREE.Vector2(0.22, 0.22) }),
    eyes: new THREE.MeshPhysicalMaterial({ map: eyes, roughness: 0.08, transparent: true, depthWrite: false, clearcoat: 1 }),
    brows: new THREE.MeshStandardMaterial({ map: brows, color: cfg.hairColor, transparent: true, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }),
    lashes: new THREE.MeshStandardMaterial({ map: lashes, color: '#120d0a', transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.8 }),
    hair: new THREE.MeshPhysicalMaterial({ map: hair, color: cfg.hairColor, roughness: 0.55, side: THREE.DoubleSide, alphaTest: 0.5, bumpMap: hair, bumpScale: 2.2, specularIntensity: 0.45 }),
    shoes: new THREE.MeshPhysicalMaterial({ map: shoes, roughness: 0.55, side: THREE.DoubleSide }),
    shirt: fabric(shirt, 60), bottom: fabric(bottom, 60), under: fabric(null, 0),
    bandL: new THREE.MeshPhysicalMaterial({ color: cfg.kit.band, roughness: 0.95, sheen: 0.8, sheenRoughness: 0.5 }),
  };
  mats.bandR = mats.bandL;
  mats.under.color.set(cfg.kit.bottom);
  skinShading(mats.skin);
  mats.hair.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\n diffuseColor.rgb *= 1.35 * mix(0.35, 1.0, smoothstep(0.05, 0.85, diffuseColor.a));');
  };
  // second hair pass: the wispy ends, blended over the solid core
  const wisps = mats.hair.clone(); Object.assign(wisps, { transparent: true, depthWrite: false, alphaTest: 0.02, onBeforeCompile: mats.hair.onBeforeCompile });
  const bones = {}, extra = [];
  root.traverse((o) => {
    if (o.isBone) bones[o.name] = o;
    if (o.isMesh) {
      o.material = mats[o.name] ?? o.material;
      o.castShadow = !/brows|lashes|eyes/.test(o.name);
      o.receiveShadow = true;
      o.frustumCulled = false;
      if (o.name === 'lashes' || o.name === 'brows') o.renderOrder = 3;
      if (o.name === 'eyes') o.renderOrder = 2;
      if (o.name === 'hair') extra.push(o);
    }
  });
  for (const o of extra) { const w = o.clone(); w.name = 'wisps'; w.material = wisps; w.castShadow = false; w.renderOrder = 3; o.parent.add(w); if (o.isSkinnedMesh) w.bind(o.skeleton, o.bindMatrix); }
  return { id, cfg, root, bones, mats, cloth };
}
