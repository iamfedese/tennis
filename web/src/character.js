// Loads an athlete: smooth skinned body with facial expressions, strand hair, and clothes simulated live.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Garments, load, loadCloth, unpack } from './cloth.js';
import { Hair } from './hair.js';
import { file } from './device.js';

const texLoader = new THREE.TextureLoader(), cache = new Map();
export function tex(url, srgb = true) {
  if (!cache.has(url)) cache.set(url, texLoader.loadAsync(file(url)).catch(() => { throw new Error(`could not load ${file(url)}`); }).then((t) => { t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 16; return t; }));
  return cache.get(url);
}

// A tiny tileable knit, for when the camera is close enough to see the yarn.
let knit;
function makeKnit() {
  if (knit) return; const n = 64, h = new Float32Array(n * n), px = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = x / n, v = y / n; h[y * n + x] = Math.abs(Math.sin((u * 4 + Math.abs(((v * 4) % 1) - 0.5)) * Math.PI)) + 0.3 * Math.sin(v * 8 * Math.PI); }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const at = (a, b) => h[((b + n) % n) * n + ((a + n) % n)], i = (y * n + x) * 4; px[i] = Math.min(255, Math.max(0, (at(x - 1, y) - at(x + 1, y)) * 90 + 128)); px[i + 1] = Math.min(255, Math.max(0, (at(x, y - 1) - at(x, y + 1)) * 90 + 128)); px[i + 2] = h[y * n + x] * 180; px[i + 3] = 255; }
  knit = new THREE.DataTexture(px, n, n); knit.wrapS = knit.wrapT = THREE.RepeatWrapping; knit.magFilter = THREE.LinearFilter; knit.minFilter = THREE.LinearMipmapLinearFilter; knit.generateMipmaps = true; knit.anisotropy = 16; knit.needsUpdate = true;
}

// Our relief maps hold slope in red/green and roughness in blue.
const RELIEF = (extra = '') => THREE.ShaderChunk.normal_fragment_maps.replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
  `vec3 mapN = vec3( texture2D( normalMap, vNormalMapUv ).xy * 2.0 - 1.0, 0.0 ); ${extra} mapN.z = sqrt( max( 0.05, 1.0 - dot( mapN.xy, mapN.xy ) ) );`);
const ROUGH = 'float roughnessFactor = texture2D( normalMap, vNormalMapUv ).b;';

function fabric(map, d, U, color, knitRep) {
  const m = new THREE.MeshPhysicalMaterial({ map, color, normalMap: d, roughness: 1, side: THREE.DoubleSide, sheen: 0.30, sheenRoughness: 0.55, sheenColor: new THREE.Color(0.55, 0.55, 0.58), specularIntensity: 0.5 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tKnit: { value: knit }, uSweat: U.sweat, uKnit: { value: new THREE.Vector2(...knitRep) } });
    sh.vertexShader = 'attribute vec2 shade; varying vec2 vShade;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvShade = shade;');
    sh.fragmentShader = 'uniform sampler2D tKnit; uniform vec2 uKnit; uniform float uSweat; varying vec2 vShade; float gWet;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        gWet = smoothstep( 1.05 - uSweat, 1.35 - uSweat, vShade.y + ( texture2D( tKnit, vMapUv * vec2( 1.7, 0.9 ) ).b - 0.5 ) * 0.25 ) * step( 0.01, uSweat );
        diffuseColor.rgb *= mix( 1.0, 0.62, gWet ) * ( 0.94 + 0.12 * texture2D( tKnit, vMapUv * uKnit ).b );`)
      .replace('#include <roughnessmap_fragment>', ROUGH + ' roughnessFactor = mix( roughnessFactor, 0.48, gWet );')
      .replace('#include <normal_fragment_maps>', RELIEF('mapN.xy += ( texture2D( tKnit, vMapUv * uKnit ).xy - 0.5 ) * 0.42 * ( 1.0 - 0.6 * gWet );'))
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        void RE_Cloth( const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 Vw, const in vec3 Nc, const in PhysicalMaterial M, inout ReflectedLight R ) {
          RE_Direct_Physical( L, P, N, Vw, Nc, M, R );
          float nl = dot( N, L.direction ); R.directDiffuse += L.color * BRDF_Lambert( M.diffuseColor ) * ( max( ( nl + 0.18 ) / 1.18, 0.0 ) - max( nl, 0.0 ) + max( -nl, 0.0 ) * 0.16 ); // light through thin cloth
        }
        #undef RE_Direct
        #define RE_Direct RE_Cloth`)
      .replace('#include <aomap_fragment>', 'float sky = clamp( vShade.x, 0.0, 1.0 ); reflectedLight.indirectDiffuse *= sky; reflectedLight.indirectSpecular *= sky * sky;');
  };
  m.customProgramCacheKey = () => 'fabric'; return m;
}

// Skin: light scatters red further than blue, oil gives a second tighter highlight, sweat adds beads.
function skinMat(map, d, U) {
  const m = new THREE.MeshPhysicalMaterial({ map, normalMap: d, roughness: 1, specularIntensity: 0.72, ior: 1.42 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uSweat: U.sweat });
    sh.vertexShader = 'attribute vec4 color; varying float vSky; varying vec3 vRest;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSky = color.r; vRest = position;');
    sh.fragmentShader = 'uniform float uSweat; varying float vSky; varying vec3 vRest; vec3 gSoft;\n' + `
      float h31( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
      vec2 beads( vec3 p ) { vec3 i = floor( p ), f = fract( p ) - 0.5; float r = h31( i ); vec3 o = ( vec3( r, fract( r * 7.3 ), fract( r * 13.7 ) ) - 0.5 ) * 0.5; float d = length( f - o ); float s = smoothstep( 0.24 * r, 0.10 * r, d ) * step( 0.55, r ); return vec2( s, ( f.x - o.x ) ); }
      ` + sh.fragmentShader
      .replace('#include <roughnessmap_fragment>', ROUGH + ' vec2 bd = beads( vRest * 260.0 ); float dew = bd.x * smoothstep( 0.35, 1.0, uSweat ); roughnessFactor = mix( roughnessFactor - 0.16 * uSweat, 0.12, dew );')
      .replace('#include <normal_fragment_maps>', 'vec3 flatN = normal;\n' + RELIEF() + '\ngSoft = normalize( mix( normal, flatN, 0.65 ) ); normal = normalize( normal + vec3( bd.y, 0.0, 0.0 ) * dew * 1.4 );')
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        void RE_Skin( const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 Vw, const in vec3 Nc, const in PhysicalMaterial M, inout ReflectedLight R ) {
          float nl = clamp( dot( N, L.direction ), 0.0, 1.0 ), sl = dot( gSoft, L.direction );
          float curve = clamp( length( fwidth( gSoft ) ) / max( length( fwidth( P ) ), 1e-5 ) * 0.011, 0.0, 1.0 );       // tight curves glow more
          vec3 w = vec3( 0.46, 0.17, 0.09 ) * mix( 0.45, 1.0, curve ), wrap = clamp( ( vec3( sl ) + w ) / ( 1.0 + w ), 0.0, 1.0 ); wrap *= wrap * 0.35 + 0.65;
          R.directDiffuse += L.color * BRDF_Lambert( M.diffuseColor ) * mix( vec3( nl ), wrap, vec3( 0.92, 0.66, 0.58 ) );
          vec3 h = normalize( L.direction + Vw ); vec3 s1 = BRDF_GGX( L.direction, Vw, N, M ); PhysicalMaterial T = M; T.roughness = M.roughness * 0.62; s1 = mix( s1, BRDF_GGX( L.direction, Vw, N, T ), 0.32 );
          R.directSpecular += L.color * s1 * nl;
        }
        #undef RE_Direct
        #define RE_Direct RE_Skin`)
      .replace('#include <aomap_fragment>', 'float sky = clamp( vSky, 0.0, 1.0 ); vec3 occ = pow( vec3( sky ), vec3( 0.72, 1.0, 1.12 ) ); reflectedLight.indirectDiffuse *= occ; reflectedLight.indirectSpecular *= sky * sky; // smoothed edges can read slightly below zero');
  };
  m.customProgramCacheKey = () => 'skin'; return m;
}

// Eyes turn to follow the ball: each half rotates about its own centre before skinning.
function gaze(m, U, centre) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uGaze: U.gaze, uEye: { value: centre } });
    sh.vertexShader = 'uniform vec2 uGaze; uniform vec3 uEye;\nvec3 turnEye( vec3 p ) { float a = uGaze.x, b = uGaze.y; p = vec3( p.x, p.y * cos( b ) - p.z * sin( b ), p.y * sin( b ) + p.z * cos( b ) ); return vec3( p.x * cos( a ) + p.z * sin( a ), p.y, -p.x * sin( a ) + p.z * cos( a ) ); }\n' + sh.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = turnEye( objectNormal );')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n{ vec3 c = vec3( sign( position.x ) * uEye.x, uEye.yz ); transformed = turnEye( position - c ) + c; }');
  };
  m.customProgramCacheKey = () => 'eye';
}

export async function loadCharacter(id, roster, base = 'assets') {
  makeKnit(); const cfg = roster[id], P = `${base}/players/${id}`, T = `${base}/tex`;
  const [gltf, bin, skin, skinD, eyes, lashes, shoes, shoesD, shirt, shirtD, bottom, bottomD] = await Promise.all([
    load(`${P}.glb`).then((b) => new GLTFLoader().parseAsync(b, '')), unpack(`${P}.bin`), tex(`${P}_skin.webp`), tex(`${P}_skin_d.webp`, false), tex(`${T}/${cfg.eyes}.webp`), tex(`${T}/eyelashes-${cfg.lashes}.webp`),
    tex(`${P}_shoes.webp`), tex(`${P}_shoes_d.webp`, false), tex(`${P}_shirt.webp`), tex(`${P}_shirt_d.webp`, false), tex(`${P}_bottom.webp`), tex(`${P}_bottom_d.webp`, false), loadCloth(`${base}/cloth.wasm`)]);
  const root = gltf.scene, { buf, base: off, head } = bin;
  const U = { sweat: { value: 0 }, gaze: { value: new THREE.Vector2() } }, terry = (c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.96, sheen: 0.9, sheenRoughness: 0.4, sheenColor: new THREE.Color(c).lerp(new THREE.Color('#fff'), 0.4) });
  const sk = skinMat(skin, skinD, U), shoe = new THREE.MeshPhysicalMaterial({ map: shoes, normalMap: shoesD, roughness: 1, side: THREE.DoubleSide, specularIntensity: 0.6 });
  shoe.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', ROUGH).replace('#include <normal_fragment_maps>', RELIEF()); }; shoe.customProgramCacheKey = () => 'shoe';
  const mats = {
    skin: sk, face: sk, shoes: shoe,
    eyes: new THREE.MeshPhysicalMaterial({ map: eyes, roughness: 0.06, transparent: true, depthWrite: false, clearcoat: 1, clearcoatRoughness: 0.02, color: '#d9d2cc' }),
    lashes: new THREE.MeshStandardMaterial({ map: lashes, color: '#0d0907', opacity: cfg.sex === 'm' ? 0.55 : 0.9, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.8 }),
    teeth: new THREE.MeshPhysicalMaterial({ color: '#b9aa98', roughness: 0.25 }),
    shirt: fabric(shirt, shirtD, U, '#fff', [190, 95]), bottom: fabric(bottom, bottomD, U, '#fff', [150, 110]),
    under: new THREE.MeshPhysicalMaterial({ color: new THREE.Color(cfg.kit.bottom).multiplyScalar(0.8), roughness: 0.6 }), bandL: terry(cfg.kit.band), headband: terry(cfg.headband ?? '#fff'),
    cap: new THREE.MeshStandardMaterial({ color: new THREE.Color(cfg.hairColor).multiplyScalar(0.45), roughness: 0.9, transparent: true }),
  };
  mats.bandR = mats.bandL;
  mats.cap.onBeforeCompile = (sh) => { sh.vertexShader = 'attribute vec4 color; varying float vD;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvD = color.r;'); sh.fragmentShader = 'varying float vD;\n' + sh.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.a *= smoothstep( 0.05, 0.95, vD ) * 0.92;'); }; mats.cap.customProgramCacheKey = () => 'cap';
  const bones = {}, faces = []; let skel = null;
  root.traverse((o) => {
    if (o.isBone) bones[o.name] = o; if (!o.isMesh) return;
    if (o.isSkinnedMesh) skel ??= o.skeleton; if (o.morphTargetInfluences) faces.push(o);
    o.material = mats[o.name] ?? o.material; o.castShadow = !/lashes|eyes|teeth/.test(o.name); o.receiveShadow = true; o.frustumCulled = false;
    if (o.name === 'lashes') o.renderOrder = 3; if (o.name === 'eyes') o.renderOrder = 1; if (o.name === 'cap') { o.renderOrder = 2; o.userData.noAO = true; }
    if (o.name === 'eyes') { const p = o.geometry.attributes.position, c = new THREE.Vector3(); let n = 0; for (let i = 0; i < p.count; i++) if (p.getX(i) > 0) { c.x += p.getX(i); c.y += p.getY(i); c.z += p.getZ(i); n++; } gaze(o.material, U, c.multiplyScalar(1 / n)); }
  });
  const garments = new Garments(buf, off, head.cloth, skel, mats), hair = new Hair(buf, off, head, cfg);
  root.add(...garments.meshes, ...hair.meshes);
  const char = { id, cfg, root, bones, mats, U, garments, hair, faces, wind: new THREE.Vector3(), expr: {},
    reset() { garments.reset(); hair.reset(); },
    express(e) { for (const o of faces) for (const [k, i] of Object.entries(o.morphTargetDictionary)) o.morphTargetInfluences[i] = e[k] ?? 0; },
    physics(dt) { root.updateMatrixWorld(true); garments.step(dt, char.wind); hair.step(dt, bones.Head, char.wind); } };
  return char;
}
