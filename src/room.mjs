import * as THREE from 'three';
import { TEX } from './textures.mjs';
import { rnd, rand, pick, reseed } from './rng.mjs';
import { clamp, lerp, ease, angLerp } from './util.mjs';

const Q = new URLSearchParams(location.search);

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2438);
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120);

// Room: 11.9 x 9.0 (area midway between v1 8.4x6.4 and 16.8x12.8)
const ROOM = { x: 5.95, z: 4.5, wallH: 4.3 };

// ---------- lights (driven by real local time, see applyTimeOfDay) ----------
const ambient = new THREE.AmbientLight(0xffe8cc, 1.12);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffd9a0, 2.1);
sun.position.set(-6, 8, 2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -8.5; sun.shadow.camera.right = 8.5;
sun.shadow.camera.top = 8.5; sun.shadow.camera.bottom = -8.5;
sun.shadow.camera.far = 30;
sun.shadow.bias = -0.0005;
scene.add(sun);
const lampLight = new THREE.PointLight(0xffb45e, 16, 8, 1.8);
lampLight.position.set(-1.9, 2.0, -5.5);
scene.add(lampLight);
const screenLight = new THREE.PointLight(0x9fc4ff, 5, 4, 1.8);
screenLight.position.set(-3.4, 1.7, -5.2);
scene.add(screenLight);
const floorLampLight = new THREE.PointLight(0xffc98a, 10, 7, 1.8);
floorLampLight.position.set(6.6, 2.2, 4.6);
scene.add(floorLampLight);
// ceiling light: main source at night, warm, from above (fixture added later)
const ceilingLight = new THREE.PointLight(0xffd9a3, 0, 0, 1.65);
ceilingLight.position.set(0.2, 3.9, -0.4);
ceilingLight.castShadow = true;
ceilingLight.shadow.mapSize.set(1024, 1024);
ceilingLight.shadow.camera.near = 0.35;
ceilingLight.shadow.camera.far = 16;
ceilingLight.shadow.bias = -0.004;
scene.add(ceilingLight);
let ceilingShadeMat = null, ceilingGlowMat = null;
let deskBulbMat = null, floorShadeMat = null, screenMat = null;
let darkness = 0, lampBoost = 1; // updated by applyTimeOfDay

// ---------- helpers ----------
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}
function imgTex(name) {
  const t = new THREE.TextureLoader().load(TEX[name]);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}
const matCache = new Map();
function flat(color) {
  if (!matCache.has(color))
    matCache.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 }));
  return matCache.get(color);
}
function texMat(tex, extra = {}) {
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0, ...extra });
}
function vox(parent, x, y, z, w, h, d, m, cast = true) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
    typeof m === 'number' ? flat(m) : m);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast; mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// ---------- pixel textures ----------
const floorTex = canvasTex(128, 128, (g, w, h) => {
  const tones = ['#b9835a', '#a9764e', '#c28d60', '#9d6c45'];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) {
    g.fillStyle = tones[(x * 3 + y * 7) % 4];
    g.fillRect(x * 32, y * 16, 32, 16);
    g.fillStyle = 'rgba(90,55,30,.55)'; g.fillRect(x * 32, y * 16, 32, 2); g.fillRect(x * 32, y * 16, 2, 16);
    g.fillStyle = 'rgba(255,220,180,.18)';
    for (let i = 0; i < 5; i++) g.fillRect(x * 32 + ((x * 13 + y * 29 + i * 7) % 28), y * 16 + 3 + ((i * 5 + y) % 10), 6, 1);
  }
});
floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(6.5, 5);
const wallTex = canvasTex(64, 64, (g, w, h) => {
  g.fillStyle = '#e8dcc4'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = i % 2 ? 'rgba(190,165,125,.25)' : 'rgba(255,250,235,.3)';
    g.fillRect((i * 37) % w, (i * 53) % h, 2, 2);
  }
});
wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping; wallTex.repeat.set(6, 2.1);
const rugTex = canvasTex(96, 64, (g, w, h) => {
  g.fillStyle = '#33507e'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#e6d9b8'; g.fillRect(4, 4, w - 8, 3); g.fillRect(4, h - 7, w - 8, 3);
  g.fillRect(4, 4, 3, h - 8); g.fillRect(w - 7, 4, 3, h - 8);
  g.fillStyle = '#7fa3cc';
  for (let y = 0; y < 3; y++) for (let x = 0; x < 5; x++) {
    const cx = 16 + x * 16, cy = 14 + y * 18;
    g.fillRect(cx - 1, cy - 6, 3, 13); g.fillRect(cx - 6, cy - 1, 13, 3);
    g.fillStyle = '#e6d9b8'; g.fillRect(cx - 1, cy - 1, 3, 3); g.fillStyle = '#7fa3cc';
  }
});
// window view: redrawn from the time of day (pixel style, NearestFilter)
const skyCanvas = document.createElement('canvas');
skyCanvas.width = 96; skyCanvas.height = 80;
const skyCtx = skyCanvas.getContext('2d');
const skyTex = new THREE.CanvasTexture(skyCanvas);
skyTex.colorSpace = THREE.SRGBColorSpace;
skyTex.magFilter = THREE.NearestFilter; skyTex.minFilter = THREE.NearestFilter;
skyTex.generateMipmaps = false;
const skyBuildings = [];
{
  let bx = 0;
  for (let i = 0; bx < 96; i++) {
    const bw = 12 + (i * 7) % 10, bh = 16 + (i * 11) % 18;
    skyBuildings.push({ x: bx, w: bw, h: bh, c: i % 4 });
    bx += bw + 2;
  }
}
const skyStars = [];
for (let i = 0; i < 70; i++)
  skyStars.push({ x: (i * 37 + 11) % 96, y: (i * 23 + 5) % 46, s: i % 5 === 0 ? 2 : 1 });
function hexRgb(hex) {
  if (hex.startsWith('rgb')) return hex.match(/\d+/g).map(Number);
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
function mixCss(a, b, t) {
  const A = hexRgb(a), B = hexRgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}
function drawSky(hour, env) {
  const g = skyCtx, w = 96, h = 80;
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, env.skyTop); grad.addColorStop(0.62, env.skyMid);
  grad.addColorStop(1, env.skyHor);
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  if (env.dark > 0.05) { // stars fade in with darkness
    skyStars.forEach((st, i) => {
      g.fillStyle = `rgba(255,248,220,${(env.dark * (0.45 + (i % 4) * 0.16)).toFixed(2)})`;
      g.fillRect(st.x, st.y, st.s, st.s);
    });
  }
  const dayT = clamp((hour - 6) / 12, 0, 1); // sun arc 6:00 -> 18:00
  if (hour > 5.4 && hour < 18.9) {
    const alt = Math.sin(dayT * Math.PI);
    const sx = Math.round(lerp(6, 80, dayT)), sy = Math.round(56 - alt * 44);
    g.fillStyle = mixCss('#ff8a4d', '#ffd94d', clamp(alt * 1.6, 0, 1));
    g.fillRect(sx, sy, 13, 13);
    g.fillStyle = mixCss('#ffb37c', '#fff3a0', clamp(alt * 1.6, 0, 1));
    g.fillRect(sx + 3, sy + 3, 7, 7);
  }
  const nightT = ((hour + 24 - 18.8) % 24) / 11.4; // moon arc 18:48 -> 6:12
  if (nightT >= 0 && nightT <= 1 && env.dark > 0.15) {
    const mx = Math.round(lerp(8, 78, nightT));
    const my = Math.round(50 - Math.sin(nightT * Math.PI) * 36);
    g.fillStyle = '#f4ecd8';
    g.fillRect(mx + 2, my, 9, 13); g.fillRect(mx, my + 2, 13, 9);
    g.fillStyle = '#d9cdb2';
    g.fillRect(mx + 4, my + 4, 3, 3); g.fillRect(mx + 8, my + 8, 2, 2);
  }
  // clouds drift slowly with the hour, tinted by sky/darkness
  const cloudCol = mixCss(mixCss('#ffffff', '#2c3550', env.dark), env.skyHor, 0.22);
  g.fillStyle = cloudCol;
  const drift = (hour * 2.2) % 30;
  const cloud = (x, y, sc) => {
    const cx = ((x + drift) % 118) - 14;
    g.fillRect(cx, y, 18 * sc, 5 * sc); g.fillRect(cx + 4 * sc, y - 4 * sc, 10 * sc, 4 * sc);
  };
  cloud(8, 16, 1); cloud(44, 30, 0.8); cloud(66, 44, 0.7); cloud(24, 52, 0.6);
  // city silhouette; windows light up as it gets dark
  const dayCols = ['#c9a7b8', '#a8b8cc', '#d9c2a3', '#9db3a8'];
  skyBuildings.forEach(b => {
    g.fillStyle = mixCss(dayCols[b.c], '#131a30', env.dark * 0.88);
    g.fillRect(b.x, h - b.h, b.w, b.h);
    for (let wy = h - b.h + 3; wy < h - 4; wy += 6)
      for (let wx = b.x + 2; wx < b.x + b.w - 3; wx += 5) {
        const hash = ((wx * 31 + wy * 17) % 100) / 100;
        if (hash < env.dark * 0.78) { g.fillStyle = '#ffd98a'; g.fillRect(wx, wy, 3, 3); }
        else if (env.dark < 0.5) {
          g.fillStyle = `rgba(255,255,240,${(0.85 * (1 - env.dark * 2)).toFixed(2)})`;
          if ((wx + wy) % 3) g.fillRect(wx, wy, 3, 3);
        }
      }
  });
  skyTex.needsUpdate = true;
}
const screenTex = canvasTex(96, 64, (g, w, h) => {
  g.fillStyle = '#1b2436'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#2c3a55'; g.fillRect(0, 0, w, 8);
  ['#e06c75', '#e5c07b', '#98c379'].forEach((c, i) => { g.fillStyle = c; g.fillRect(3 + i * 7, 2, 4, 4); });
  g.fillStyle = '#232f47'; g.fillRect(0, 8, 18, h - 8);
  const codeCols = ['#c678dd', '#61afef', '#98c379', '#e5c07b', '#abb2bf', '#e06c75'];
  for (let y = 0; y < 11; y++) {
    let x = 22 + (y % 3) * 6;
    const segs = 2 + (y * 7) % 3;
    for (let s = 0; s < segs && x < w - 8; s++) {
      const len = 8 + ((y * 13 + s * 17) % 22);
      g.fillStyle = codeCols[(y + s * 2) % 6];
      g.fillRect(x, 13 + y * 5, Math.min(len, w - 4 - x), 2);
      x += len + 5;
    }
    g.fillStyle = '#4b5a75'; g.fillRect(3, 13 + y * 5, 11, 2);
  }
});
const posterTex = canvasTex(48, 48, (g, w, h) => {
  g.fillStyle = '#22355e'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#f4e3ac';
  g.beginPath(); g.arc(33, 15, 8, 0, 7); g.fill();
  g.fillStyle = '#22355e'; g.beginPath(); g.arc(37, 12, 7, 0, 7); g.fill();
  g.fillStyle = '#ffd94d';
  const star = (x, y) => { g.fillRect(x - 1, y - 4, 3, 9); g.fillRect(x - 4, y - 1, 9, 3); };
  star(11, 12); star(20, 26); star(38, 34); star(10, 38);
  g.fillStyle = '#3d6b4f'; g.fillRect(0, 42, w, 6); g.fillRect(24, 38, 24, 4);
});
// wall clock: hands follow real time
const clockCanvas = document.createElement('canvas');
clockCanvas.width = 48; clockCanvas.height = 48;
const clockTex = new THREE.CanvasTexture(clockCanvas);
clockTex.colorSpace = THREE.SRGBColorSpace;
clockTex.magFilter = THREE.NearestFilter; clockTex.minFilter = THREE.NearestFilter;
clockTex.generateMipmaps = false;
function drawClock(hour) {
  const g = clockCanvas.getContext('2d');
  g.fillStyle = '#8a5a34'; g.fillRect(0, 0, 48, 48);
  g.fillStyle = '#f7efdc'; g.fillRect(5, 5, 38, 38);
  g.fillStyle = '#3a3230';
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2;
    g.fillRect(23 + Math.sin(a) * 15, 23 - Math.cos(a) * 15, 2, 2);
  }
  const ha = (hour % 12) / 12 * Math.PI * 2, ma = (hour % 1) * Math.PI * 2;
  g.strokeStyle = '#3a3230'; g.lineCap = 'round';
  g.lineWidth = 3; g.beginPath(); g.moveTo(24, 24);
  g.lineTo(24 + Math.sin(ha) * 9, 24 - Math.cos(ha) * 9); g.stroke();
  g.lineWidth = 2; g.beginPath(); g.moveTo(24, 24);
  g.lineTo(24 + Math.sin(ma) * 14, 24 - Math.cos(ma) * 14); g.stroke();
  clockTex.needsUpdate = true;
}
drawClock(10.17);
const blanketTex = canvasTex(64, 64, (g, w, h) => {
  g.fillStyle = '#2c3e63'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#e6d9b8';
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const cx = 8 + x * 16, cy = 8 + y * 16;
    g.fillRect(cx - 5, cy, 11, 2); g.fillRect(cx - 3, cy - 3, 2, 2); g.fillRect(cx + 2, cy - 3, 2, 2);
    g.fillRect(cx - 1, cy + 3, 3, 3);
  }
});
blanketTex.wrapS = blanketTex.wrapT = THREE.RepeatWrapping; blanketTex.repeat.set(2, 2);
const curtainTex = canvasTex(32, 64, (g, w, h) => {
  for (let x = 0; x < w; x += 4) {
    g.fillStyle = (x / 4) % 2 ? '#efe3cc' : '#ddcbaa';
    g.fillRect(x, 0, 4, h);
  }
});
curtainTex.wrapS = curtainTex.wrapT = THREE.RepeatWrapping;
const calTex = canvasTex(40, 48, (g, w, h) => {
  g.fillStyle = '#f7efdc'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#c9a86a'; g.fillRect(0, 0, w, 11);
  g.fillStyle = '#5a4632'; g.font = 'bold 8px monospace'; g.fillText('SUN', 4, 9);
  g.fillStyle = '#8a7a62';
  for (let y = 0; y < 5; y++) for (let x = 0; x < 7; x++) g.fillRect(3 + x * 5, 15 + y * 6, 3, 3);
  g.strokeStyle = '#c0392b'; g.lineWidth = 2; g.strokeRect(26, 26, 8, 8);
});
const kbTex = canvasTex(64, 24, (gc, w, h) => {
  gc.fillStyle = '#3a3a44'; gc.fillRect(0, 0, w, h);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 14; x++) {
    gc.fillStyle = (x + y) % 7 === 0 ? '#7fa3cc' : '#d8d2c4';
    gc.fillRect(2 + x * 4.4, 2 + y * 5.4, 3.4, 4);
  }
});

const WOOD = 0x9a6a40, WOOD_D = 0x7c5330, WOOD_L = 0xbb8a58;
const CREAM = 0xf0e4cc, NAVY = 0x2c3e63, TERRA = 0xb4653f;
const LEAF = 0x4d8a4a, LEAF_D = 0x3a6e3e;

const room = new THREE.Group(); scene.add(room);
// obstacles for pathfinding: {x1,z1,x2,z2}
const obstacles = [];
function obstacle(cx, cz, w, d) { obstacles.push({ x1: cx - w / 2, z1: cz - d / 2, x2: cx + w / 2, z2: cz + d / 2 }); }

// ---------- floor & walls ----------
vox(room, 0, -0.06, 0, ROOM.x * 2, 0.12, ROOM.z * 2, texMat(floorTex), false);
const wallM = texMat(wallTex);
vox(room, 0, ROOM.wallH / 2, -ROOM.z - 0.08, ROOM.x * 2, ROOM.wallH, 0.16, wallM, false);
vox(room, -ROOM.x - 0.08, ROOM.wallH / 2, 0, 0.16, ROOM.wallH, ROOM.z * 2, wallM, false);
vox(room, 0, 0.09, -ROOM.z + 0.04, ROOM.x * 2, 0.18, 0.06, WOOD_D, false);
vox(room, -ROOM.x + 0.04, 0.09, 0, 0.06, 0.18, ROOM.z * 2, WOOD_D, false);
// center rug (walkable)
const rug = vox(room, 0.3, 0.015, 0.55, 4.7, 0.03, 3.3, texMat(rugTex), false);
rug.receiveShadow = true;
vox(room, -3.6, 0.015, 2.6, 2.7, 0.03, 2.1, texMat(rugTex), false).receiveShadow = true;

function plant(parent, x, y, z, s = 1) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(s); parent.add(g);
  vox(g, 0, 0.09, 0, 0.2, 0.18, 0.2, TERRA);
  vox(g, 0, 0.19, 0, 0.24, 0.05, 0.24, 0xa55736);
  vox(g, 0, 0.3, 0, 0.07, 0.2, 0.07, LEAF_D);
  const blobs = [[0, 0.48, 0, 0.3], [-0.14, 0.4, 0.05, 0.2], [0.14, 0.42, -0.04, 0.22],
    [0.02, 0.62, 0.03, 0.2], [-0.08, 0.55, -0.1, 0.17], [0.1, 0.56, 0.1, 0.16]];
  blobs.forEach(([bx, by, bz, bs], i) => vox(g, bx, by, bz, bs, bs * 0.85, bs, i % 2 ? LEAF : LEAF_D));
  return g;
}

// ---------- window (back wall) ----------
const WIN = { x: -2.9, y: 2.85 };
{
  const g = new THREE.Group(); room.add(g);
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.5),
    new THREE.MeshBasicMaterial({ map: skyTex }));
  sky.position.set(WIN.x, WIN.y, -ROOM.z + 0.03); g.add(sky);
  const FM = WOOD_D;
  vox(g, WIN.x, WIN.y + 1.3, -ROOM.z + 0.07, 3.56, 0.1, 0.1, FM);
  vox(g, WIN.x, WIN.y - 1.3, -ROOM.z + 0.09, 3.56, 0.1, 0.16, FM);
  vox(g, WIN.x - 1.75, WIN.y, -ROOM.z + 0.07, 0.1, 2.7, 0.1, FM);
  vox(g, WIN.x + 1.75, WIN.y, -ROOM.z + 0.07, 0.1, 2.7, 0.1, FM);
  vox(g, WIN.x, WIN.y, -ROOM.z + 0.06, 0.07, 2.5, 0.07, FM);
  vox(g, WIN.x, WIN.y, -ROOM.z + 0.06, 3.4, 0.07, 0.07, FM);
  const curM = texMat(curtainTex);
  vox(g, WIN.x - 1.95, WIN.y, -ROOM.z + 0.16, 0.4, 2.9, 0.1, curM);
  vox(g, WIN.x + 1.95, WIN.y, -ROOM.z + 0.16, 0.4, 2.9, 0.1, curM);
  vox(g, WIN.x, WIN.y + 1.52, -ROOM.z + 0.16, 4.4, 0.07, 0.07, WOOD_D);
  vox(g, WIN.x - 1.95, WIN.y - 0.7, -ROOM.z + 0.18, 0.44, 0.09, 0.12, 0xc9a86a);
  vox(g, WIN.x + 1.95, WIN.y - 0.7, -ROOM.z + 0.18, 0.44, 0.09, 0.12, 0xc9a86a);
  plant(room, WIN.x - 1.3, WIN.y - 1.25, -ROOM.z + 0.14, 0.75);
  plant(room, WIN.x + 1.25, WIN.y - 1.25, -ROOM.z + 0.14, 0.65);
}

// wall decor
{
  const face6 = (tex, c) => [flat(c), flat(c), flat(c), flat(c), texMat(tex), flat(c)];
  vox(room, 0.25, 3.45, -ROOM.z + 0.05, 0.62, 0.62, 0.07, face6(clockTex, WOOD_D));
  vox(room, 1.45, 3.3, -ROOM.z + 0.04, 0.85, 0.85, 0.05, face6(posterTex, WOOD_D));
  vox(room, -5.25, 3.4, -ROOM.z + 0.04, 0.55, 0.68, 0.04, face6(calTex, CREAM));
  vox(room, 4.55, 3.45, -ROOM.z + 0.04, 0.7, 0.7, 0.05, face6(posterTex, WOOD_D));
  // plush shelf
  vox(room, 0.85, 2.55, -ROOM.z + 0.16, 1.5, 0.07, 0.3, WOOD);
  const bear = (x, c) => {
    const g = new THREE.Group(); g.position.set(x, 2.59, -ROOM.z + 0.16); room.add(g);
    vox(g, 0, 0.1, 0, 0.2, 0.2, 0.16, c);
    vox(g, 0, 0.28, 0, 0.2, 0.18, 0.17, c);
    vox(g, -0.09, 0.4, 0, 0.08, 0.08, 0.06, c); vox(g, 0.09, 0.4, 0, 0.08, 0.08, 0.06, c);
    vox(g, 0, 0.25, 0.1, 0.1, 0.07, 0.04, 0xe8d3ae);
  };
  bear(0.4, 0xc9a06a); bear(0.85, 0xdbb98a); bear(1.3, 0xb98d5f);
  // left wall poster + shelf
  const p2 = vox(room, -ROOM.x + 0.04, 3.25, -3.7, 0.05, 0.85, 0.85,
    [texMat(posterTex), flat(WOOD_D), flat(WOOD_D), flat(WOOD_D), flat(WOOD_D), flat(WOOD_D)]);
  vox(room, -ROOM.x + 0.16, 2.45, -3.7, 0.3, 0.07, 1.6, WOOD);
  plant(room, -ROOM.x + 0.18, 2.49, -4.1, 0.8);
  vox(room, -ROOM.x + 0.16, 2.63, -3.3, 0.24, 0.3, 0.34, 0x9c4a4a);
}

// ---------- bookshelves (left wall, two units) ----------
function bookshelf(cz) {
  const g = new THREE.Group(); g.position.set(-ROOM.x + 0.32, 0, cz); room.add(g);
  vox(g, 0, 1.35, -1.15, 0.5, 2.7, 0.09, WOOD);
  vox(g, 0, 1.35, 1.15, 0.5, 2.7, 0.09, WOOD);
  vox(g, -0.22, 1.35, 0, 0.06, 2.7, 2.4, WOOD_D);
  const bookCols = [0x9c4a4a, 0x4a6b9c, 0x5d8a5a, 0xc9a86a, 0x7a5a9c, 0x4a8a8a, 0xb4653f, 0x33507e, 0xa85a7a];
  for (let s = 0; s < 4; s++) {
    const sy = 0.14 + s * 0.64;
    vox(g, 0, sy, 0, 0.5, 0.07, 2.4, WOOD);
    let z = -1.05;
    while (z < 0.95) {
      if (rnd() < 0.12) { z += 0.16; continue; }
      const bw = rand(0.07, 0.13), bh = rand(0.4, 0.54);
      const book = vox(g, 0.03, sy + 0.035 + bh / 2, z + bw / 2, 0.36, bh, bw, pick(bookCols));
      if (rnd() < 0.15) book.rotation.x = rand(-0.1, 0.1);
      z += bw + 0.014;
    }
  }
  vox(g, 0, 2.74, 0, 0.54, 0.08, 2.44, WOOD);
  obstacle(-ROOM.x + 0.32, cz, 0.6, 2.5);
  return g;
}
const shelf1 = bookshelf(-1.65);
plant(shelf1, 0, 2.78, -0.7, 0.95);
vox(shelf1, 0, 2.92, 0.65, 0.36, 0.28, 0.48, NAVY);
const shelf2 = bookshelf(0.85);
vox(shelf2, 0, 2.9, -0.5, 0.4, 0.24, 0.6, 0x5d8a5a);
plant(shelf2, 0, 2.78, 0.7, 0.8);

// ---------- bed (right back corner, headboard on back wall) ----------
const BED = { x: 4.55, z: -2.85 };
{
  const g = new THREE.Group(); g.position.set(BED.x, 0, BED.z); room.add(g);
  vox(g, 0, 0.28, 0, 2.1, 0.34, 3.1, WOOD);
  vox(g, 0, 0.95, -1.58, 2.1, 1.3, 0.12, WOOD);
  vox(g, 0, 0.52, 0.03, 1.94, 0.18, 2.94, 0xf3ead6);
  const blankM = texMat(blanketTex);
  vox(g, 0, 0.6, 0.62, 1.98, 0.12, 1.95, [blankM, blankM, blankM, blankM, blankM, blankM]);
  vox(g, 0, 0.66, -1.05, 1.15, 0.16, 0.6, 0xfaf3e2);
  vox(g, -0.55, 0.7, -1.05, 0.48, 0.14, 0.5, 0x7fa3cc);
  vox(g, 0.62, 0.7, -1.02, 0.42, 0.14, 0.46, 0xa85a7a);
  obstacle(BED.x, BED.z, 2.2, 3.3);
  // side table + books
  const st = new THREE.Group(); st.position.set(BED.x - 1.65, 0, BED.z - 1.15); room.add(st);
  vox(st, 0, 0.32, 0, 0.62, 0.64, 0.55, WOOD);
  vox(st, 0, 0.68, 0, 0.44, 0.07, 0.34, 0x9c4a4a);
  vox(st, 0.03, 0.75, 0.02, 0.38, 0.07, 0.3, 0x33507e);
  obstacle(BED.x - 1.65, BED.z - 1.15, 0.7, 0.65);
}
plant(room, 1.55, 0, -3.95, 1.6); obstacle(1.55, -3.95, 0.65, 0.65);
const touchPlant = plant(room, -5.4, 0, 3.95, 1.25); obstacle(-5.4, 3.95, 0.55, 0.55);
plant(room, 5.45, 0, 3.85, 1.35); obstacle(5.45, 3.85, 0.55, 0.55);

// ---------- ceiling light fixture (pendant; glows at night) ----------
{
  const g = new THREE.Group(); g.position.set(0.2, 0, -0.4); room.add(g);
  vox(g, 0, 4.7, 0, 0.04, 1.1, 0.04, 0x6a5a48, false); // cord going up out of frame
  vox(g, 0, 4.18, 0, 0.26, 0.09, 0.26, WOOD_D, false);
  ceilingShadeMat = new THREE.MeshBasicMaterial({ color: 0xb8ab90 });
  const shade = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.13, 0.62), ceilingShadeMat);
  shade.position.set(0, 4.08, 0); g.add(shade);
  const shade2 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.46), ceilingShadeMat);
  shade2.position.set(0, 3.98, 0); g.add(shade2);
  const glowTex = canvasTex(64, 64, (gc) => {
    const rg = gc.createRadialGradient(32, 32, 2, 32, 32, 31);
    rg.addColorStop(0, 'rgba(255,226,168,0.85)');
    rg.addColorStop(0.5, 'rgba(255,205,130,0.32)');
    rg.addColorStop(1, 'rgba(255,190,110,0)');
    gc.fillStyle = rg; gc.fillRect(0, 0, 64, 64);
  });
  ceilingGlowMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true,
    opacity: 0, depthWrite: false });
  const glow = new THREE.Sprite(ceilingGlowMat);
  glow.scale.setScalar(2.6); glow.position.set(0, 4.0, 0); g.add(glow);
}

// ---------- desk flipped toward room: chair on window side, faces +z ----------
const DESK = { x: -2.55, z: -2.72, y: 1.04 };
const CHAIR = { x: -2.55, z: -3.82 };
let mugPos = new THREE.Vector3();
let deskMug = null;
{
  const g = new THREE.Group(); room.add(g);
  vox(g, DESK.x, DESK.y, DESK.z, 3.4, 0.1, 1.25, WOOD_L);
  vox(g, DESK.x - 1.58, 0.5, DESK.z, 0.12, 1.0, 1.1, WOOD);
  vox(g, DESK.x + 1.3, 0.5, DESK.z, 0.7, 1.0, 1.1, WOOD);
  vox(g, DESK.x + 1.3, 0.78, DESK.z - 0.57, 0.56, 0.3, 0.04, WOOD_D);
  vox(g, DESK.x + 1.3, 0.4, DESK.z - 0.57, 0.56, 0.3, 0.04, WOOD_D);
  obstacle(DESK.x, DESK.z, 3.5, 1.35);
  // monitors on the room side of the desk, screens facing -z (toward chair)
  const mon = new THREE.Group(); mon.position.set(DESK.x - 0.88, DESK.y + 0.05, DESK.z + 0.3);
  mon.rotation.y = -0.08; g.add(mon);
  vox(mon, 0, 0.03, 0, 0.55, 0.06, 0.38, 0x33333d);
  vox(mon, 0, 0.26, -0.06, 0.13, 0.46, 0.09, 0x33333d);
  const scrM = screenMat = new THREE.MeshBasicMaterial({ map: screenTex });
  vox(mon, 0, 0.6, 0, 1.45, 0.82, 0.07,
    [flat(0x2a2a33), flat(0x2a2a33), flat(0x2a2a33), flat(0x2a2a33), flat(0x2a2a33), scrM]);
  // second small monitor
  const mon2 = new THREE.Group(); mon2.position.set(DESK.x + 0.95, DESK.y + 0.05, DESK.z + 0.28);
  mon2.rotation.y = 0.45; g.add(mon2);
  vox(mon2, 0, 0.03, 0, 0.4, 0.06, 0.3, 0x33333d);
  vox(mon2, 0, 0.22, -0.05, 0.11, 0.4, 0.08, 0x33333d);
  vox(mon2, 0, 0.52, 0, 1.0, 0.62, 0.07,
    [flat(0x2a2a33), flat(0x2a2a33), flat(0x2a2a33), flat(0x2a2a33), flat(0x2a2a33), scrM]);
  const kb = vox(g, DESK.x - 0.25, DESK.y + 0.07, DESK.z - 0.32, 1.05, 0.05, 0.4,
    [flat(0x3a3a44), flat(0x3a3a44), texMat(kbTex), flat(0x3a3a44), flat(0x3a3a44), flat(0x3a3a44)]);
  vox(g, DESK.x + 0.45, DESK.y + 0.08, DESK.z - 0.34, 0.14, 0.06, 0.22, 0x4a4a55);
  mugPos.set(DESK.x + 0.78, DESK.y + 0.13, DESK.z - 0.12);
  deskMug = new THREE.Group(); deskMug.position.copy(mugPos); g.add(deskMug);
  vox(deskMug, 0, 0, 0, 0.17, 0.19, 0.17, 0xc9d6e8);
  vox(deskMug, 0, 0.1, 0, 0.14, 0.02, 0.14, 0x6b4a2f);
  vox(deskMug, 0.12, 0, 0, 0.04, 0.11, 0.04, 0xc9d6e8);
  // notebook for memo-writing motion
  vox(g, DESK.x + 0.28, DESK.y + 0.07, DESK.z - 0.3, 0.52, 0.04, 0.68, 0xf3ead6);
  vox(g, DESK.x + 0.28, DESK.y + 0.1, DESK.z - 0.3, 0.46, 0.015, 0.6, 0xfaf3e2);
  // desk lamp
  vox(g, DESK.x + 1.45, DESK.y + 0.08, DESK.z + 0.35, 0.26, 0.06, 0.26, 0x8a6a3a);
  const arm1 = vox(g, DESK.x + 1.45, DESK.y + 0.45, DESK.z + 0.35, 0.06, 0.75, 0.06, 0xa87f45);
  arm1.rotation.z = 0.18;
  const shade = vox(g, DESK.x + 1.3, DESK.y + 0.88, DESK.z + 0.22, 0.32, 0.28, 0.32, 0xc9974f);
  shade.rotation.z = 0.5; shade.rotation.x = -0.3;
  const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.1, 0.17),
    deskBulbMat = new THREE.MeshBasicMaterial({ color: 0xffe2a8 }));
  bulb.position.set(DESK.x + 1.26, DESK.y + 0.8, DESK.z + 0.14); g.add(bulb);
  lampLight.position.set(DESK.x + 1.2, DESK.y + 0.85, DESK.z + 0.05);
  screenLight.position.set(DESK.x - 0.2, DESK.y + 0.7, DESK.z - 0.25);
  vox(g, DESK.x - 1.35, DESK.y + 0.1, DESK.z - 0.25, 0.38, 0.08, 0.5, 0x5d8a5a);
  vox(g, DESK.x - 1.33, DESK.y + 0.18, DESK.z - 0.25, 0.34, 0.08, 0.44, 0x9c4a4a);
  plant(g, DESK.x - 1.45, DESK.y + 0.05, DESK.z + 0.4, 0.62);
  vox(g, DESK.x - 1.25, 0.45, DESK.z + 0.25, 0.45, 0.9, 0.55, 0x2e2e38);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.75, 0.04),
    new THREE.MeshBasicMaterial({ color: 0x7fd4ff }));
  strip.position.set(DESK.x - 1.03, 0.45, DESK.z + 0.54); g.add(strip);
}

// chair (faces +z toward desk/room; backrest on -z/window side)
const chair = new THREE.Group(); chair.position.set(CHAIR.x, 0, CHAIR.z); room.add(chair);
{
  vox(chair, 0, 0.62, 0, 0.85, 0.1, 0.8, 0x5a6b8a);
  vox(chair, 0, 1.05, -0.4, 0.85, 0.85, 0.1, 0x5a6b8a);
  vox(chair, 0, 0.3, 0, 0.13, 0.56, 0.13, 0x33333d);
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2;
    const leg = vox(chair, Math.sin(a) * 0.32, 0.05, Math.cos(a) * 0.32, 0.09, 0.07, 0.45, 0x33333d);
    leg.rotation.y = a;
  }
  vox(chair, -0.5, 0.9, -0.02, 0.09, 0.07, 0.6, 0x46536e);
  vox(chair, 0.5, 0.9, -0.02, 0.09, 0.07, 0.6, 0x46536e);
  vox(chair, -0.5, 0.75, -0.22, 0.07, 0.26, 0.07, 0x33333d);
  vox(chair, 0.5, 0.75, -0.22, 0.07, 0.26, 0.07, 0x33333d);
}
obstacle(CHAIR.x, CHAIR.z, 0.95, 0.95);

// ---------- sofa (right side, faces +z/camera) + coffee table + floor lamp ----------
const SOFA = { x: 2.7, z: 1.25 };
{
  const g = new THREE.Group(); g.position.set(SOFA.x, 0, SOFA.z); room.add(g);
  const FAB = 0x5a6b8a, FAB_D = 0x4a5a78;
  vox(g, 0, 0.42, 0, 3.0, 0.55, 1.25, FAB);
  vox(g, 0, 0.95, -0.55, 3.0, 0.85, 0.3, FAB_D);
  vox(g, -1.55, 0.72, 0, 0.32, 0.85, 1.25, FAB_D);
  vox(g, 1.55, 0.72, 0, 0.32, 0.85, 1.25, FAB_D);
  vox(g, -0.72, 0.74, 0.05, 1.3, 0.14, 1.0, 0x6b7fa3);
  vox(g, 0.72, 0.74, 0.05, 1.3, 0.14, 1.0, 0x6b7fa3);
  vox(g, -1.05, 0.95, -0.35, 0.55, 0.5, 0.18, 0xc9a86a);
  vox(g, 1.1, 0.95, -0.35, 0.55, 0.5, 0.18, 0xa85a7a);
  obstacle(SOFA.x, SOFA.z, 3.5, 1.45);
  // coffee table
  const ct = new THREE.Group(); ct.position.set(SOFA.x, 0, SOFA.z + 1.55); room.add(ct);
  vox(ct, 0, 0.42, 0, 1.7, 0.09, 0.85, WOOD_L);
  [[-0.75, -0.32], [0.75, -0.32], [-0.75, 0.32], [0.75, 0.32]].forEach(([x, z]) =>
    vox(ct, x, 0.2, z, 0.1, 0.4, 0.1, WOOD));
  vox(ct, -0.4, 0.53, 0.05, 0.46, 0.12, 0.36, 0xe8dcc4);
  vox(ct, 0.35, 0.55, -0.1, 0.15, 0.17, 0.15, TERRA);
  plant(ct, 0.65, 0.47, 0.18, 0.55);
  obstacle(SOFA.x, SOFA.z + 1.55, 1.85, 1.0);
  // floor lamp
  const fl = new THREE.Group(); fl.position.set(SOFA.x + 2.1, 0, SOFA.z + 0.3); room.add(fl);
  vox(fl, 0, 0.05, 0, 0.45, 0.1, 0.45, 0x8a6a3a);
  vox(fl, 0, 1.05, 0, 0.08, 2.0, 0.08, 0xa87f45);
  const fshade = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.6, 0.55),
    floorShadeMat = new THREE.MeshBasicMaterial({ color: 0xffe2b0 }));
  fshade.position.set(0, 2.25, 0); fl.add(fshade);
  floorLampLight.position.set(SOFA.x + 2.1, 2.25, SOFA.z + 0.3);
  obstacle(SOFA.x + 2.1, SOFA.z + 0.3, 0.55, 0.55);
}

// low table + cushions (front left)
{
  const g = new THREE.Group(); g.position.set(-3.6, 0, 2.6); room.add(g);
  vox(g, 0, 0.3, 0, 1.9, 0.1, 1.05, WOOD_L);
  [[-0.82, -0.4], [0.82, -0.4], [-0.82, 0.4], [0.82, 0.4]].forEach(([x, z]) =>
    vox(g, x, 0.14, z, 0.11, 0.28, 0.11, WOOD));
  vox(g, -0.35, 0.43, -0.08, 0.5, 0.13, 0.4, 0xe8dcc4);
  vox(g, 0.4, 0.45, 0.12, 0.16, 0.18, 0.16, TERRA);
  plant(g, 0.72, 0.35, -0.28, 0.55);
  obstacle(-3.6, 2.6, 2.05, 1.2);
  vox(room, -3.6, 0.09, 3.85, 0.95, 0.18, 0.65, 0x7fa3cc);
  vox(room, -3.6, 0.09, 1.35, 0.95, 0.18, 0.65, 0xc9a86a);
  vox(room, -5.05, 0.09, 2.6, 0.65, 0.18, 0.95, 0xa85a7a);
}
// dresser / storage (right wall area, front)
{
  const g = new THREE.Group(); g.position.set(5.3, 0, 0.35); room.add(g);
  vox(g, 0, 0.85, 0, 1.1, 1.7, 2.6, WOOD);
  for (let i = 0; i < 3; i++) {
    vox(g, -0.57, 0.38 + i * 0.52, 0, 0.04, 0.42, 2.3, WOOD_D);
    vox(g, -0.6, 0.38 + i * 0.52, 0, 0.04, 0.05, 0.5, 0x5a4632);
  }
  plant(g, 0, 1.7, -0.8, 0.85);
  vox(g, 0, 1.86, 0.6, 0.5, 0.32, 0.7, NAVY);
  obstacle(5.3, 0.35, 1.25, 2.75);
}

// ---------- island kitchen (front-center; she cooks facing the camera) ----------
// fridge at the west end, then board -> stove -> sink along the island.
// She stands on the room side (north, z~2.2) facing +z, apron visible.
const KIT = { z: 2.9, topY: 1.0, fridgeX: -2.05, boardX: -1.05, stoveX: -0.2, sinkX: 0.5 };
let fridgeDoor = null, burnerMat = null, panGroup = null, panFood = null, boardFood = null;
{
  const g = new THREE.Group(); g.position.x = -0.5; room.add(g);
  const CAB = 0x8aa88f, CAB_D = 0x74917a;
  // island cabinet run x -1.0 .. 1.45
  vox(g, 0.22, 0.44, KIT.z, 2.45, 0.88, 0.86, CAB);
  vox(g, 0.22, 0.07, KIT.z + 0.4, 2.4, 0.14, 0.06, CAB_D);
  for (let i = 0; i < 3; i++) {
    const dx = -0.62 + i * 0.82;
    vox(g, dx, 0.5, KIT.z + 0.44, 0.68, 0.66, 0.03, CAB_D);
    vox(g, dx, 0.78, KIT.z + 0.47, 0.3, 0.05, 0.04, 0x5a4632);
  }
  vox(g, 0.22, 0.94, KIT.z, 2.58, 0.09, 0.98, 0xe8dcc4);   // countertop
  // sink + faucet (faucet on her side, spout over the basin)
  vox(g, 1.0, 0.97, KIT.z, 0.66, 0.05, 0.62, 0x9fb2c4);
  vox(g, 1.0, 0.99, KIT.z, 0.54, 0.04, 0.5, 0x6e8296);
  vox(g, 1.0, 1.2, KIT.z - 0.34, 0.08, 0.46, 0.08, 0xb8c4d4);
  vox(g, 1.0, 1.42, KIT.z - 0.16, 0.07, 0.07, 0.44, 0xb8c4d4);
  vox(g, 1.0, 1.34, KIT.z + 0.02, 0.07, 0.16, 0.07, 0xb8c4d4);
  // dish rack at the east end
  vox(g, 1.42, 1.02, KIT.z, 0.24, 0.06, 0.6, 0x9fb2c4);
  for (let i = 0; i < 3; i++)
    vox(g, 1.36 + i * 0.07, 1.2, KIT.z, 0.03, 0.34, 0.42, 0xf3ead6);
  // stove top + burners
  vox(g, 0.3, 0.985, KIT.z, 0.78, 0.04, 0.74, 0x33333d);
  burnerMat = new THREE.MeshBasicMaterial({ color: 0x4a3a34 });
  const burner = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.03, 0.4), burnerMat);
  burner.position.set(0.3, 1.01, KIT.z + 0.05); g.add(burner);
  vox(g, 0.3 - 0.42, 1.01, KIT.z - 0.28, 0.28, 0.03, 0.28, 0x2a2a33);
  // pot on the back burner
  vox(g, 0.3 - 0.42, 1.16, KIT.z - 0.28, 0.34, 0.28, 0.34, 0xb8c4d4);
  vox(g, 0.3 - 0.42, 1.32, KIT.z - 0.28, 0.38, 0.05, 0.38, 0x9fb2c4);
  // frying pan (handle toward her)
  panGroup = new THREE.Group();
  panGroup.position.set(0.3, 1.06, KIT.z + 0.05); g.add(panGroup);
  vox(panGroup, 0, 0.03, 0, 0.52, 0.09, 0.52, 0x2e2e38);
  vox(panGroup, 0, 0.09, 0, 0.46, 0.03, 0.46, 0x3d3d48);
  vox(panGroup, 0, 0.05, -0.42, 0.09, 0.05, 0.36, 0x22222a);
  panFood = vox(panGroup, 0, 0.12, 0, 0.4, 0.05, 0.4, 0xe8a34d);
  panFood.visible = false;
  // cutting board + ingredients
  vox(g, -0.55, 1.01, KIT.z, 0.66, 0.05, 0.62, 0xd9b98a);
  boardFood = new THREE.Group(); boardFood.position.set(-0.55, 1.04, KIT.z);
  boardFood.visible = false; g.add(boardFood);
  vox(boardFood, -0.12, 0.05, -0.08, 0.3, 0.09, 0.11, 0xe07b39);
  vox(boardFood, 0.1, 0.06, 0.1, 0.16, 0.12, 0.16, 0xf3ead6);
  vox(boardFood, -0.14, 0.05, 0.16, 0.14, 0.1, 0.14, 0x5d8a5a);
  vox(boardFood, 0.16, 0.04, -0.16, 0.12, 0.08, 0.12, 0xc0392b);
  // kettle + jars along the back edge
  vox(g, -0.95, 1.13, KIT.z - 0.28, 0.3, 0.3, 0.3, 0xb8c4d4);
  vox(g, -0.95, 1.31, KIT.z - 0.28, 0.12, 0.08, 0.12, 0x9fb2c4);
  vox(g, -0.78, 1.2, KIT.z - 0.28, 0.16, 0.07, 0.08, 0x9fb2c4);
  [[0xe5c07b, -0.15], [0xc0392b, 0.62], [0x5d8a5a, 0.76]].forEach(([c, x]) => {
    vox(g, x, 1.12, KIT.z - 0.36, 0.16, 0.26, 0.16, 0xf3ead6);
    vox(g, x, 1.1, KIT.z - 0.36, 0.17, 0.14, 0.17, c);
    vox(g, x, 1.28, KIT.z - 0.36, 0.17, 0.05, 0.17, WOOD_D);
  });
  plant(g, 1.42, 0.99, KIT.z - 0.34, 0.5);
  // fridge at the west end: shell + interior + hinged door on her side
  const FR = 0xdfe6ee, FR_D = 0xc4d0de, FZ = KIT.z;
  vox(g, -1.55, 0.98, FZ + 0.4, 0.95, 1.96, 0.08, FR_D);        // back
  vox(g, -1.55 - 0.44, 0.98, FZ, 0.07, 1.96, 0.86, FR);         // sides
  vox(g, -1.55 + 0.44, 0.98, FZ, 0.07, 1.96, 0.86, FR);
  vox(g, -1.55, 1.93, FZ, 0.95, 0.08, 0.86, FR);                // top
  vox(g, -1.55, 0.06, FZ, 0.95, 0.12, 0.86, FR_D);              // bottom
  vox(g, -1.55, 0.98, FZ + 0.34, 0.8, 1.8, 0.04, 0xf4f8fc);     // inner back
  [0.55, 1.05, 1.5].forEach(y => vox(g, -1.55, y, FZ + 0.05, 0.8, 0.04, 0.62, 0xe2ebf4));
  const fridgeFood = [[0xe07b39, 0.68, -0.2], [0x5d8a5a, 0.68, 0.14], [0xf7efdc, 1.18, -0.14],
    [0xc0392b, 1.18, 0.16], [0xe5c07b, 1.63, -0.1], [0x7fa3cc, 1.63, 0.18], [0xa85a7a, 0.3, 0.02]];
  fridgeFood.forEach(([c, y, dx]) => vox(g, -1.55 + dx, y, FZ + 0.08, 0.24, 0.24, 0.3, c));
  fridgeDoor = new THREE.Group();
  fridgeDoor.position.set(-1.55 - 0.475, 0, FZ - 0.43); g.add(fridgeDoor);
  vox(fridgeDoor, 0.475, 0.98, 0.035, 0.95, 1.92, 0.07, FR);
  vox(fridgeDoor, 0.475, 1.42, 0.03, 0.9, 0.03, 0.075, FR_D);
  vox(fridgeDoor, 0.86, 1.15, -0.03, 0.06, 0.5, 0.05, 0x9fb2c4);
  vox(fridgeDoor, 0.3, 1.0, 0.1, 0.2, 0.5, 0.05, 0xf7efdc);
  vox(fridgeDoor, 0.62, 0.55, 0.1, 0.18, 0.36, 0.05, 0xe5c07b);
  // trash bin at the east end
  vox(g, 1.78, 0.3, KIT.z, 0.48, 0.6, 0.48, 0x9fb2c4);
  vox(g, 1.78, 0.63, KIT.z, 0.52, 0.06, 0.52, 0x7e93a8);
  obstacle(-0.65, KIT.z, 4.1, 1.05);
}

// ---------- character ----------
function cmat(name) { return texMat(imgTex(name)); }
const hairSide = cmat('hair_side'), hairTop = cmat('hair_top'), hairBack = cmat('hair_back');
[hairSide, hairTop, hairBack].forEach(m => { m.emissive = new THREE.Color(0x16203c); });
const skinM = cmat('skin');
const CHAR_SCALE = 0.82;
const chara = new THREE.Group(); chara.scale.setScalar(CHAR_SCALE); room.add(chara);
const tilt = new THREE.Group(); chara.add(tilt);          // lying rotation pivot (at hips)
const hips = new THREE.Group(); tilt.add(hips);
const STAND_HIP = 1.42;

function makeLeg(side) {
  const hip = new THREE.Group(); hip.position.set(0.21 * side, 0, 0); hips.add(hip);
  const legM = cmat('pants_leg');
  vox(hip, 0, -0.31, 0, 0.34, 0.62, 0.36, [legM, legM, legM, legM, legM, legM]);
  const knee = new THREE.Group(); knee.position.set(0, -0.62, 0); hip.add(knee);
  vox(knee, 0, -0.3, 0, 0.32, 0.6, 0.34, [legM, legM, legM, legM, legM, legM]);
  const bootM = cmat('boot');
  vox(knee, 0, -0.68, 0.07, 0.3, 0.2, 0.48, [bootM, bootM, bootM, bootM, bootM, bootM]);
  return { hip, knee };
}
const legL = makeLeg(-1), legR = makeLeg(1);
const torso = new THREE.Group(); torso.position.y = 0.06; hips.add(torso);
{
  const swF = cmat('sweater_front'), swB = cmat('sweater_back'), swS = cmat('sweater_side');
  vox(torso, 0, 0.39, 0, 0.86, 0.78, 0.52, [swS, swS, swS, swS, swF, swB]);
  vox(torso, 0, 0.84, 0, 0.44, 0.18, 0.4, [swS, swS, swS, swS, swS, swS]);
}
function makeArm(side) {
  const pivot = new THREE.Group(); pivot.position.set(0.5 * side, 0.68, 0); torso.add(pivot);
  const armM = cmat('arm');
  vox(pivot, 0, -0.34, 0, 0.26, 0.72, 0.3, [armM, armM, armM, armM, armM, armM]);
  vox(pivot, 0, -0.78, 0, 0.18, 0.2, 0.2, [skinM, skinM, skinM, skinM, skinM, skinM]);
  return pivot;
}
const armL = makeArm(-1), armR = makeArm(1);
const neck = new THREE.Group(); neck.position.y = 0.92; torso.add(neck);
{
  const faceM = cmat('face_front');
  vox(neck, 0, 0.58, 0, 1.18, 1.22, 1.0, [hairSide, hairSide, hairTop, hairSide, faceM, hairBack]);
}
const eyeMat = new THREE.MeshBasicMaterial({ map: imgTex('eye'), transparent: true });
function makeEye(x) {
  const e = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.148), eyeMat);
  e.position.set(x, 0.58 + (0.5 - 425 / 610) * 1.22, 0.505);
  neck.add(e); return e;
}
const eyeL = makeEye((0.297 - 0.5) * 1.18), eyeR = makeEye((0.702 - 0.5) * 1.18);
const eyeBaseY = eyeL.position.y, eyeLX = eyeL.position.x, eyeRX = eyeR.position.x;
// book held while at the shelf (body turned toward the room, reading)
const heldBook = new THREE.Group(); heldBook.position.set(0, 0.3, 0.56);
heldBook.rotation.x = -0.5; heldBook.visible = false; torso.add(heldBook);
vox(heldBook, -0.2, 0, 0, 0.4, 0.54, 0.05, 0xf3ead6);
vox(heldBook, 0.2, 0, 0, 0.4, 0.54, 0.05, 0xf7efdc);
vox(heldBook, 0, 0, -0.045, 0.86, 0.58, 0.04, 0x9c4a4a);
const flipPage = new THREE.Group(); heldBook.add(flipPage);
vox(flipPage, 0.19, 0, 0.035, 0.38, 0.5, 0.015, 0xfaf3e2);

// ---- hand / body props (voxel boxes, shown only while in use) ----
function prop(parent, x, y, z, rx = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.x = rx;
  g.visible = false; parent.add(g); return g;
}
const phone = prop(torso, 0, 0.3, 0.56, -0.45);
vox(phone, 0, 0, 0, 0.3, 0.52, 0.05, 0x2a2a33);
const phoneScr = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.45, 0.02),
  new THREE.MeshBasicMaterial({ color: 0xbfe0f7 }));
phoneScr.position.z = -0.035; phone.add(phoneScr);
const mugHeld = prop(torso, 0, 0.32, 0.52);
vox(mugHeld, 0, 0, 0, 0.24, 0.27, 0.24, 0xc9d6e8);
vox(mugHeld, 0, 0.14, 0, 0.19, 0.03, 0.19, 0x6b4a2f);
vox(mugHeld, 0.16, 0, 0, 0.05, 0.15, 0.05, 0xc9d6e8);
const headphones = prop(neck, 0, 0.58, 0);
vox(headphones, -0.64, 0.05, 0, 0.14, 0.42, 0.4, 0x33333d);
vox(headphones, 0.64, 0.05, 0, 0.14, 0.42, 0.4, 0x33333d);
vox(headphones, -0.64, 0.05, 0, 0.16, 0.3, 0.3, 0x7fa3cc);
vox(headphones, 0.64, 0.05, 0, 0.16, 0.3, 0.3, 0x7fa3cc);
vox(headphones, -0.45, 0.68, 0, 0.5, 0.1, 0.16, 0x33333d);
vox(headphones, 0.45, 0.68, 0, 0.5, 0.1, 0.16, 0x33333d);
vox(headphones, 0, 0.76, 0, 0.55, 0.1, 0.16, 0x33333d);
const controller = prop(torso, 0, 0.16, 0.58, -0.35);
vox(controller, 0, 0, 0, 0.62, 0.2, 0.12, 0x33333d);
vox(controller, -0.36, -0.08, 0, 0.16, 0.26, 0.12, 0x2a2a33);
vox(controller, 0.36, -0.08, 0, 0.16, 0.26, 0.12, 0x2a2a33);
vox(controller, -0.14, 0.13, 0, 0.09, 0.09, 0.09, 0x55555f);
vox(controller, 0.16, 0.13, 0, 0.09, 0.09, 0.09, 0x55555f);
[0xe06c75, 0xe5c07b, 0x98c379, 0x61afef].forEach((c, i) =>
  vox(controller, 0.24 + (i % 2) * 0.11, 0.05 - Math.floor(i / 2) * 0.11, -0.07, 0.07, 0.07, 0.03, c));
const cushion = prop(torso, 0, 0.32, 0.44, -0.15);
vox(cushion, 0, 0, 0, 0.78, 0.72, 0.24, 0xc9a86a);
vox(cushion, 0, 0, 0.13, 0.6, 0.54, 0.03, 0xdbb98a);
const wateringCan = prop(armR, 0, -0.88, 0.12);
vox(wateringCan, 0, 0, 0, 0.34, 0.36, 0.34, 0x5d8a5a);
vox(wateringCan, 0, 0.24, 0, 0.2, 0.12, 0.2, 0x4d7a4a);
const spout = vox(wateringCan, 0, -0.02, 0.34, 0.09, 0.09, 0.5, 0x4d7a4a);
spout.rotation.x = 0.5;
vox(wateringCan, 0, -0.2, 0.52, 0.16, 0.1, 0.16, 0x3a6e3e);
vox(wateringCan, 0, 0.1, -0.24, 0.07, 0.3, 0.07, 0x4d7a4a);
const pencil = prop(armR, 0, -0.82, 0.1, 0.9);
vox(pencil, 0, 0, 0, 0.05, 0.34, 0.05, 0xe5c07b);
vox(pencil, 0, -0.2, 0, 0.04, 0.08, 0.04, 0x3a3230);
const craftPart = prop(torso, 0, 0.22, 0.55, -0.4);
vox(craftPart, 0, 0, 0, 0.3, 0.18, 0.06, 0xb8c4d4);
vox(craftPart, -0.08, 0.14, 0, 0.08, 0.14, 0.05, 0x9c4a4a);
vox(craftPart, 0.1, 0.12, 0, 0.07, 0.1, 0.05, 0x33507e);
// ---- cooking props ----
const apron = prop(torso, 0, 0, 0);
vox(apron, 0, 0.3, 0.285, 0.64, 0.74, 0.05, 0xe8a7b8);
vox(apron, 0, 0.74, 0.27, 0.42, 0.3, 0.05, 0xe8a7b8);
vox(apron, 0, 0.12, 0.32, 0.34, 0.2, 0.03, 0xf3c6d2);
vox(apron, -0.2, 0.92, 0.12, 0.07, 0.16, 0.3, 0xe8a7b8);
vox(apron, 0.2, 0.92, 0.12, 0.07, 0.16, 0.3, 0xe8a7b8);
const knife = prop(armR, 0, -0.86, 0.1, 1.35);
vox(knife, 0, 0.1, 0, 0.05, 0.2, 0.05, 0x7c5330);
vox(knife, 0, -0.14, 0, 0.02, 0.3, 0.11, 0xd7e0ea);
const spatula = prop(armL, 0, -0.86, 0.1, 1.1);
vox(spatula, 0, 0.08, 0, 0.045, 0.24, 0.045, 0x7c5330);
vox(spatula, 0, -0.14, 0, 0.16, 0.2, 0.03, 0x9c6a44);
const kettleHeld = prop(armR, 0, -0.92, 0.16);
vox(kettleHeld, 0, 0, 0, 0.34, 0.34, 0.34, 0xb8c4d4);
vox(kettleHeld, 0, 0.21, 0, 0.14, 0.09, 0.14, 0x9fb2c4);
vox(kettleHeld, 0, 0.05, 0.26, 0.08, 0.08, 0.24, 0x9fb2c4);
vox(kettleHeld, 0, 0.24, -0.1, 0.06, 0.2, 0.3, 0x6e8296);
const chopsticks = prop(armR, 0, -0.84, 0.1, 1.15);
vox(chopsticks, -0.035, -0.1, 0, 0.03, 0.42, 0.03, 0x7c5330);
vox(chopsticks, 0.045, -0.1, 0.02, 0.03, 0.42, 0.03, 0x8a5a34);
const fork = prop(armR, 0, -0.84, 0.1, 1.15);
vox(fork, 0, 0.02, 0, 0.045, 0.3, 0.03, 0xd7e0ea);
vox(fork, 0, -0.2, 0, 0.11, 0.12, 0.025, 0xd7e0ea);
const spoon = prop(armR, 0, -0.84, 0.1, 1.15);
vox(spoon, 0, 0.04, 0, 0.045, 0.28, 0.03, 0xd7e0ea);
vox(spoon, 0, -0.16, 0, 0.13, 0.16, 0.04, 0xd7e0ea);
// plate + per-menu food (one group, re-parented: counter -> hands -> desk -> sink)
const MENUS = {
  omurice: { utensil: 'spoon', pan: 0xf2c94c,
    steps: [['fridge', 4.5, 6.5], ['chop', 5, 8], ['fry', 6, 9], ['taste', 3, 4.5], ['plating', 3, 4.5]] },
  pasta:   { utensil: 'fork', pan: 0xe8d9a0,
    steps: [['fridge', 4.5, 6.5], ['chop', 4, 6.5], ['fry', 6, 9], ['taste', 3, 4.5], ['plating', 3, 4.5]] },
  curry:   { utensil: 'spoon', pan: 0x9a5a2e,
    steps: [['fridge', 4.5, 6.5], ['chop', 5, 8], ['fry', 7, 10], ['taste', 3, 4.5], ['plating', 3, 4.5]] },
  toast:   { utensil: 'fork', pan: 0xf7efdc,
    steps: [['fridge', 3.5, 5.5], ['fry', 5, 7.5], ['plating', 3, 4]] },
  cup:     { utensil: 'chopsticks', pan: 0xe8d9a0,
    steps: [['fridge', 3, 4.5], ['pour', 4, 6], ['wait', 4.5, 7], ['plating', 2.5, 3.5]] },
};
const plate = new THREE.Group(); plate.visible = false; room.add(plate);
vox(plate, 0, 0.025, 0, 0.54, 0.05, 0.54, 0xf7f2e6);
vox(plate, 0, 0.055, 0, 0.44, 0.03, 0.44, 0xefe6d2);
const foodGroups = {};
{
  const mk = name => { const g = new THREE.Group(); g.visible = false; plate.add(g); foodGroups[name] = g; return g; };
  let g = mk('omurice');
  vox(g, 0, 0.13, 0, 0.42, 0.15, 0.32, 0xf2c94c);
  vox(g, 0, 0.22, 0, 0.36, 0.04, 0.1, 0xc0392b);
  vox(g, 0.14, 0.1, 0.16, 0.12, 0.06, 0.1, 0x5d8a5a);
  g = mk('pasta');
  vox(g, 0, 0.11, 0, 0.42, 0.1, 0.42, 0xf0dfae);
  vox(g, -0.05, 0.18, 0.03, 0.3, 0.05, 0.3, 0xc0392b);
  vox(g, 0.1, 0.22, -0.08, 0.1, 0.05, 0.1, 0x5d8a5a);
  vox(g, -0.14, 0.21, 0.12, 0.09, 0.05, 0.09, 0xf7efdc);
  g = mk('curry');
  vox(g, -0.12, 0.11, 0, 0.24, 0.1, 0.42, 0xfaf3e2);
  vox(g, 0.13, 0.1, 0, 0.24, 0.09, 0.42, 0x8a4f26);
  vox(g, 0.13, 0.16, -0.1, 0.12, 0.05, 0.12, 0xe07b39);
  vox(g, 0.1, 0.16, 0.12, 0.1, 0.05, 0.1, 0x5d8a5a);
  g = mk('toast');
  vox(g, 0, 0.09, 0, 0.44, 0.08, 0.44, 0xe0aa6a);
  vox(g, 0, 0.15, 0, 0.34, 0.05, 0.3, 0xfaf3e2);
  vox(g, 0.02, 0.2, 0, 0.15, 0.06, 0.15, 0xf2a93c);
  g = mk('cup');
  vox(g, 0, 0.19, 0, 0.36, 0.34, 0.36, 0xe8e2d2);
  vox(g, 0, 0.2, 0, 0.37, 0.14, 0.37, 0xc0392b);
  vox(g, 0, 0.37, 0, 0.32, 0.03, 0.32, 0xf0dfae);
}
let menuName = Q.get('menu') && MENUS[Q.get('menu')] ? Q.get('menu') : 'omurice';
let carryPlate = false;
function setMenu(name) {
  menuName = name;
  for (const k in foodGroups) foodGroups[k].visible = k === name;
  if (panFood) panFood.material = flat(MENUS[name].pan);
}
function placePlate(parent, x, y, z, rx = 0) {
  if (plate.parent !== parent) parent.add(plate);
  plate.position.set(x, y, z); plate.rotation.set(rx, 0, 0);
  plate.visible = true;
}
setMenu(menuName);
// sizzle bits jumping in the pan + steam over cooking food + wash foam
const sizzle = [];
for (let i = 0; i < 9; i++) {
  const d = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.04),
    new THREE.MeshBasicMaterial({ color: i % 3 ? 0xffd98a : 0xffffff, transparent: true, opacity: 0 }));
  d.userData.phase = i / 9; room.add(d); sizzle.push(d);
}
const cookSteam = [];
for (let i = 0; i < 7; i++) {
  const s = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.055),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }));
  s.userData.phase = i / 7; room.add(s); cookSteam.push(s);
}
const foam = [];
for (let i = 0; i < 8; i++) {
  const f = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.09),
    new THREE.MeshBasicMaterial({ color: 0xf4faff, transparent: true, opacity: 0 }));
  f.userData.phase = i / 8; room.add(f); foam.push(f);
}
// water droplets while watering
const droplets = [];
for (let i = 0; i < 7; i++) {
  const d = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.09, 0.045),
    new THREE.MeshBasicMaterial({ color: 0x8fd0f7, transparent: true, opacity: 0 }));
  d.userData.phase = i / 7; room.add(d); droplets.push(d);
}

// mug steam
const steam = [];
for (let i = 0; i < 6; i++) {
  const s = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }));
  s.userData.phase = i / 6;
  room.add(s); steam.push(s);
}
// sleep Zzz
const zzz = [];
for (let i = 0; i < 3; i++) {
  const s = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.09),
    new THREE.MeshBasicMaterial({ color: 0xbcd2f0, transparent: true, opacity: 0 }));
  s.userData.phase = i / 3;
  room.add(s); zzz.push(s);
}

// ---------- pathfinding (grid A*) ----------
const CELL = 0.35, GX = Math.floor(ROOM.x * 2 / CELL), GZ = Math.floor(ROOM.z * 2 / CELL);
const blocked = new Uint8Array(GX * GZ);
function cellOf(x, z) {
  return [clamp(Math.floor((x + ROOM.x) / CELL), 0, GX - 1),
          clamp(Math.floor((z + ROOM.z) / CELL), 0, GZ - 1)];
}
for (let gz = 0; gz < GZ; gz++) for (let gx = 0; gx < GX; gx++) {
  const x = -ROOM.x + (gx + 0.5) * CELL, z = -ROOM.z + (gz + 0.5) * CELL;
  if (x < -ROOM.x + 0.45 || x > ROOM.x - 0.45 || z < -ROOM.z + 0.45 || z > ROOM.z - 0.45) {
    blocked[gz * GX + gx] = 1; continue;
  }
  for (const o of obstacles)
    if (x > o.x1 - 0.38 && x < o.x2 + 0.38 && z > o.z1 - 0.38 && z < o.z2 + 0.38) {
      blocked[gz * GX + gx] = 1; break;
    }
}
function nearestFree(x, z) {
  let [gx, gz] = cellOf(x, z);
  if (!blocked[gz * GX + gx]) return [gx, gz];
  for (let r = 1; r < 12; r++)
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const nx = gx + dx, nz = gz + dz;
      if (nx < 0 || nz < 0 || nx >= GX || nz >= GZ) continue;
      if (!blocked[nz * GX + nx]) return [nx, nz];
    }
  return [gx, gz];
}
function findPath(sx, sz, tx, tz) {
  const [ax, az] = nearestFree(sx, sz), [bx, bz] = nearestFree(tx, tz);
  const open = new Map(), came = new Map(), gs = new Map();
  const key = (x, z) => z * GX + x;
  const h = (x, z) => Math.hypot(x - bx, z - bz);
  gs.set(key(ax, az), 0); open.set(key(ax, az), h(ax, az));
  const DIRS = [[1,0,1],[-1,0,1],[0,1,1],[0,-1,1],[1,1,1.41],[1,-1,1.41],[-1,1,1.41],[-1,-1,1.41]];
  let guard = 0;
  while (open.size && guard++ < 6000) {
    let cur = null, best = 1e9;
    for (const [k, v] of open) if (v < best) { best = v; cur = k; }
    const cx = cur % GX, cz = Math.floor(cur / GX);
    if (cx === bx && cz === bz) {
      const pts = []; let k = cur;
      while (k !== undefined) {
        pts.push([-ROOM.x + (k % GX + 0.5) * CELL, -ROOM.z + (Math.floor(k / GX) + 0.5) * CELL]);
        k = came.get(k);
      }
      pts.reverse(); pts.push([tx, tz]);
      // line-of-sight shortcut
      const los = (x1, z1, x2, z2) => {
        const steps = Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 0.12);
        for (let i = 1; i < steps; i++) {
          const [gx, gz] = cellOf(lerp(x1, x2, i / steps), lerp(z1, z2, i / steps));
          if (blocked[gz * GX + gx]) return false;
        }
        return true;
      };
      const smooth = [pts[0]]; let i = 0;
      while (i < pts.length - 1) {
        let j = pts.length - 1;
        while (j > i + 1 && !los(pts[i][0], pts[i][1], pts[j][0], pts[j][1])) j--;
        smooth.push(pts[j]); i = j;
      }
      return smooth;
    }
    open.delete(cur);
    for (const [dx, dz, cost] of DIRS) {
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= GX || nz >= GZ || blocked[nz * GX + nx]) continue;
      if (dx && dz && (blocked[cz * GX + nx] || blocked[nz * GX + cx])) continue;
      const nk = key(nx, nz), ng = gs.get(cur) + cost;
      if (ng < (gs.get(nk) ?? 1e9)) {
        gs.set(nk, ng); came.set(nk, cur); open.set(nk, ng + h(nx, nz));
      }
    }
  }
  return [[tx, tz]];
}
function randomFreePoint() {
  for (let i = 0; i < 60; i++) {
    const x = rand(-ROOM.x + 0.8, ROOM.x - 0.8), z = rand(-ROOM.z + 0.8, ROOM.z - 0.8);
    const [gx, gz] = cellOf(x, z);
    if (!blocked[gz * GX + gx]) return [x, z];
  }
  return [0, 1];
}

// ---------- camera ----------
let az = 0.65, pol = 0.76, dist = 17.2;
const camTarget = new THREE.Vector3(0, 0.55, -0.1);
if (Q.get('cam')) { const [a, p, d] = Q.get('cam').split(',').map(Number); az = a; pol = p; dist = d; }
let dragging = false, px = 0, py = 0, pinchD = 0;
canvas.addEventListener('pointerdown', e => { dragging = true; px = e.clientX; py = e.clientY; });
addEventListener('pointerup', () => dragging = false);
addEventListener('pointermove', e => {
  if (!dragging) return;
  az = clamp(az - (e.clientX - px) * 0.005, -0.25, 1.4);
  pol = clamp(pol - (e.clientY - py) * 0.004, 0.45, 1.38);
  px = e.clientX; py = e.clientY;
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  dist = clamp(dist + e.deltaY * 0.02, 6, 24);
}, { passive: false });
canvas.addEventListener('touchmove', e => {
  if (e.touches.length === 2) {
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY);
    if (pinchD) dist = clamp(dist - (d - pinchD) * 0.03, 6, 24);
    pinchD = d;
  }
}, { passive: true });
canvas.addEventListener('touchend', () => pinchD = 0);
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// ---------- autonomous behavior ----------
// Activities: walk to a spot, then do something there. Similar motions,
// never quite the same: intervals / speeds / amplitudes re-rolled each time.
const ACTS = {
  // seated/standing spots face the camera side (+z, yaw ~0) so the face shows
  // durations ~2-3x the previous version; sub-motion switches extend the stay
  work:   { approach: [-0.1, -3.8], spot: [CHAIR.x, CHAIR.z + 0.08], yaw: 0, sit: 1.02, dur: [24, 42], w: 3 },
  bed:    { approach: [BED.x - 1.85, BED.z + 0.7], spot: [BED.x - 0.15, BED.z + 0.5], yaw: 0, lie: true, dur: [22, 38], w: 2 },
  sofa:   { approach: [SOFA.x - 0.7, SOFA.z + 0.87], spot: [SOFA.x - 0.7, SOFA.z + 0.02], yaw: 0, sit: 1.2, dur: [20, 34], w: 2 },
  shelf:  { approach: [-4.35, -0.7], spot: [-4.8, -1.65], yaw: 0.25, dur: [12, 20], w: 2 },
  window: { approach: [0.45, -3.65], spot: [-0.35, -3.75], yaw: 0.35, dur: [12, 20], w: 1.5 },
  table:  { approach: [-2.15, 1.35], spot: [-3.6, 1.35], yaw: 0, sit: 0.52, dur: [16, 28], w: 1.5 },
  poster: { approach: [0.4, -3.1], spot: [0.85, -3.55], yaw: 0.15, dur: [5, 9], w: 1 },
  cook:   { approach: [-0.7, 1.55], spot: [KIT.boardX, 2.18], yaw: 0, dur: [24, 36], w: 1 },
  eat:    { approach: [-0.1, -3.8], spot: [CHAIR.x, CHAIR.z + 0.08], yaw: 0, sit: 1.02, dur: [18, 30], w: 0 },
  wash:   { approach: [KIT.sinkX, 1.55], spot: [KIT.sinkX, 2.18], yaw: 0, dur: [9, 14], w: 0 },
  plant:  { approach: [-4.25, 3.15], spot: [-4.72, 3.62], yaw: -0.2, dur: [5, 9], w: 1 },
  wander: { dur: [3, 7], w: 2.5 },
};
// sub-motions per place: [name, weight, duration range]
const SUBS = {
  work:   [['type', 4, [5, 9]], ['tea', 1.6, [4, 7]], ['stare', 1.6, [4, 7]], ['note', 1.6, [5, 8]],
           ['stretchNeck', 1.2, [3.5, 5.5]], ['think', 1.2, [4, 6]], ['music', 1.8, [6, 10]],
           ['phone', 1.6, [5, 8]], ['lookAway', 0.8, [3, 4.5]]],
  bed:    [['sleep', 3, [7, 12]], ['readLie', 2.4, [6, 10]], ['phoneSide', 2, [6, 10]],
           ['sitCushion', 1.8, [6, 10]], ['prone', 1.8, [6, 10]]],
  sofa:   [['relax', 2, [5, 8]], ['read', 2.6, [6, 10]], ['game', 2.6, [6, 10]],
           ['laughCushion', 1.8, [5, 8]], ['nap', 1.6, [7, 12]], ['tea', 1.2, [4, 7]]],
  shelf:  [['read', 3, [5, 9]], ['search', 2, [4, 7]], ['swap', 1.8, [5, 8]], ['crouch', 1.6, [4, 7]]],
  window: [['gaze', 2.4, [4, 7]], ['tea', 1.6, [4, 7]], ['breathe', 1.6, [4, 6]], ['water', 1.8, [5, 8]]],
  table:  [['sit', 1.6, [4, 7]], ['snack', 2, [5, 8]], ['craft', 2.4, [6, 10]],
           ['read', 2.2, [6, 10]], ['phoneHunch', 1.8, [5, 8]]],
  poster: [['posterLook', 2, [3.5, 5.5]], ['clockLook', 2, [3.5, 5.5]], ['stretch', 1, [3, 4.5]]],
  plant:  [['touchLeaf', 3, [4, 7]], ['crouch', 1.4, [4, 6]], ['gaze', 1, [3, 5]]],
  wander: [['idle', 2.4, [3, 5]], ['stretch', 1, [3, 4.5]], ['nod', 1, [2.5, 4]],
           ['think', 1, [3.5, 5.5]], ['lookAway', 1, [3, 4.5]]],
  cook:   [['fridge', 1, [4.5, 6.5]], ['chop', 1, [5, 8]], ['fry', 1, [6, 9]],
           ['taste', 1, [3, 4.5]], ['plating', 1, [3, 4.5]], ['pour', 1, [4, 6]], ['wait', 1, [4.5, 7]]],
  eat:    [['eat', 4, [5, 9]], ['tea', 1.2, [4, 6]], ['lookAway', 0.7, [3, 4.5]], ['stare', 0.8, [4, 6]]],
  wash:   [['wash', 1, [6, 9]], ['putaway', 1, [3, 4.5]]],
};
let mode = 'act';            // 'walk' | 'act'
let seqList = null, seqI = 0;  // sequential sub-motions (cook / wash)
let actName = 'wander', actT = 0, actDur = 5, actDurCap = 5, subT = 0, subName = '', subDur = 5;
let path = [], pathI = 0, walkPhase = 0, walkSpeed = 1.5, moving = 0, moveAmt = 0;
let pos = new THREE.Vector2(0.5, 1.2), yaw = 0.4;
let sitAmt = 0, lieAmt = 0, sitHipY = 1.02, lieHipY = 0.88;
let rollAmt = 0, proneAmt = 0, crouchAmt = 0, walkPhone = false;
let blinkT = rand(1.5, 4), blinkPhase = -1;
let gaze = { x: 0, y: 0 }, gazeTarget = { x: 0, y: 0 }, nextGaze = 0;
let breathRate = 1.1, typeRate = 9, typeAmp = 0.07, paramTimer = 0;
const SPEED = parseFloat(Q.get('speed') || '1');

// pose targets implied by the current act + sub-motion
function poseTargets() {
  const a = ACTS[actName];
  const pt = { sit: a.sit ? 1 : 0, lie: a.lie ? 1 : 0, roll: 0, prone: 0, crouch: 0,
               sitHipY: a.sit || sitHipY, lieHipY: 0.88, spot: a.spot || null, yaw: a.yaw };
  if (actName === 'bed') {
    if (subName === 'sitCushion') { pt.sit = 1; pt.lie = 0; pt.sitHipY = 0.98; pt.spot = [BED.x - 0.15, BED.z - 0.55]; }
    if (subName === 'phoneSide') { pt.roll = 1; pt.lieHipY = 1.0; }
    if (subName === 'prone') { pt.prone = 1; pt.yaw = Math.PI; pt.spot = [BED.x - 0.15, BED.z + 0.35]; }
  }
  if (actName === 'sofa' && subName === 'nap') {
    // lie along the sofa's long axis (x), head toward the west armrest/cushion
    pt.sit = 0; pt.lie = 1; pt.lieHipY = 1.04;
    pt.spot = [SOFA.x + 0.15, SOFA.z + 0.1]; pt.yaw = Math.PI / 2;
  }
  if (subName === 'crouch') pt.crouch = 1;
  if (actName === 'window' && subName === 'water') { pt.spot = [-1.6, -3.72]; pt.yaw = 0.15; }
  if (actName === 'cook' || actName === 'wash') {
    const spots = { fridge: [-1.42, 2.08], chop: [KIT.boardX, 2.18], fry: [KIT.stoveX, 2.18],
      pour: [-0.62, 2.18], wait: [-0.62, 2.12], taste: [KIT.stoveX, 2.18], plating: [-0.62, 2.18],
      wash: [KIT.sinkX, 2.18], putaway: [0.8, 2.18] };
    if (spots[subName]) pt.spot = spots[subName];
    pt.yaw = subName === 'fridge' ? -0.3 : 0;
  }
  return pt;
}
function pickSub(exclude) {
  const list = SUBS[actName] || SUBS.wander;
  let total = 0;
  for (const e of list) if (e[0] !== exclude || list.length === 1) total += e[1];
  let r = rnd() * total;
  for (const e of list) {
    if (e[0] === exclude && list.length > 1) continue;
    r -= e[1];
    if (r <= 0) return e;
  }
  return list[0];
}
function setSub(name, durRange) {
  subName = name; subT = 0;
  if (seqList) { const i = seqList.findIndex(e => e[0] === name); if (i >= 0) seqI = i; }
  subDur = durRange ? rand(durRange[0], durRange[1]) : rand(4, 7);
  if (name === 'lookAway') gazeTarget = { x: pick([-1, 1]) * rand(0.7, 1), y: rand(-0.4, 0.5) };
}
function mealWeight(hour) {  // cooking peaks around breakfast / lunch / dinner
  const peak = (c, w) => Math.exp(-Math.pow((hour - c) / w, 2));
  return 0.25 + 3.2 * peak(7.5, 1.1) + 3.6 * peak(12, 1.2) + 3.8 * peak(18.6, 1.4);
}
function chooseAct(exclude) {
  const names = Object.keys(ACTS).filter(n => n !== exclude && ACTS[n].w > 0);
  const wOf = n => n === 'cook' ? ACTS[n].w * mealWeight(currentHour()) : ACTS[n].w;
  let total = 0; for (const n of names) total += wOf(n);
  let r = rnd() * total;
  for (const n of names) { r -= wOf(n); if (r <= 0) return n; }
  return 'wander';
}
// The strip between the sofa front and the coffee table is too narrow for
// the pathfinding grid (inflated obstacles overlap there), so sofa trips
// route through a hand-picked entry corner, then walk the strip in front
// of the sofa to the seat. Without this she stopped far west of the sofa
// and slid sideways into the seat.
const SOFA_FRONT_Z = SOFA.z + 0.87;
function sofaEntry() {
  // west end only: the east/south-east pocket is sealed off by inflated
  // obstacles (sofa + coffee table + lamp + dresser), so A* cannot route
  // through it and would fall back to a straight line through furniture.
  return [[0.4, 1.3], [0.4, SOFA_FRONT_Z]];
}
function goAct(name) {
  const prevAct = actName, prevMode = mode;
  actName = name; subName = ''; seqList = null;
  if (name === 'eat' || name === 'wash') carryPlate = true;
  else if (name !== 'cook') { carryPlate = false; plate.visible = false; }
  if (carryPlate) placePlate(torso, 0, 0.3, 0.56, -0.08);
  walkPhone = !carryPlate && rnd() < 0.3;   // sometimes walks while looking at the phone
  const a = ACTS[name];
  const dest = name === 'wander' ? randomFreePoint() : a.approach;
  if (name === 'sofa') {
    const via = sofaEntry();
    path = [...findPath(pos.x, pos.y, via[0][0], via[0][1]), via[1], dest];
  } else if (prevAct === 'sofa' && prevMode === 'act') {
    // leave the same way: out to the strip in front, then around a corner
    const via = sofaEntry();
    path = [[pos.x, SOFA_FRONT_Z], via[1], via[0],
            ...findPath(via[0][0], via[0][1], dest[0], dest[1])];
  } else {
    path = findPath(pos.x, pos.y, dest[0], dest[1]);
  }
  pathI = 0; mode = 'walk';
  walkSpeed = rand(1.25, 1.75) * (walkPhone ? 0.8 : 1);
}
function startAct() {
  mode = 'act'; actT = 0;
  const a = ACTS[actName];
  seqList = null;
  if (actName === 'cook') {
    if (!Q.get('menu')) setMenu(pick(Object.keys(MENUS)));
    seqList = MENUS[menuName].steps.map(e => [...e]);
    if (rnd() < 0.4 && menuName !== 'cup' && menuName !== 'toast')
      seqList.splice(seqList.length - 1, 0, ['fry', 4, 6]);  // a bit more frying
    plate.visible = false;
  } else if (actName === 'wash') {
    seqList = [['wash', 6, 9], ['putaway', 3, 4.5]];
  } else if (actName === 'eat') {
    carryPlate = false;
    placePlate(room, DESK.x + 0.38, DESK.y + 0.1, DESK.z - 0.48);
  }
  if (seqList) {
    seqI = 0;
    actDur = seqList.reduce((sum, e) => sum + (e[1] + e[2]) / 2, 0);
    actDurCap = actDur * 1.3;
    setSub(seqList[0][0], [seqList[0][1], seqList[0][2]]);
  } else {
    actDur = rand(a.dur[0], a.dur[1]);
    actDurCap = actDur * 1.6;
    const e = pickSub('');
    setSub(e[0], e[2]);
  }
}
// ---- initial scene: depends on the real time of day + randomness ----
// Opening the page should not always start at the desk. The first activity
// is picked with hour-of-day tendencies (deep night: mostly in bed, morning:
// desk/window/table, evening: sofa, ...) blended smoothly between keyframes,
// plus a random draw, and she starts already there, partway through the stay.
// ?seed= / ?act= keep the old reproducible behaviour for screenshots/tests.
const DEBUG_START = Q.get('seed') !== null || Q.get('act') !== null;
if (!DEBUG_START) {
  // room layout above stays deterministic; only behaviour varies per open
  reseed(((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 4294967296)) >>> 0);
}
function startHour() {
  if (Q.get('hour') !== null && isFinite(parseFloat(Q.get('hour'))))
    return ((parseFloat(Q.get('hour')) % 24) + 24) % 24;
  const n = new Date();
  return n.getHours() + n.getMinutes() / 60 + n.getSeconds() / 3600;
}
// weights per activity by hour: [hour, work, bed, sofa, shelf, window, table, poster, plant, wander, cook]
const INIT_W = [
  [0,    1.2, 14, 1.0, 0.3, 0.2, 0.5, 0.1, 0.1, 0.6, 0.2],
  [5,    1.2, 12, 1.0, 0.3, 0.4, 0.6, 0.1, 0.1, 0.7, 0.4],
  [6,    1.5,  8, 1.0, 0.5, 2.0, 1.5, 0.3, 0.3, 1.0, 1.8],
  [7,    3.0,  3, 1.5, 1.0, 2.5, 2.5, 0.5, 0.5, 1.5, 4.2],
  [9,    6.0, 0.5, 1.5, 1.5, 1.0, 2.0, 0.6, 0.6, 1.5, 1.0],
  [12,   4.0, 0.8, 2.5, 1.5, 1.0, 3.0, 0.6, 0.6, 1.5, 4.6],
  [15,   5.0, 0.6, 2.0, 1.5, 1.0, 2.0, 0.6, 0.6, 1.5, 1.0],
  [17,   3.0, 0.5, 3.0, 1.5, 2.5, 2.0, 0.6, 0.6, 1.5, 3.2],
  [19,   2.5, 1.0, 4.0, 1.5, 0.8, 2.5, 0.5, 0.5, 1.2, 4.0],
  [21,   3.5, 2.0, 3.0, 1.2, 0.5, 2.0, 0.4, 0.4, 1.0, 1.4],
  [23,   2.0, 7.0, 1.5, 0.5, 0.3, 0.8, 0.2, 0.2, 0.6, 0.4],
  [24,   1.2, 14, 1.0, 0.3, 0.2, 0.5, 0.1, 0.1, 0.6, 0.2],
];
const INIT_NAMES = ['work', 'bed', 'sofa', 'shelf', 'window', 'table', 'poster', 'plant', 'wander', 'cook'];
function pickInitialAct(hour) {
  let i = 0;
  while (i < INIT_W.length - 2 && hour >= INIT_W[i + 1][0]) i++;
  const A = INIT_W[i], B = INIT_W[i + 1];
  const f = clamp((hour - A[0]) / (B[0] - A[0]), 0, 1);
  const ws = INIT_NAMES.map((_, k) => lerp(A[k + 1], B[k + 1], f));
  let r = rnd() * ws.reduce((s, w) => s + w, 0);
  for (let k = 0; k < ws.length; k++) { r -= ws[k]; if (r <= 0) return INIT_NAMES[k]; }
  return 'wander';
}
// first sub-motion also leans with the hour (night bed = asleep, etc.)
function pickInitialSub(hour) {
  const list = SUBS[actName] || SUBS.wander;
  const night = hour >= 23 || hour < 5.5;
  const mult = e => {
    if (actName === 'bed' && e[0] === 'sleep') return night ? 8 : (hour < 8 ? 2.5 : 0.5);
    if (actName === 'bed' && night) return 0.35;
    if (actName === 'sofa' && e[0] === 'nap') return (hour >= 13 && hour < 17) || hour >= 22 ? 2.2 : 0.6;
    if (actName === 'work' && e[0] === 'type') return 1.6;
    return 1;
  };
  let r = rnd() * list.reduce((s, e) => s + e[1] * mult(e), 0);
  for (const e of list) { r -= e[1] * mult(e); if (r <= 0) return e; }
  return list[0];
}
let initInfo = null;
if (Q.get('act') && ACTS[Q.get('act')]) {
  goAct(Q.get('act'));
  // screenshot helper: start already at the activity
  const a = ACTS[actName];
  startAct(); actDur = 9999; actDurCap = 9999;
  if (Q.get('sub')) { setSub(Q.get('sub')); subDur = 9999; }
  const pt = poseTargets();
  if (pt.spot) { pos.set(pt.spot[0], pt.spot[1]); yaw = pt.yaw ?? a.yaw ?? 0; }
  sitAmt = pt.sit; lieAmt = pt.lie; rollAmt = pt.roll; proneAmt = pt.prone; crouchAmt = pt.crouch;
  sitHipY = pt.sitHipY; lieHipY = pt.lieHipY;
  initInfo = { act: actName, sub: subName, hour: startHour(), debug: true };
} else if (DEBUG_START) { // ?seed= only: previous deterministic start
  goAct('work');
  initInfo = { act: actName, sub: subName, hour: startHour(), debug: true };
} else {
  const hour = startHour();
  const first = pickInitialAct(hour);
  const night = hour >= 23 || hour < 5.5;
  if (!night && rnd() < 0.15) {
    // occasionally caught mid-walk on the way somewhere
    const p = randomFreePoint();
    pos.set(p[0], p[1]); yaw = rand(-Math.PI, Math.PI);
    goAct(first);
  } else {
    actName = first; subName = '';
    if (actName === 'cook' && rnd() < 0.35) actName = 'eat';  // already at the desk eating
    startAct();
    if (actName === 'cook' && seqList) {
      const i = Math.floor(rnd() * seqList.length);
      seqI = i; setSub(seqList[i][0], [seqList[i][1], seqList[i][2]]);
      actT = seqList.slice(0, i).reduce((sum, e) => sum + (e[1] + e[2]) / 2, 0);
    } else {
      const e = pickInitialSub(hour);
      setSub(e[0], e[2]);
    }
    // already partway through the stay / sub-motion, so no two opens match
    actT = Math.max(actT, actDur * rand(0, 0.65)) * (actName === 'cook' ? 0.9 : 1);
    subT = subDur * rand(0, 0.8);
    const pt = poseTargets();
    if (pt.spot) {
      pos.set(pt.spot[0] + rand(-0.04, 0.04), pt.spot[1] + rand(-0.04, 0.04));
      yaw = (pt.yaw ?? ACTS[actName].yaw ?? 0) + rand(-0.15, 0.15);
    } else { // wander: stand somewhere free, facing roughly the camera
      const p = randomFreePoint();
      pos.set(p[0], p[1]); yaw = rand(-0.6, 0.6);
    }
    sitAmt = pt.sit; lieAmt = pt.lie; rollAmt = pt.roll; proneAmt = pt.prone; crouchAmt = pt.crouch;
    sitHipY = pt.sitHipY; lieHipY = pt.lieHipY;
  }
  blinkT = rand(0.4, 4.5);
  initInfo = { act: actName, sub: subName, hour, debug: false };
}
window.__room = {
  state: () => ({ mode, actName, subName, pos: [pos.x, pos.y], yaw, sitAmt, lieAmt, menu: menuName, carryPlate, init: initInfo }),
  go: name => { sitAmt = 0; lieAmt = 0; rollAmt = 0; proneAmt = 0; crouchAmt = 0; goAct(name); },
  setSub: name => setSub(name),
  acts: () => Object.keys(ACTS),
  subs: () => Object.fromEntries(Object.entries(SUBS).map(([k, v]) => [k, v.map(e => e[0])])),
  teleport: (x, z) => { pos.set(x, z); },
};

// ---------- time of day: window view + sunlight + ceiling light ----------
// ?hour=7.5 fixes the time for screenshots; otherwise real local time.
const FIXED_HOUR = Q.get('hour') !== null ? parseFloat(Q.get('hour')) : null;
function currentHour() {
  if (FIXED_HOUR !== null && isFinite(FIXED_HOUR)) return ((FIXED_HOUR % 24) + 24) % 24;
  const n = new Date();
  return n.getHours() + n.getMinutes() / 60 + n.getSeconds() / 3600;
}
// keyframes: sun/ambient/ceiling intensity+color, darkness, sky + bg colors
const TOD = [
  // hour, sunI, sunCol,   ambI, ambCol,   ceil, dark, skyTop,   skyMid,   skyHor,   bg
  [0,    0,    0xffd9a0, 0.34, 0xffd9b0, 1,    1,    '#0b1026', '#16204a', '#2a3560', '#14101f'],
  [4.5,  0,    0xffd9a0, 0.34, 0xffd9b0, 1,    1,    '#0b1026', '#16204a', '#2a3560', '#14101f'],
  [5.5,  0.15, 0xff9a5c, 0.46, 0xf7c9a8, 0.85, 0.8,  '#2c3a6e', '#7a5a8c', '#f2a56b', '#241c30'],
  [6.5,  1.15, 0xffb066, 0.72, 0xffe0bd, 0.35, 0.35, '#5a86c8', '#e8a37c', '#ffd9a0', '#2e2a3e'],
  [8,    1.9,  0xffd9a0, 1.0,  0xffe8cc, 0,    0,    '#7ec3ee', '#bfe3f7', '#ffe9bd', '#2a2438'],
  [12,   2.3,  0xfff2dd, 1.12, 0xfff0da, 0,    0,    '#5fb2ec', '#a8dcf7', '#e8f6ff', '#2a2438'],
  [16,   2.0,  0xffe3ae, 1.05, 0xffe8cc, 0,    0,    '#6fb6e8', '#c4e2f2', '#ffe3b0', '#2a2438'],
  [17.5, 1.5,  0xffc06a, 0.86, 0xffdfba, 0.15, 0.1,  '#5a7fc0', '#e8a56b', '#ffcf8a', '#2c2638'],
  [18.5, 0.7,  0xff8a4d, 0.62, 0xf7c49b, 0.55, 0.45, '#3a4478', '#c96a6e', '#ff9a5c', '#262033'],
  [19.5, 0.08, 0xff7a4d, 0.44, 0xe8bfa5, 0.9,  0.85, '#1c2447', '#4a4470', '#b06a6e', '#1a1626'],
  [20.5, 0,    0xffd9a0, 0.34, 0xffd9b0, 1,    1,    '#0b1026', '#16204a', '#2a3560', '#14101f'],
  [24,   0,    0xffd9a0, 0.34, 0xffd9b0, 1,    1,    '#0b1026', '#16204a', '#2a3560', '#14101f'],
];
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
let lastSkyHour = -1, lastClockMin = -1;
function applyTimeOfDay(hour) {
  let i = 0;
  while (i < TOD.length - 2 && hour >= TOD[i + 1][0]) i++;
  const A = TOD[i], B = TOD[i + 1];
  const raw = clamp((hour - A[0]) / (B[0] - A[0]), 0, 1);
  const t = raw * raw * (3 - 2 * raw); // smoothstep between keyframes
  darkness = lerp(A[6], B[6], t);
  lampBoost = 1 + darkness * 0.9;
  // sun: arcs across the window (behind back wall), low+orange at both ends
  sun.intensity = lerp(A[1], B[1], t);
  sun.color.lerpColors(_c1.setHex(A[2]), _c2.setHex(B[2]), t);
  const dayT = clamp((hour - 6) / 12, 0, 1);
  sun.position.set(lerp(-8.5, 5.5, dayT), 2.2 + Math.sin(dayT * Math.PI) * 9.5, -7.5);
  sun.castShadow = sun.intensity > 0.03;
  ambient.intensity = lerp(A[3], B[3], t);
  ambient.color.lerpColors(_c1.setHex(A[4]), _c2.setHex(B[4]), t);
  // ceiling light takes over at night: warm, from above
  const ceil = lerp(A[5], B[5], t);
  ceilingLight.intensity = ceil * 50;
  ceilingLight.castShadow = ceil > 0.03;
  if (ceilingShadeMat) ceilingShadeMat.color.lerpColors(
    _c1.setHex(0xb8ab90), _c2.setHex(0xffe6b8), ceil);
  if (ceilingGlowMat) ceilingGlowMat.opacity = ceil * 0.5;
  floorLampLight.intensity = 10 * lampBoost;
  if (deskBulbMat) deskBulbMat.color.setHex(0xffe2a8).multiplyScalar(0.9 + darkness * 0.55);
  if (floorShadeMat) floorShadeMat.color.setHex(0xffe2b0).multiplyScalar(0.9 + darkness * 0.55);
  if (screenMat) screenMat.color.setScalar(0.85 + darkness * 0.45);
  scene.background.lerpColors(
    _c1.set(A[10]), _c2.set(B[10]), t);
  // redraw window view + clock at most every ~30s of clock time
  if (Math.abs(hour - lastSkyHour) > 0.008) {
    lastSkyHour = hour;
    drawSky(hour, {
      dark: darkness,
      skyTop: mixCss(A[7], B[7], t), skyMid: mixCss(A[8], B[8], t),
      skyHor: mixCss(A[9], B[9], t),
    });
  }
  const mins = Math.floor(hour * 60);
  if (mins !== lastClockMin) { lastClockMin = mins; drawClock(hour); }
}

const clock = new THREE.Clock();
// random phase so breathing / sway / page-flip cycles differ every open
let time = DEBUG_START ? 0 : rand(0, 3600);

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05) * SPEED;
  time += dt;
  const t = time;

  paramTimer -= dt;
  if (paramTimer <= 0) {
    paramTimer = rand(3, 6);
    breathRate = rand(0.85, 1.35); typeRate = rand(6.5, 11.5); typeAmp = rand(0.04, 0.1);
  }

  // ----- mode logic -----
  moving = 0;
  if (mode === 'walk') {
    // stand up / get up first
    sitAmt = Math.max(0, sitAmt - dt * 1.6);
    lieAmt = Math.max(0, lieAmt - dt * 1.2);
    rollAmt = Math.max(0, rollAmt - dt * 1.6);
    proneAmt = Math.max(0, proneAmt - dt * 1.6);
    crouchAmt = Math.max(0, crouchAmt - dt * 2.2);
    if (sitAmt <= 0.01 && lieAmt <= 0.01) {
      let remain = walkSpeed * dt;
      while (remain > 0 && pathI < path.length) {
        const [tx, tz] = path[pathI];
        const dx = tx - pos.x, dz = tz - pos.y, d = Math.hypot(dx, dz);
        if (d < 0.06) { pathI++; continue; }
        const step = Math.min(d, remain);
        pos.x += dx / d * step; pos.y += dz / d * step;
        yaw = angLerp(yaw, Math.atan2(dx, dz), Math.min(1, dt * 7));
        walkPhase += step * 1.9;  // slower stride cycle
        moving = 1; remain -= step;
        if (step >= d) pathI++;
      }
      if (pathI >= path.length) startAct();
    }
  } else {
    actT += dt; subT += dt;
    const pt = poseTargets();
    sitHipY = pt.sitHipY; lieHipY = pt.lieHipY;
    let settling = false;
    if (pt.spot) {
      const spotDist = Math.hypot(pt.spot[0] - pos.x, pt.spot[1] - pos.y);
      // arriving at the sofa: step in standing until close to the seat,
      // only then start sitting/lying (no long slide into place). Sub-motion
      // switches while already seated/lying keep the old scoot.
      settling = actName === 'sofa' && spotDist > 0.42 && sitAmt < 0.5 && lieAmt < 0.5;
      if (settling) {
        const dx = pt.spot[0] - pos.x, dz = pt.spot[1] - pos.y;
        const step = Math.min(spotDist, dt * 1.15);
        pos.x += dx / spotDist * step; pos.y += dz / spotDist * step;
        yaw = angLerp(yaw, Math.atan2(dx, dz), Math.min(1, dt * 6));
        moving = 1; walkPhase += step * 1.9;
      } else {
        pos.x = lerp(pos.x, pt.spot[0], Math.min(1, dt * 3.5));
        pos.y = lerp(pos.y, pt.spot[1], Math.min(1, dt * 3.5));
        yaw = angLerp(yaw, pt.yaw ?? 0, Math.min(1, dt * 4));
        if (spotDist > 0.16 && sitAmt < 0.3 && lieAmt < 0.3) {
          moving = 1; walkPhase += dt * 2.6;
        }
      }
    } else {
      yaw = angLerp(yaw, 0.45, Math.min(1, dt * 1.6));  // idle: turn to camera side
    }
    const approach = (v, target, rate) => clamp(v + clamp(target - v, -dt * rate, dt * rate), 0, 1);
    sitAmt = approach(sitAmt, settling ? 0 : pt.sit, 1.8);
    lieAmt = approach(lieAmt, settling ? 0 : pt.lie, 1.3);
    rollAmt = approach(rollAmt, pt.roll, 1.4);
    proneAmt = approach(proneAmt, pt.prone, 1.4);
    crouchAmt = approach(crouchAmt, pt.crouch, 2.4);
    // sub-motion switching; each switch extends the stay a little.
    // cook / wash run their steps in order instead of randomly.
    if (subT >= subDur && actT < actDur) {
      if (seqList && seqI < seqList.length - 1) {
        seqI++;
        setSub(seqList[seqI][0], [seqList[seqI][1], seqList[seqI][2]]);
      } else if (!seqList) {
        const e = pickSub(subName);
        setSub(e[0], e[2]);
        actDur = Math.min(actDurCap, actDur + rand(1.0, 2.6));
      }
    }
    if (actT >= actDur) {
      if (actName === 'cook') goAct('eat');        // carry the plate to the desk
      else if (actName === 'eat') goAct('wash');   // carry it back and wash up
      else goAct(chooseAct(actName));
    }
  }
  const subEnv = clamp(Math.sin(clamp(subT / Math.max(subDur, 0.01), 0, 1) * Math.PI), 0, 1);
  const pulse = (period, width = 0.3) => {  // smooth 0..1 bump once per period
    const ph = (t % period) / period;
    return ph < width ? Math.sin(ph / width * Math.PI) : 0;
  };

  // ----- prop visibility -----
  const inAct = mode === 'act';
  const bookSubs = ['read', 'readLie'];
  heldBook.visible = inAct && (bookSubs.includes(subName) ||
    (actName === 'shelf' && subName === 'swap' && (subT % 4) > 2));
  if (heldBook.visible) {
    if (subName === 'readLie') { heldBook.position.set(0, 1.28, 0.72); heldBook.rotation.x = -1.15; }
    else { heldBook.position.set(0, 0.3, 0.56); heldBook.rotation.x = -0.5; }
    const fp = (t % 4.6) / 4.6;
    flipPage.rotation.y = fp < 0.14 ? -Math.sin(fp / 0.14 * Math.PI) * 2.6 : 0;
  }
  phone.visible = (inAct && ['phone', 'phoneSide', 'phoneHunch'].includes(subName)) ||
    (mode === 'walk' && walkPhone && moving > 0);
  if (phone.visible) {
    if (subName === 'phoneSide') { phone.position.set(0.1, 1.15, 0.62); phone.rotation.x = -1.2; }
    else { phone.position.set(0, 0.3, 0.56); phone.rotation.x = -0.45; }
  }
  mugHeld.visible = inAct && subName === 'tea';
  if (mugHeld.visible) mugHeld.position.x = 0;
  if (deskMug) deskMug.visible = !(inAct && actName === 'work' && subName === 'tea');
  headphones.visible = inAct && subName === 'music';
  controller.visible = inAct && subName === 'game';
  cushion.visible = inAct && ['sitCushion', 'laughCushion'].includes(subName);
  wateringCan.visible = inAct && subName === 'water';
  pencil.visible = inAct && subName === 'note';
  craftPart.visible = inAct && subName === 'craft';
  apron.visible = actName === 'cook' || actName === 'wash';
  knife.visible = inAct && actName === 'cook' && subName === 'chop';
  spatula.visible = inAct && actName === 'cook' && subName === 'fry';
  kettleHeld.visible = inAct && actName === 'cook' && subName === 'pour';
  const utensil = MENUS[menuName].utensil;
  chopsticks.visible = inAct && ((actName === 'eat' && subName === 'eat' && utensil === 'chopsticks'));
  fork.visible = inAct && actName === 'eat' && subName === 'eat' && utensil === 'fork';
  spoon.visible = inAct && ((actName === 'eat' && subName === 'eat' && utensil === 'spoon') ||
    (actName === 'cook' && subName === 'taste'));
  // kitchen state tied to the cooking phase
  const frying = inAct && actName === 'cook' && (subName === 'fry' || subName === 'taste');
  panFood.visible = frying;
  if (burnerMat) burnerMat.color.setHex(frying ? 0xff7a33 : 0x4a3a34);
  boardFood.visible = inAct && actName === 'cook' && subName === 'chop';
  if (boardFood.visible) {
    const shrink = 1 - clamp(subT / Math.max(subDur, 0.01), 0, 1) * 0.45;
    boardFood.scale.setScalar(shrink);
  }
  if (fridgeDoor) {
    let doorEnv = 0;
    if (inAct && actName === 'cook' && subName === 'fridge') {
      const ph = clamp(subT / Math.max(subDur, 0.01), 0, 1);
      doorEnv = clamp(Math.min(ph / 0.18, (1 - ph) / 0.18), 0, 1);
    }
    fridgeDoor.rotation.y += (1.85 * doorEnv - fridgeDoor.rotation.y) * Math.min(1, dt * 7);
  }
  if (inAct && actName === 'cook' && (subName === 'plating' || subName === 'wait' || subName === 'pour'))
    placePlate(room, -0.62, KIT.topY, KIT.z - 0.05);
  if (inAct && actName === 'wash' && subName === 'wash')
    placePlate(room, KIT.sinkX, 1.06, KIT.z, 0.5);
  if (inAct && actName === 'wash' && subName === 'putaway')
    placePlate(room, 0.92, 1.06, KIT.z, -1.2);

  // ----- pose -----
  const sleeping = inAct && lieAmt > 0.6 && ['sleep', 'nap'].includes(subName);
  const breath = Math.sin(t * breathRate * Math.PI * 2 * 0.28) * (sleeping ? 0.6 : 1);
  moveAmt += ((moving ? 1 : 0) - moveAmt) * Math.min(1, dt * 6);
  const walkSwing = Math.sin(walkPhase * Math.PI) * moveAmt;
  const bob = Math.abs(Math.cos(walkPhase * Math.PI)) * 0.055 * moveAmt;

  chara.position.set(pos.x, bob * CHAR_SCALE, pos.y);
  chara.rotation.y = yaw;
  // 'ZYX': roll (z) applies after lying down (x), i.e. around the body's
  // long axis. 'YXZ' rolled around the standing front axis first, which
  // swung the whole body sideways (phoneSide head hanging off the bed).
  tilt.rotation.order = 'ZYX';
  tilt.rotation.x = -Math.PI / 2 * ease(clamp(lieAmt, 0, 1)) * (1 - proneAmt * 2);
  tilt.rotation.z = (rollAmt * 1.25 + proneAmt * 0) * ease(clamp(lieAmt, 0, 1));
  const hipY = lerp(lerp(STAND_HIP, sitHipY, ease(clamp(sitAmt, 0, 1))),
    lieHipY, ease(clamp(lieAmt, 0, 1))) - crouchAmt * 0.52;
  tilt.position.y = hipY;
  hips.position.y = breath * 0.012 * (1 - sitAmt);
  hips.rotation.z = moveAmt > 0.03 ? Math.sin(walkPhase * Math.PI) * 0.038 * moveAmt
    : Math.sin(t * 0.53) * 0.012 + Math.sin(t * 0.31 + 1.7) * 0.01;

  // legs
  const crossLegged = inAct && (actName === 'table' || subName === 'sitCushion');
  const sitThigh = -1.5 * sitAmt - 0.95 * crouchAmt, sitKnee = 1.48 * sitAmt + 1.85 * crouchAmt;
  legL.hip.rotation.x = sitThigh + walkSwing * 0.55 * (1 - sitAmt) * (1 - lieAmt) * (1 - crouchAmt);
  legR.hip.rotation.x = sitThigh - walkSwing * 0.55 * (1 - sitAmt) * (1 - lieAmt) * (1 - crouchAmt);
  legL.hip.rotation.y = crossLegged ? 0.55 * sitAmt : 0;
  legR.hip.rotation.y = crossLegged ? -0.55 * sitAmt : 0;
  legL.knee.rotation.x = sitKnee + Math.max(0, -Math.cos(walkPhase * Math.PI)) * 0.6 * moveAmt;
  legR.knee.rotation.x = sitKnee + Math.max(0, Math.cos(walkPhase * Math.PI)) * 0.6 * moveAmt;
  if (inAct && sitAmt > 0.8 && actName !== 'work' && !crossLegged) {  // shin swing while seated
    const sw = clamp(Math.sin(t * 0.37 + 2) * 2 - 0.6, 0, 1);
    legL.knee.rotation.x += Math.sin(t * 2.6) * 0.16 * sw;
    legR.knee.rotation.x += Math.sin(t * 2.6 + Math.PI) * 0.12 * sw;
  }
  if (inAct && subName === 'prone') {  // feet pattering behind
    legL.knee.rotation.x = 0.55 + Math.sin(t * 3.4) * 0.45;
    legR.knee.rotation.x = 0.55 + Math.sin(t * 3.4 + Math.PI) * 0.45;
  }
  if (inAct && actName === 'sofa' && subName === 'nap') {
    // knees bent, feet tucked: she is longer than the seat, so curl up a
    // little instead of poking into the east armrest
    const curl = ease(clamp(lieAmt, 0, 1));
    legL.hip.rotation.x += -0.4 * curl; legR.hip.rotation.x += -0.3 * curl;
    legL.knee.rotation.x += 0.85 * curl; legR.knee.rotation.x += 0.7 * curl;
  }

  // torso / head / arms base
  let lean = 0.02 + moveAmt * 0.05 + crouchAmt * 0.42, headX = crouchAmt * 0.25, headY = 0, headZ = 0;
  let armLX = walkSwing * 0.42, armRX = -walkSwing * 0.42, armLZ = 0.14, armRZ = -0.14;
  if (mode === 'walk' && walkPhone && moving > 0) {
    armLX = armRX = -0.95; armLZ = 0.32; armRZ = -0.32; headX = 0.42;
  }
  if (inAct) {
    const sip = pulse(5.2, 0.32);            // tea-drinking cycle
    const pageArm = pulse(4.6, 0.16);        // page-turn reach
    if (actName === 'work') {
      lean = 0.1; headX = 0.12; armLX = armRX = -1.15;
      if (subName === 'type' || subName === 'music') {
        const burst = clamp(Math.sin(t * 0.7 + Math.sin(t * 0.23) * 2) * 1.6, 0, 1) * sitAmt;
        armLX += Math.sin(t * typeRate * Math.PI * 2) * typeAmp * burst;
        armRX += Math.sin(t * typeRate * Math.PI * 2 * 1.13 + 2.1) * typeAmp * burst;
        headX += Math.sin(t * typeRate * Math.PI) * 0.008 * burst;
      }
      chair.rotation.y = Math.sin(t * 0.21) * 0.03;
      if (subName === 'tea') {
        armLX = armRX = lerp(-0.85, -1.45, sip); armLZ = 0.34; armRZ = -0.34;
        mugHeld.position.y = lerp(0.32, 0.78, sip); mugHeld.position.z = lerp(0.52, 0.42, sip);
        mugHeld.rotation.x = -0.5 * sip; headX = lerp(0.22, -0.12, sip);
      } else if (subName === 'stare') {
        armRX = -1.1 + Math.sin(t * 1.3) * 0.05; armRZ = -0.5;   // mouse hand
        armLX = -1.75; armLZ = 0.42;                              // cheek rest
        headZ = 0.2; headX = 0.16;
      } else if (subName === 'note') {
        lean = 0.2; headX = 0.42; armLX = -1.05; armLZ = 0.4;
        armRX = -1.12 + Math.sin(t * 7.5) * 0.035; armRZ = -0.3 + Math.cos(t * 5.2) * 0.04;
      } else if (subName === 'stretchNeck') {
        armLX = armRX = -0.25; lean = -0.05;
        headZ = Math.sin(t * 0.9) * 0.42; headY = Math.sin(t * 0.45) * 0.5;
        headX = -0.18 + Math.sin(t * 0.9 + 1.2) * 0.14;
        if (pulse(6, 0.4) > 0.5) { armLX = armRX = -2.85; headX = -0.3; }
      } else if (subName === 'music') {
        headZ = Math.sin(t * 3.6) * 0.13; headX = 0.1 + Math.abs(Math.sin(t * 3.6)) * 0.09;
        lean = 0.08 + Math.sin(t * 1.8) * 0.03;
      } else if (subName === 'phone') {
        armLX = armRX = -0.95; armLZ = 0.32; armRZ = -0.32;
        headX = 0.45; armRX += Math.sin(t * 2.2) * 0.03;  // scrolling thumb
      }
    } else if (actName === 'bed') {
      armLX = armRX = -0.12; armLZ = 0.3; armRZ = -0.3; lean = 0;
      if (subName === 'readLie') {
        armLX = armRX = -2.75; armLZ = 0.38; armRZ = -0.38; headX = 0.18;
        armRX += pageArm * 0.35;
      } else if (subName === 'phoneSide') {
        armLX = -2.5; armRX = -2.35; armLZ = 0.3; armRZ = -0.42; headX = 0.15;
        armRX += Math.sin(t * 2.0) * 0.04;
      } else if (subName === 'sitCushion') {
        lean = -0.04; armLX = armRX = -0.72; armLZ = 0.42; armRZ = -0.42; headX = 0.08;
        headZ = Math.sin(t * 0.4) * 0.07;
      } else if (subName === 'prone') {
        armLX = armRX = -1.9; armLZ = 0.4; armRZ = -0.4; headX = -0.35;
        headZ = Math.sin(t * 0.6) * 0.1;
      }
    } else if (actName === 'sofa') {
      lean = -0.06; armLX = armRX = -0.55; headX = 0.05;
      if (subName === 'read') {
        lean = 0.02; headX = 0.3; armLX = armRX = -0.92; armLZ = 0.3; armRZ = -0.3;
        armRX += pageArm * 0.4;
      } else if (subName === 'game') {
        lean = 0.14; headX = 0.14; armLX = armRX = -0.98; armLZ = 0.36; armRZ = -0.36;
        headZ = Math.sin(t * 2.4) * 0.08; lean += Math.sin(t * 1.7) * 0.035;
        armLX += Math.sin(t * 9) * 0.02; armRX += Math.cos(t * 8.2) * 0.02;
        if (pulse(7.5, 0.22) > 0.55) { armLX = armRX = -2.7; headX = -0.25; lean = -0.08; }
      } else if (subName === 'laughCushion') {
        armLX = armRX = -0.72; armLZ = 0.42; armRZ = -0.42;
        const laugh = clamp(Math.sin(t * 0.55) * 2, 0, 1);
        lean = -0.04 + Math.sin(t * 11) * 0.028 * laugh;
        headX = -0.08 + Math.sin(t * 11 + 0.6) * 0.05 * laugh;
      } else if (subName === 'nap') {
        armLX = armRX = -0.12; armLZ = 0.3; armRZ = -0.3; lean = 0;
      } else if (subName === 'tea') {
        armLX = armRX = lerp(-0.8, -1.4, sip); armLZ = 0.34; armRZ = -0.34;
        mugHeld.position.y = lerp(0.32, 0.78, sip); mugHeld.position.z = lerp(0.52, 0.42, sip);
        mugHeld.rotation.x = -0.5 * sip; headX = lerp(0.18, -0.1, sip);
      }
    } else if (actName === 'table') {
      lean = 0.04; armLX = armRX = -0.6; headX = 0.1;
      if (subName === 'snack') {
        const bite = pulse(3.8, 0.3);
        armRX = lerp(-0.95, -1.85, bite); armRZ = -0.25;
        armLX = lerp(-0.85, -1.4, sip); armLZ = 0.34;
        headX = lerp(0.3, 0.05, Math.max(bite, sip));
        mugHeld.visible = true;
        mugHeld.position.set(-0.28, lerp(0.3, 0.72, sip), 0.5);
        mugHeld.rotation.x = -0.5 * sip;
      } else if (subName === 'craft') {
        lean = 0.24; headX = 0.48; armLX = armRX = -1.0; armLZ = 0.18; armRZ = -0.18;
        armLX += Math.sin(t * 3.1) * 0.045; armRX += Math.sin(t * 3.7 + 1) * 0.045;
        headZ = Math.sin(t * 0.8) * 0.06;
      } else if (subName === 'read') {
        lean = 0.08; headX = 0.34; armLX = armRX = -0.92; armLZ = 0.3; armRZ = -0.3;
        armRX += pageArm * 0.4;
      } else if (subName === 'phoneHunch') {
        lean = 0.3; headX = 0.55; armLX = armRX = -0.95; armLZ = 0.32; armRZ = -0.32;
        armRX += Math.sin(t * 2.4) * 0.03;
      }
    } else if (actName === 'cook') {
      lean = 0.07; headX = 0.2; armLX = armRX = -1.0; armLZ = 0.24; armRZ = -0.24;
      if (subName === 'fridge') {
        const ph = clamp(subT / Math.max(subDur, 0.01), 0, 1);
        const reach = Math.sin(clamp(ph, 0, 1) * Math.PI);
        armRX = lerp(-0.4, -1.55, reach); armRZ = -0.1;
        armLX = -0.5; lean = 0.08 + reach * 0.12; headX = 0.1; headY = 0.25;
        if (ph > 0.45 && ph < 0.8) { armLX = -1.15; armLZ = 0.3; }  // holding ingredients
      } else if (subName === 'chop') {
        armLX = -1.08; armLZ = 0.3;
        armRX = -1.02 + Math.abs(Math.sin(t * 7.2)) * 0.34; armRZ = -0.18;
        headX = 0.3; lean = 0.1;
      } else if (subName === 'fry') {
        armRX = -1.02 + Math.sin(t * 5.6) * 0.09; armRZ = -0.12 + Math.cos(t * 5.6) * 0.05;
        armLX = -1.12 + Math.sin(t * 3.4) * 0.13; armLZ = 0.22 + Math.cos(t * 3.4) * 0.1;
        headX = 0.24; lean = 0.09 + Math.sin(t * 5.6) * 0.012;
      } else if (subName === 'pour') {
        armRX = -1.5; armRZ = -0.3; armLX = -0.7; armLZ = 0.3;
        kettleHeld.rotation.z = -0.65 * clamp(Math.sin(clamp(subT / subDur, 0, 1) * Math.PI), 0, 1);
        headX = 0.3;
      } else if (subName === 'wait') {
        armLX = -0.72; armLZ = 0.52; armRX = -0.72; armRZ = -0.52;  // arms folded-ish
        headX = 0.18; headY = Math.sin(t * 0.6) * 0.3;
        if (pulse(4.2, 0.25) > 0.6) { armRX = -1.2; headX = 0.4; }  // peeking at the cup
      } else if (subName === 'taste') {
        const tasteP = pulse(3.4, 0.4);
        armRX = lerp(-1.05, -2.05, tasteP); armRZ = -0.3;
        armLX = -0.55; headX = lerp(0.32, -0.08, tasteP);
        headZ = Math.sin(t * 1.8) * 0.08 * tasteP;
      } else if (subName === 'plating') {
        armLX = -1.05 + Math.sin(t * 2.6) * 0.1; armLZ = 0.3;
        armRX = -1.15 + Math.cos(t * 3.1) * 0.16; armRZ = -0.22;
        headX = 0.28; lean = 0.1;
      }
    } else if (actName === 'eat') {
      lean = 0.12; headX = 0.3; armLX = -0.95; armLZ = 0.38; armRX = -1.05; armRZ = -0.3;
      if (subName === 'eat') {
        const bite = pulse(2.7, 0.42);
        armRX = lerp(-1.08, -1.98, bite); armRZ = lerp(-0.34, -0.42, bite);
        headX = lerp(0.36, 0.12, bite);
        lean = 0.12 + Math.sin(t * 6.2) * 0.008 * (1 - bite);  // chewing bob
        headZ = Math.sin(t * 3.1) * 0.03;
      } else if (subName === 'tea') {
        armLX = armRX = lerp(-0.85, -1.45, sip); armLZ = 0.34; armRZ = -0.34;
        mugHeld.position.y = lerp(0.32, 0.78, sip); mugHeld.position.z = lerp(0.52, 0.42, sip);
        mugHeld.rotation.x = -0.5 * sip; headX = lerp(0.22, -0.12, sip);
      } else if (subName === 'stare') {
        armLX = armRX = -0.7; headX = 0.02; headY = Math.sin(t * 0.5) * 0.25;
      }
    } else if (actName === 'wash') {
      lean = 0.09; headX = 0.26; armLX = armRX = -1.05; armLZ = 0.26; armRZ = -0.26;
      if (subName === 'wash') {
        armLX = -1.08 + Math.sin(t * 6.4) * 0.12; armLZ = 0.26 + Math.cos(t * 6.4) * 0.08;
        armRX = -1.08 + Math.cos(t * 5.7) * 0.12; armRZ = -0.26 + Math.sin(t * 5.7) * 0.08;
        lean = 0.11 + Math.sin(t * 6.4) * 0.015;
      } else if (subName === 'putaway') {
        const reach = pulse(3.6, 0.5);
        armRX = lerp(-0.9, -2.3, reach); armLX = -0.7; headX = lerp(0.3, -0.25, reach);
      }
    } else if (actName === 'shelf') {
      lean = 0.06; headX = 0.3; armLX = armRX = -0.92; armLZ = 0.3; armRZ = -0.3;
      if (subName === 'search') {
        armLX = -1.5; armLZ = -0.55 + Math.sin(t * 0.7) * 0.45; armRX = -0.3;
        headY = -0.55; headZ = 0.24; headX = 0.05 + Math.sin(t * 0.7) * 0.1;
      } else if (subName === 'swap') {
        const cyc = (subT % 4) / 4;
        const reach = cyc < 0.5 ? Math.sin(cyc * 2 * Math.PI) : 0;
        armLX = lerp(-0.92, -1.6, reach); armLZ = lerp(0.3, -0.9, reach);
        headY = -0.6 * reach; headX = lerp(0.3, -0.1, reach);
      } else if (subName === 'crouch') {
        armLX = -1.25; armLZ = -0.5; armRX = -0.5; headY = -0.45; headX = 0.3;
      } else {
        armRX += pageArm * 0.4;
      }
    } else if (actName === 'window') {
      headX = -0.06; headY = -0.42; armLX = armRX = 0.12;  // hands behind-ish, glancing out
      if (subName === 'tea') {
        armLX = armRX = lerp(-0.8, -1.4, sip); armLZ = 0.34; armRZ = -0.34;
        mugHeld.position.y = lerp(0.32, 0.78, sip); mugHeld.position.z = lerp(0.52, 0.42, sip);
        mugHeld.rotation.x = -0.5 * sip; headY = -0.35; headX = lerp(0.05, -0.18, sip);
      } else if (subName === 'breathe') {
        const br = (Math.sin(t * 0.85) + 1) / 2;
        armLX = armRX = lerp(-0.2, -2.75, br); armLZ = lerp(0.2, 0.55, br); armRZ = -armLZ;
        headX = lerp(0.08, -0.3, br); lean = lerp(0.03, -0.07, br); headY = -0.2;
      } else if (subName === 'water') {
        const tiltCan = (Math.sin(t * 0.9) + 1) / 2;
        armRX = -1.85; armRZ = -0.25; armLX = -0.3;
        wateringCan.rotation.x = lerp(0.15, 0.85, tiltCan);
        headY = -0.3; headX = -0.12;
      }
    } else if (actName === 'poster') {
      if (subName === 'posterLook') { headX = -0.38; headY = 0.55; armLX = armRX = 0.1; }
      else if (subName === 'clockLook') { headX = -0.42; headY = -0.5; armLX = armRX = 0.1; }
    } else if (actName === 'plant') {
      if (subName === 'touchLeaf') {
        armLZ = 0.85 + Math.sin(t * 1.1) * 0.12; armLX = -0.75;
        headY = 0.55; headX = 0.12;
        touchPlant.rotation.z = Math.sin(t * 2.2) * 0.03;
      } else if (subName === 'crouch') {
        armLZ = 0.8; armLX = -0.9; headY = 0.5; headX = 0.35;
      } else { headY = 0.4; headX = 0.1; }
    }
    if (actName !== 'plant') touchPlant.rotation.z *= 0.9;
    // shared sub-actions
    if (subName === 'stretch' && actName !== 'bed') {
      armLX = lerp(armLX, -2.9, subEnv); armRX = lerp(armRX, -2.9, subEnv);
      armLZ = lerp(armLZ, 0.35, subEnv); armRZ = lerp(armRZ, -0.35, subEnv);
      headX = lerp(headX, -0.28, subEnv); lean = lerp(lean, -0.1, subEnv);
    } else if (subName === 'think') {
      headZ = 0.22 * subEnv; headY = -0.3 * subEnv;
      armRX = lerp(armRX, -1.7, subEnv); armRZ = lerp(armRZ, -0.5, subEnv);
    } else if (subName === 'nod') {
      headX += Math.abs(Math.sin(subT * Math.PI * 1.6)) * 0.16 * subEnv;
    } else if (subName === 'lookAway') {
      headY = gazeTarget.x * 0.55 * subEnv;
      headX = 0.05 - gazeTarget.y * 0.25 * subEnv;
    }
  }
  torso.rotation.x = lean + breath * 0.015;
  torso.rotation.z = Math.sin(t * 0.47) * 0.01;
  const kA = Math.min(1, dt * 13), kH = Math.min(1, dt * 6);
  armL.rotation.x += (armLX - armL.rotation.x) * kA;
  armR.rotation.x += (armRX - armR.rotation.x) * kA;
  armL.rotation.z += (armLZ - armL.rotation.z) * Math.min(1, dt * 8);
  armR.rotation.z += (armRZ - armR.rotation.z) * Math.min(1, dt * 8);
  neck.rotation.x += (headX - neck.rotation.x) * kH;
  neck.rotation.y += (headY - neck.rotation.y) * kH;
  neck.rotation.z += (headZ - neck.rotation.z) * kH;

  // gaze
  if (inAct && (['phone', 'phoneSide', 'phoneHunch', 'read', 'readLie', 'craft', 'note'].includes(subName) ||
      actName === 'cook' || actName === 'wash' || (actName === 'eat' && subName === 'eat')))
    gazeTarget = { x: Math.sin(t * 0.9) * 0.25, y: -0.55 };
  else if (t > nextGaze && subName !== 'lookAway') {
    nextGaze = t + rand(0.8, 2.6);
    gazeTarget = { x: rand(-0.55, 0.55), y: rand(-0.3, 0.25) };
  }
  gaze.x += (gazeTarget.x - gaze.x) * Math.min(1, dt * 7);
  gaze.y += (gazeTarget.y - gaze.y) * Math.min(1, dt * 7);
  eyeL.position.x = eyeLX + gaze.x * 0.035;
  eyeR.position.x = eyeRX + gaze.x * 0.035;
  eyeL.position.y = eyeBaseY + gaze.y * 0.03;
  eyeR.position.y = eyeBaseY + gaze.y * 0.03;

  // blink / sleep eyes
  blinkT -= dt;
  if (blinkT <= 0 && blinkPhase < 0) { blinkPhase = 0; blinkT = rand(1.8, 4.5); }
  let eyeScaleY = 1;
  if (blinkPhase >= 0) {
    blinkPhase += dt / 0.22;
    eyeScaleY = Math.max(0.08, Math.abs(blinkPhase - 0.5) * 2);
    if (blinkPhase >= 1) { blinkPhase = -1; if (rnd() < 0.25) blinkT = 0.28; }
  }
  if (sleeping) eyeScaleY = Math.min(eyeScaleY, 0.08);
  eyeL.scale.y = eyeR.scale.y = eyeScaleY;

  // steam + Zzz
  steam.forEach(s => {
    if (deskMug && !deskMug.visible) { s.material.opacity = 0; return; }
    const p = (t * 0.22 + s.userData.phase) % 1;
    s.position.set(mugPos.x + Math.sin(p * 5 + s.userData.phase * 9) * 0.035,
      mugPos.y + 0.16 + p * 0.42, mugPos.z);
    s.material.opacity = 0.32 * (1 - p);
    s.scale.setScalar(0.7 + p * 1.1);
  });
  const headWorld = new THREE.Vector3();
  neck.getWorldPosition(headWorld);
  zzz.forEach(s => {
    const p = (t * 0.16 + s.userData.phase) % 1;
    s.position.set(headWorld.x + 0.35 + p * 0.5, headWorld.y + 0.75 + p * 0.8, headWorld.z);
    s.material.opacity = sleeping ? 0.75 * (1 - p) : 0;
    s.scale.setScalar(0.7 + p * 1.6);
    s.rotation.y = t * 0.8 + s.userData.phase * 6;
  });

  // watering droplets fall from the can spout toward the sill plant
  const canWorld = new THREE.Vector3();
  wateringCan.getWorldPosition(canWorld);
  droplets.forEach(d => {
    const p = (t * 0.9 + d.userData.phase) % 1;
    d.position.set(canWorld.x - 0.1 + Math.sin(d.userData.phase * 20) * 0.06,
      canWorld.y - 0.25 - p * 0.75, canWorld.z - 0.35 - p * 0.25);
    d.material.opacity = wateringCan.visible ? 0.8 * (1 - p) : 0;
  });

  // cooking particles
  const panWorld = new THREE.Vector3(KIT.stoveX, 1.22, KIT.z + 0.05);
  sizzle.forEach(d => {
    const p = (t * 2.4 + d.userData.phase) % 1;
    d.position.set(panWorld.x + Math.sin(d.userData.phase * 40) * 0.16,
      panWorld.y + p * 0.22, panWorld.z + Math.cos(d.userData.phase * 31) * 0.16);
    d.material.opacity = (inAct && actName === 'cook' && subName === 'fry') ? 0.9 * (1 - p) : 0;
  });
  let steamSrc = null;
  if (inAct && actName === 'cook' && ['fry', 'taste', 'pour', 'wait', 'plating'].includes(subName))
    steamSrc = subName === 'fry' || subName === 'taste' ? panWorld
      : new THREE.Vector3(-0.62, 1.25, KIT.z - 0.05);
  else if (inAct && actName === 'eat')
    steamSrc = new THREE.Vector3(DESK.x + 0.38, DESK.y + 0.3, DESK.z - 0.48);
  else if (mode === 'walk' && carryPlate) {
    steamSrc = new THREE.Vector3();
    plate.getWorldPosition(steamSrc); steamSrc.y += 0.22;
  }
  cookSteam.forEach(s2 => {
    const p = (t * 0.3 + s2.userData.phase) % 1;
    if (steamSrc) {
      s2.position.set(steamSrc.x + Math.sin(p * 5 + s2.userData.phase * 9) * 0.05,
        steamSrc.y + p * 0.5, steamSrc.z);
      s2.material.opacity = 0.34 * (1 - p);
      s2.scale.setScalar(0.7 + p * 1.2);
    } else s2.material.opacity = 0;
  });
  foam.forEach(f => {
    const p = (t * 0.8 + f.userData.phase) % 1;
    f.position.set(KIT.sinkX + Math.sin(f.userData.phase * 25 + t * 2) * 0.18,
      1.12 + Math.sin(p * Math.PI) * 0.1, KIT.z + Math.cos(f.userData.phase * 19) * 0.18);
    f.material.opacity = (inAct && actName === 'wash' && subName === 'wash') ? 0.85 : 0;
  });

  applyTimeOfDay(currentHour());
  lampLight.intensity = (16 + Math.sin(t * 13.7) * 0.3 + Math.sin(t * 3.1) * 0.5) * lampBoost;
  screenLight.intensity = (5 + Math.sin(t * 1.7) * 0.7) * (1 + darkness * 1.3);

  const effDist = dist * clamp(1.3 / camera.aspect, 1, 1.85);
  camera.position.set(
    camTarget.x + effDist * Math.sin(pol) * Math.sin(az),
    camTarget.y + effDist * Math.cos(pol),
    camTarget.z + effDist * Math.sin(pol) * Math.cos(az));
  camera.lookAt(camTarget);
  renderer.render(scene, camera);
}
animate();
