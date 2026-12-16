import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const CDN = 'https://cdn.3dassets.dev/assets/';

// 精准筛选：仅保留主体树、全部丝带礼盒、雪人
const PARTS = [
  { id: 19750, key: 'tree',    name: '星光圣诞树',   pos: [0, 0, 0],        rot: 0 },
  { id: 19757, key: 'giftTall',name: '高身礼盒',     pos: [0, 0, 0],        rot: 0, hidden: true },
  { id: 19756, key: 'giftSq',  name: '方形丝带礼盒', pos: [0, 0, 0],        rot: 0, hidden: true },
  { id: 19753, key: 'hatbox',  name: '圆形帽盒',     pos: [0, 0, 0],        rot: 0, hidden: true },
  { id: 19764, key: 'snowman', name: '围巾雪人',     pos: [1.42, 0, 0.44],  rot: -0.62 }
];

const canvas = document.getElementById('scene');
const loadEl = document.getElementById('load');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(0x000000, 0);   // 透明清屏，让下层星空背景透出
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x0a1320, 9, 30);

const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 120);
camera.position.set(2.55, 1.85, 4.9);

// 运动约束：俯仰轴锁定为 0°（相机与目标始终处在同一水平面），仅保留水平 360° 环绕
const PITCH_LEVEL = Math.PI / 2;

const controls = new OrbitControls(camera, canvas);
controls.target.set(0.05, 1.1, 0.3);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.autoRotate = false;
controls.autoRotateSpeed = 0.55;
controls.minDistance = 2.2;
controls.maxDistance = 11;
controls.minPolarAngle = PITCH_LEVEL;   // 上下界相同：任何俯仰输入都会被夹取为 0°，不产生姿态变化
controls.maxPolarAngle = PITCH_LEVEL;
controls.minAzimuthAngle = -Infinity;   // 水平方向 360° 无限制环绕
controls.maxAzimuthAngle = Infinity;
controls.update();

// 每帧兜底：无论输入来自拖拽、触屏还是程序复位，末端都把机位压回目标水平面，保证高度恒定
function lockPitchLevel() {
  const level = controls.target.y;
  if (Math.abs(camera.position.y - level) > 1e-9) {
    camera.position.y = level;
    camera.lookAt(controls.target);
  }
}

scene.add(new THREE.HemisphereLight(0x9fc4ff, 0x18222f, 1.05));

const key = new THREE.DirectionalLight(0xffe2b8, 2.35);
key.position.set(3.6, 6.2, 4.2);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.near = 0.5;
key.shadow.camera.far = 24;
key.shadow.camera.left = -5;
key.shadow.camera.right = 5;
key.shadow.camera.top = 5;
key.shadow.camera.bottom = -5;
key.shadow.bias = -0.0013;
key.shadow.normalBias = 0.02;
scene.add(key);

const fill = new THREE.DirectionalLight(0x7fa8ff, 0.5);
fill.position.set(-4.2, 2.4, -3.4);
scene.add(fill);

const warm = new THREE.PointLight(0xff9a4d, 9, 6.5, 2);
warm.position.set(0, 1.25, 0.15);
scene.add(warm);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(34, 128),
  new THREE.MeshStandardMaterial({ color: 0xe3ecf8, roughness: 0.94, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const root = new THREE.Group();
scene.add(root);

/* ================== 夜晚星空背景（独立 2D 图层，置于 3D 场景之下） ================== */
const starCanvas = document.getElementById('stars');
const starCtx = starCanvas.getContext('2d');
const STAR_WRAP_PAD = 26;   // 滚动域上下缓冲，避免星点越过边缘时跳变

// 三层景深：越"近"的星越大越亮，滚动与视差速度也越快
const STAR_LAYERS = [
  { density: 6000,  cap: 260, r: [0.45, 0.95], a: [0.26, 0.52], drift: 2.6, halo: 7.5,  par: 0.35 },
  { density: 10000, cap: 170, r: [0.80, 1.50], a: [0.40, 0.75], drift: 4.8, halo: 9.0,  par: 0.70 },
  { density: 22000, cap: 90,  r: [1.30, 2.30], a: [0.55, 1.00], drift: 8.2, halo: 11.5, par: 1.10 }
];

const starField = { w: 0, h: 0, dpr: 1, domain: 0, layers: [], sprite: null };
const starPointer = { x: 0, y: 0, tx: 0, ty: 0 };

// 预渲染一枚柔和星点光斑，绘制时按尺寸缩放复用，避免逐帧新建渐变对象
function makeStarSprite() {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.16, 'rgba(226,240,255,0.80)');
  grd.addColorStop(0.42, 'rgba(168,203,255,0.22)');
  grd.addColorStop(1, 'rgba(140,180,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  return c;
}

// 按当前视口重新生成星点，数量按面积自适应并设上限，保证任何屏幕尺寸下密度与开销可控
function buildStars() {
  const w = window.innerWidth, h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (w === starField.w && h === starField.h && dpr === starField.dpr) return;

  starField.w = w;
  starField.h = h;
  starField.dpr = dpr;
  starField.domain = h + STAR_WRAP_PAD * 2;
  starCanvas.width = Math.round(w * dpr);
  starCanvas.height = Math.round(h * dpr);
  starCanvas.style.width = w + 'px';
  starCanvas.style.height = h + 'px';
  if (!starField.sprite) starField.sprite = makeStarSprite();

  const area = w * h;
  starField.layers = STAR_LAYERS.map(def => {
    const count = Math.round(Math.min(def.cap, Math.max(38, area / def.density)));
    const stars = [];
    for (let i = 0; i < count; i++) {
      stars.push({
        x: Math.random() * w,
        y: Math.random() * starField.domain,
        r: def.r[0] + Math.random() * (def.r[1] - def.r[0]),
        a: def.a[0] + Math.random() * (def.a[1] - def.a[0]),
        ph: Math.random() * Math.PI * 2,
        sp: 0.35 + Math.random() * 0.85,   // 闪烁角速度：周期约 5~18 秒，缓慢呼吸
        am: 0.40 + Math.random() * 0.60    // 闪烁幅度
      });
    }
    return { def, stars, offset: Math.random() * starField.domain };
  });
}

// 逐帧绘制：多层不同速度的缓慢滚动 + 轻微指针视差 + 缓慢闪烁
function drawStars(dt, t) {
  const f = starField;
  if (!f.w || !f.layers.length) return;
  const ease = Math.min(1, dt * 3.4);
  starPointer.x += (starPointer.tx - starPointer.x) * ease;
  starPointer.y += (starPointer.ty - starPointer.y) * ease;

  starCtx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
  starCtx.clearRect(0, 0, f.w, f.h);
  starCtx.globalCompositeOperation = 'lighter';
  starCtx.fillStyle = '#ffffff';

  for (const layer of f.layers) {
    layer.offset = (layer.offset + layer.def.drift * dt) % f.domain;
    const px = starPointer.x * 10 * layer.def.par;
    const py = starPointer.y * 7 * layer.def.par;
    for (const s of layer.stars) {
      let sy = (s.y - layer.offset) % f.domain;
      if (sy < 0) sy += f.domain;
      sy = sy - STAR_WRAP_PAD + py;
      if (sy < -32 || sy > f.h + 32) continue;
      let sx = (s.x + px) % f.w;
      if (sx < 0) sx += f.w;

      const tw = 0.5 + 0.5 * Math.sin(t * 0.001 * s.sp + s.ph);
      const alpha = s.a * (1 - s.am + s.am * tw);
      const halo = s.r * layer.def.halo;

      starCtx.globalAlpha = alpha * 0.55;
      starCtx.drawImage(f.sprite, sx - halo, sy - halo, halo * 2, halo * 2);
      starCtx.globalAlpha = Math.min(1, alpha);
      const core = s.r * 0.9;
      starCtx.fillRect(sx - core / 2, sy - core / 2, core, core);
    }
  }
  starCtx.globalAlpha = 1;
  starCtx.globalCompositeOperation = 'source-over';
}

window.addEventListener('pointermove', e => {
  starPointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
  starPointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
}, { passive: true });

/* ================== 树顶五角星：专属点亮 + 金色光晕 ================== */
const STAR_LIGHT_MS = 2200;   // 由暗到亮的过渡时长
const starTip = {
  ready: false, t0: Infinity, radius: 0.22, mat: null, mesh: null,
  base: null, dark: null, center: new THREE.Vector3(), flash: 0,
  inner: null, outer: null, light: null
};
const starCamDir = new THREE.Vector3();

function makeGlowTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,244,214,0.95)');
  grd.addColorStop(0.18, 'rgba(255,214,132,0.50)');
  grd.addColorStop(0.45, 'rgba(255,183,74,0.16)');
  grd.addColorStop(1, 'rgba(255,160,50,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function initStarTip(tree) {
  // 该素材树顶五角星的固定节点名为 star-topped-tree_31，优先按名匹配，兜底取最高网格
  let starMesh = null;
  tree.traverse(n => { if (n.isMesh && /_31$/.test(n.name)) starMesh = n; });
  if (!starMesh) {
    let bestY = -Infinity;
    tree.traverse(n => {
      if (!n.isMesh) return;
      const cy = new THREE.Box3().setFromObject(n).getCenter(new THREE.Vector3()).y;
      if (cy > bestY) { bestY = cy; starMesh = n; }
    });
  }
  if (!starMesh) return;

  const src = Array.isArray(starMesh.material) ? starMesh.material[0] : starMesh.material;
  const mat = src.clone();   // 独立材质，避免连带点亮树上的金色挂饰
  starMesh.material = mat;

  const box = new THREE.Box3().setFromObject(starMesh);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  let radius = Math.max(size.x, size.y) * 0.5;
  if (!isFinite(radius) || radius <= 0 || radius > 2) {
    radius = 0.2;
    starMesh.getWorldPosition(center);   // 兜底：以节点世界坐标作为光晕中心
  }
  starTip.radius = THREE.MathUtils.clamp(radius, 0.08, 0.7);
  starTip.center.copy(center);

  starTip.mat = mat;
  starTip.mesh = starMesh;
  starTip.base = mat.color.clone();
  starTip.dark = mat.color.clone().multiplyScalar(0.14);
  mat.color.copy(starTip.dark);
  mat.emissive = new THREE.Color(0xffb347);
  mat.emissiveIntensity = 0;
  mat.metalness = 0.2;
  mat.roughness = 0.32;

  const tex = makeGlowTexture();
  const mkGlow = (mul, color) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, color, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true, fog: false
    }));
    sp.scale.setScalar(starTip.radius * mul);
    sp.renderOrder = 4;
    scene.add(sp);
    return sp;
  };
  starTip.inner = mkGlow(3.6, 0xffdc95);
  starTip.outer = mkGlow(8.6, 0xffb85e);

  starTip.light = new THREE.PointLight(0xffc978, 0, starTip.radius * 16, 2);
  scene.add(starTip.light);
  starTip.ready = true;
}

// 帧时间驱动的平滑过渡：任何刷新率下时长一致、无跳变；点亮完成后常亮保持
function updateStarTip(t, dt) {
  if (!starTip.ready) return;
  const k = THREE.MathUtils.clamp((t - starTip.t0) / STAR_LIGHT_MS, 0, 1);
  const e = k * k * k * (k * (k * 6 - 15) + 10);   // smootherstep
  const breathe = 1 + 0.06 * Math.sin(t * 0.0011);

  // 点击反馈：瞬时提亮后快速回落，不改变常亮基准
  starTip.flash = Math.max(0, starTip.flash - dt * 2.2);
  const boost = 1 + starTip.flash * 0.9;

  starTip.mat.emissiveIntensity = 1.05 * e * boost;
  starTip.mat.color.copy(starTip.dark).lerp(starTip.base, e);

  starCamDir.subVectors(camera.position, starTip.center).normalize();
  starTip.inner.position.copy(starTip.center).addScaledVector(starCamDir, starTip.radius * 0.4);
  starTip.outer.position.copy(starTip.center).addScaledVector(starCamDir, starTip.radius * 0.2);
  starTip.light.position.copy(starTip.center).addScaledVector(starCamDir, starTip.radius * 0.6);

  starTip.inner.material.opacity = Math.min(1, 0.90 * e * boost);
  starTip.outer.material.opacity = Math.min(1, 0.40 * e * breathe * (1 + starTip.flash * 0.7));
  starTip.light.intensity = 3.4 * e * boost;
}

/* ================== 点击树顶星：全屏烟花 ================== */
const fxCanvas = document.getElementById('fx');
const fxCtx = fxCanvas.getContext('2d');
const FX = { w: 0, h: 0, dpr: 1, parts: [], queue: [], dirty: false };
const FX_GRAVITY = 190;        // 火花下坠加速度（像素/秒²）
const FX_DRAG = 0.50;          // 速度阻尼基数，配合帧时间使用
const FX_HUES = [44, 36, 0, 138, 196, 330];   // 金 / 橙 / 红 / 绿 / 冰蓝 / 粉紫

function resizeFx() {
  const w = window.innerWidth, h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (w === FX.w && h === FX.h && dpr === FX.dpr) return;
  FX.w = w;
  FX.h = h;
  FX.dpr = dpr;
  fxCanvas.width = Math.round(w * dpr);
  fxCanvas.height = Math.round(h * dpr);
  fxCanvas.style.width = w + 'px';
  fxCanvas.style.height = h + 'px';
  FX.parts.length = 0;
  FX.queue.length = 0;
  FX.dirty = true;
}

// 把五角星中心投影到屏幕坐标，作为第一朵烟花的起爆点
function starScreenPos() {
  const v = starTip.center.clone().project(camera);
  return {
    x: (v.x * 0.5 + 0.5) * FX.w,
    y: (-v.y * 0.5 + 0.5) * FX.h
  };
}

// 一次礼花：以某点为中心向外均匀炸开，附带轻微色相抖动
function spawnBurst(cx, cy) {
  const count = 68 + Math.floor(Math.random() * 36);
  const hue = FX_HUES[Math.floor(Math.random() * FX_HUES.length)];
  const reach = Math.min(FX.w, FX.h) * (0.42 + Math.random() * 0.18);
  const spin = Math.random() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const a = spin + (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.08;
    const sp = reach * (0.72 + Math.random() * 0.5);
    FX.parts.push({
      x: cx,
      y: cy,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      life: 0,
      ttl: 1.0 + Math.random() * 0.9,
      hue: hue + (Math.random() * 24 - 12),
      size: 1.6 + Math.random() * 1.8
    });
  }
}

function triggerFireworks() {
  const origin = starScreenPos();
  // 第一朵从五角星位置绽放，其余在天空区域错时铺开
  FX.queue.push({ x: origin.x, y: origin.y, delay: 0 });
  const extra = 4;
  for (let i = 0; i < extra; i++) {
    FX.queue.push({
      x: FX.w * (0.12 + Math.random() * 0.76),
      y: FX.h * (0.08 + Math.random() * 0.32),
      delay: 0.16 + i * 0.28 + Math.random() * 0.1
    });
  }
  starTip.flash = 1;
}

function updateFireworks(dt) {
  for (let i = FX.queue.length - 1; i >= 0; i--) {
    FX.queue[i].delay -= dt;
    if (FX.queue[i].delay <= 0) {
      spawnBurst(FX.queue[i].x, FX.queue[i].y);
      FX.queue.splice(i, 1);
    }
  }
  const drag = Math.pow(FX_DRAG, dt);
  for (let i = FX.parts.length - 1; i >= 0; i--) {
    const p = FX.parts[i];
    p.life += dt;
    if (p.life >= p.ttl) {
      FX.parts.splice(i, 1);
      continue;
    }
    p.vx *= drag;
    p.vy = p.vy * drag + FX_GRAVITY * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
}

function drawFireworks(dt) {
  if (!FX.w) return;
  fxCtx.setTransform(FX.dpr, 0, 0, FX.dpr, 0, 0);
  if (!FX.parts.length) {
    if (FX.dirty) {
      fxCtx.clearRect(0, 0, FX.w, FX.h);
      FX.dirty = false;
    }
    return;
  }
  FX.dirty = true;
  // 以逐帧擦除形成拖尾，再叠加发光火花
  fxCtx.globalCompositeOperation = 'destination-out';
  fxCtx.fillStyle = 'rgba(0,0,0,' + Math.min(1, dt * 6).toFixed(3) + ')';
  fxCtx.fillRect(0, 0, FX.w, FX.h);

  fxCtx.globalCompositeOperation = 'lighter';
  for (const p of FX.parts) {
    const k = 1 - p.life / p.ttl;
    fxCtx.globalAlpha = Math.pow(k, 1.25) * 0.95;
    fxCtx.fillStyle = 'hsl(' + p.hue.toFixed(0) + ',100%,' + (56 + 22 * k).toFixed(0) + '%)';
    const s = p.size * (0.55 + 0.65 * k);
    fxCtx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
  }
  fxCtx.globalAlpha = 1;
  fxCtx.globalCompositeOperation = 'source-over';
}

/* ================== 点击命中判定（与拖拽旋转互不干扰） ================== */
const starRay = new THREE.Raycaster();
const starNdc = new THREE.Vector2();
let starPress = null;

canvas.addEventListener('pointerdown', e => {
  starPress = { x: e.clientX, y: e.clientY, t: performance.now() };
});

canvas.addEventListener('pointerup', e => {
  const press = starPress;
  starPress = null;
  if (!press || !starTip.ready) return;
  // 拖拽或长按交给 OrbitControls，不视为点击
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) return;
  if (performance.now() - press.t > 600) return;

  starNdc.set(
    (e.clientX / window.innerWidth) * 2 - 1,
    -(e.clientY / window.innerHeight) * 2 + 1
  );
  starRay.setFromCamera(starNdc, camera);
  const hitByRay = starRay.intersectObject(starTip.mesh, false).length > 0;
  const s = starScreenPos();
  const nearStar = Math.hypot(e.clientX - s.x, e.clientY - s.y) < 30;   // 星体较小，额外给一圈点击容差
  if (hitByRay || nearStar) triggerFireworks();
});

/* ================== BGM：首次交互后淡入 ================== */
const BGM_VOLUME = 0.42;      // 淡化完成后的目标音量
const BGM_FADE_MS = 2600;     // 淡入时长
const BGM_STORE_KEY = 'xmas-core-scene-bgm-muted';

const bgmEl = document.getElementById('bgm');
const sndBtn = document.getElementById('snd');
const bgm = { started: false, failed: false, muted: false, silent: false, fadeT0: 0 };

// iOS 等移动端把 HTMLMediaElement.volume 设为只读（赋值无效、恒为 1）：探测一次，
// 不支持时改用 muted 属性做开关、跳过音量渐变，避免出现“点了没反应”的假象
const BGM_VOLUME_WRITABLE = (() => {
  try {
    const before = bgmEl.volume;
    bgmEl.volume = 0.5;
    const writable = Math.abs(bgmEl.volume - 0.5) < 0.01;
    bgmEl.volume = before;
    return writable;
  } catch (e) { return false; }
})();

try { bgm.muted = localStorage.getItem(BGM_STORE_KEY) === '1'; } catch (e) {}
bgmEl.muted = bgm.muted;
if (BGM_VOLUME_WRITABLE) bgmEl.volume = 0;   // 支持音量控制的浏览器先以 0 音量起播，再由计时器淡入

function paintSnd() {
  sndBtn.disabled = bgm.failed;
  sndBtn.classList.toggle('off', bgm.muted || bgm.failed || bgm.silent);
  sndBtn.setAttribute('aria-pressed', String(bgm.started && !bgm.muted && !bgm.silent));
  sndBtn.setAttribute('aria-label', bgm.failed ? '背景音乐不可用' : (bgm.muted || bgm.silent ? '开启背景音乐' : '关闭背景音乐'));
}

// 音量随帧时间平滑爬升；静音时直接压到 0，不中断播放进度
function updateBgmVolume() {
  if (!BGM_VOLUME_WRITABLE) return;   // volume 只读的浏览器（iOS）改用 muted 开关
  if (!bgm.started || bgm.muted) {
    if (bgm.muted) bgmEl.volume = 0;
    return;
  }
  const k = Math.min(1, (performance.now() - bgm.fadeT0) / BGM_FADE_MS);
  const e = k * k * (3 - 2 * k);
  bgmEl.volume = BGM_VOLUME * e;
}

// 淡入由独立计时器驱动：标签页被降频、requestAnimationFrame 被节流时依然能完整爬升
let bgmFadeTimer = 0;
function runBgmFade() {
  clearInterval(bgmFadeTimer);
  bgmFadeTimer = setInterval(() => {
    updateBgmVolume();
    if (!bgm.started || bgm.muted || performance.now() - bgm.fadeT0 >= BGM_FADE_MS) {
      clearInterval(bgmFadeTimer);
      bgmFadeTimer = 0;
    }
  }, 60);
}

function stopGestureWatch() {
  GESTURES.forEach(t => window.removeEventListener(t, onFirstGesture, true));
}

// auto=true 表示“静音自动播放”：先以 muted 起播，等首次手势再解除静音
function startBgm(auto) {
  if (bgm.failed) return;
  if (bgm.started) {
    if (bgm.silent && !bgm.muted) unmuteBgm();
    return;
  }
  if (bgmEl.error) { markBgmFailed(); return; }   // 音频资源缺失：直接降级，不反复重试
  const allowSound = !auto && !bgm.muted;
  bgmEl.muted = !allowSound;
  if (BGM_VOLUME_WRITABLE && allowSound) bgmEl.volume = 0;
  bgm.fadeT0 = performance.now();
  const settle = () => {
    bgm.started = true;
    bgm.silent = bgmEl.muted;
    if (!bgm.silent) { stopGestureWatch(); runBgmFade(); }
    paintSnd();
  };
  const p = bgmEl.play();
  if (p && typeof p.then === 'function') {
    p.then(settle).catch(() => {   // 仍被策略拦截：保留监听，下一次手势再试
      bgm.started = false;
      if (bgmEl.error) markBgmFailed();
    });
  } else {
    settle();
  }
}

// 解除静音必须发生在用户手势的同步调用栈里，移动端才会认定是“用户激活”
function unmuteBgm() {
  bgm.silent = false;
  bgmEl.muted = false;
  bgm.fadeT0 = performance.now();
  if (BGM_VOLUME_WRITABLE) bgmEl.volume = 0;
  runBgmFade();
  paintSnd();
}

function markBgmFailed() {
  if (bgm.failed) return;
  bgm.failed = true;
  bgm.started = false;
  bgmEl.pause();
  stopGestureWatch();
  paintSnd();
}

function setBgmMuted(m) {
  bgm.muted = m;
  bgmEl.muted = m || bgm.silent;
  if (!m && bgm.started && !bgm.silent) {   // 取消静音时再淡入一次，避免音量突变
    bgm.fadeT0 = performance.now();
    if (BGM_VOLUME_WRITABLE) bgmEl.volume = 0;
    runBgmFade();
  }
  try { localStorage.setItem(BGM_STORE_KEY, m ? '1' : '0'); } catch (e) {}
  paintSnd();
}

// 移动端可用的手势全集：iOS 取 touchstart/touchend，安卓与桌面取 pointerdown/click，滚轮与键盘兜底
const GESTURES = ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'click', 'keydown', 'wheel', 'scroll'];
function onFirstGesture(e) {
  if (e && e.target && e.target.closest && e.target.closest('#snd')) return;   // 开关按钮自身处理
  startBgm(false);
}

// CDN 节点若返回跳转或失败，自动回退到与页面同源的音频副本，避免整段静音
let bgmFallbackTried = false;
bgmEl.addEventListener('error', () => {
  const src = bgmEl.currentSrc || bgmEl.src || '';
  if (!bgmFallbackTried && src.indexOf('jsdelivr') !== -1) {
    bgmFallbackTried = true;
    bgmEl.src = 'media/bgm.mp4';
    bgmEl.load();
    startBgm(false);
    return;
  }
  markBgmFailed();
});

sndBtn.addEventListener('click', () => {
  if (bgm.failed) return;
  if (bgmEl.error) { markBgmFailed(); return; }
  if (!bgm.started) { setBgmMuted(false); startBgm(false); return; }   // 尚未播放：按一下即开始播放
  if (bgm.silent) { setBgmMuted(false); unmuteBgm(); return; }         // 静音起播中：按一下放开声音
  setBgmMuted(!bgm.muted);
});

// 标签页切到后台时暂停，回来后接着放，避免长时间后台占用
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    bgmEl.pause();
  } else if (bgm.started && !bgm.muted && bgmEl.paused) {
    bgmEl.play().catch(() => {});
  }
});

paintSnd();
GESTURES.forEach(t => window.addEventListener(t, onFirstGesture, { capture: true, passive: true }));

// 移动端规范允许“静音自动播放”：页面加载即用 muted 起播，用户首次触摸/点击后再解除静音，
// 这样既不会触发自动播放拦截，也不会出现“必须再点一次才有音乐”的断档
startBgm(true);

// 微信内置浏览器（X5 内核）需要 WeixinJSBridgeReady 才被允许自动播放
document.addEventListener('WeixinJSBridgeReady', () => startBgm(true), false);
try {
  if (window.WeixinJSBridge && typeof window.WeixinJSBridge.invoke === 'function') {
    window.WeixinJSBridge.invoke('getNetworkType', {}, () => startBgm(true));
  }
} catch (e) {}

const loader = new GLTFLoader();
const nodes = {};

function bboxOf(obj) {
  return new THREE.Box3().setFromObject(obj);
}

function loadOne(p) {
  return new Promise((resolve, reject) => {
    loader.load(CDN + p.id + '/v1/model.glb', gltf => {
      const o = gltf.scene;
      o.traverse(n => {
        if (!n.isMesh) return;
        n.castShadow = true;
        n.receiveShadow = true;
        const mats = Array.isArray(n.material) ? n.material : [n.material];
        mats.forEach(m => { if (m) m.envMapIntensity = 0.8; });
      });
      o.position.set(p.pos[0], p.pos[1], p.pos[2]);
      o.rotation.y = p.rot || 0;
      o.visible = !p.hidden;
      root.add(o);
      const b = bboxOf(o);
      o.position.y -= b.min.y;   // 各模型原点不一致，统一贴地
      nodes[p.key] = o;
      if (p.key === 'tree') initStarTip(o);
      resolve(o);
    }, undefined, reject);
  });
}

let giftCount = 0;

// 陈列方案：两排错落，7 个礼盒全部独立落地，不做任何堆叠
const LAYOUT = [
  // 后排：贴着树脚与雪人，四件近似等距
  { type: 'tall',   x: -1.28, z: 1.02, rot:  0.26, s: 0.98 },
  { type: 'square', x: -0.45, z: 1.22, rot: -0.20, s: 1.00 },
  { type: 'hatbox', x:  0.38, z: 1.25, rot:  0.30, s: 1.00 },
  { type: 'tall',   x:  1.15, z: 1.30, rot: -0.28, s: 1.00 },
  // 前排：三件错开半格，体量略放大
  { type: 'square', x: -1.00, z: 1.95, rot:  0.34, s: 1.04 },
  { type: 'hatbox', x:  0.00, z: 1.90, rot: -0.26, s: 1.05 },
  { type: 'square', x:  1.05, z: 2.05, rot: -0.12, s: 1.05 }
];

// ===== 礼盒：回到 GLB 硬边原型，礼结整体按比例缩小 =====
// 子网格命名固定：_0 盒体、_1~_3 丝带、_4~_5 耳瓣、_6 中心结、_7~_8 飘带
const BOW_SHRINK = 0.92;   // 礼结缩小 8%，落在 5%~10% 的调整区间内
let minGiftGap = Infinity;

// 以盒盖顶面为基准点缩放礼结，保证结体仍贴在十字丝带交点上
function shrinkBow(proto) {
  const parts = [];
  proto.traverse(n => {
    if (!n.isMesh) return;
    const m = /_(\d+)$/.exec(n.name);
    if (m) parts.push({ node: n, idx: +m[1] });
  });
  const body = parts.find(p => p.idx === 0);
  if (!body) return;
  const pivot = new THREE.Box3().setFromObject(body.node).max.y - proto.position.y;
  parts.filter(p => p.idx >= 4).forEach(p => {
    const n = p.node;
    n.position.set(
      n.position.x * BOW_SHRINK,
      pivot + (n.position.y - pivot) * BOW_SHRINK,
      n.position.z * BOW_SHRINK
    );
    n.scale.multiplyScalar(BOW_SHRINK);
  });
}

function layoutGifts() {
  const map = { square: nodes.giftSq, hatbox: nodes.hatbox, tall: nodes.giftTall };
  Object.values(map).forEach(shrinkBow);

  // 量出三类礼盒的半对角线半径，作为互不粘连的判据
  const RAD = {};
  Object.keys(map).forEach(t => {
    const b = new THREE.Box3().setFromObject(map[t]);
    RAD[t] = Math.hypot(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
  });

  const items = LAYOUT.map(it => ({ x: it.x, z: it.z, r: RAD[it.type] * it.s }));
  relax(items);

  const TREE_R = 0.95;
  const SNOW = { x: 1.42, z: 0.44, r: 0.52 };
  items.forEach((it, i) => {
    const o = map[LAYOUT[i].type].clone(true);
    o.visible = true;
    o.position.set(it.x, 0, it.z);
    o.rotation.y = LAYOUT[i].rot;
    o.scale.setScalar(LAYOUT[i].s);
    o.traverse(n => { if (n.isMesh) { n.castShadow = true; n.receiveShadow = true; } });
    root.add(o);
    giftCount++;
  });

  // 自检：两两最小净距，以及到树冠、雪人的余量
  minGiftGap = Infinity;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const d = Math.hypot(items[i].x - items[j].x, items[i].z - items[j].z);
      minGiftGap = Math.min(minGiftGap, d - items[i].r - items[j].r);
    }
    minGiftGap = Math.min(minGiftGap, Math.hypot(items[i].x, items[i].z) - TREE_R - items[i].r);
    minGiftGap = Math.min(minGiftGap, Math.hypot(items[i].x - SNOW.x, items[i].z - SNOW.z) - SNOW.r - items[i].r);
  }
}

// 迭代把相互侵入的礼盒推开，保持“紧凑但不相碰”
function relax(items) {
  const TREE_R = 0.95;
  const SNOW = { x: 1.42, z: 0.44, r: 0.52 };
  const GAP = 0.06;
  for (let k = 0; k < 160; k++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        let dx = b.x - a.x, dz = b.z - a.z;
        let d = Math.hypot(dx, dz) || 1e-4;
        const need = a.r + b.r + GAP;
        if (d < need) {
          const push = (need - d) / 2;
          dx /= d; dz /= d;
          a.x -= dx * push; a.z -= dz * push;
          b.x += dx * push; b.z += dz * push;
          moved = true;
        }
      }
      const it = items[i];
      const dt = Math.hypot(it.x, it.z);
      const needT = TREE_R + it.r + GAP;
      if (dt < needT) {
        it.x *= needT / dt; it.z *= needT / dt;
        moved = true;
      }
      const ds = Math.hypot(it.x - SNOW.x, it.z - SNOW.z);
      const needS = SNOW.r + it.r + GAP;
      if (ds < needS) {
        it.x = SNOW.x + (it.x - SNOW.x) * needS / ds;
        it.z = SNOW.z + (it.z - SNOW.z) * needS / ds;
        moved = true;
      }
      if (it.z < 0.9) { it.z = 0.9; moved = true; }   // 保持在树与雪人正前方
    }
    if (!moved) break;
  }
}

function frameAll() {
  const box = new THREE.Box3().setFromObject(root);   // 含程序化生成的礼盒
  const size = box.getSize(new THREE.Vector3());
  const fovV = THREE.MathUtils.degToRad(camera.fov);
  const fovH = 2 * Math.atan(Math.tan(fovV / 2) * camera.aspect);
  const half = Math.max(
    Math.abs(box.max.x), Math.abs(box.min.x),
    Math.abs(box.max.z), Math.abs(box.min.z)
  );
  const distV = (size.y / 2) / Math.tan(fovV / 2);
  const distH = half / Math.tan(fovH / 2);
  const dist = Math.max(distV, distH) * 0.98;
  const target = new THREE.Vector3(0.05, size.y * 0.44, 0.85);
  const dir = new THREE.Vector3(0.26, 0.36, 0.9).normalize();
  camera.position.copy(target).add(dir.multiplyScalar(dist));
  camera.near = 0.05;
  camera.far = dist * 4;
  camera.updateProjectionMatrix();
  controls.target.copy(target);
  controls.update();
  lockPitchLevel();   // 复位取景同样强制水平机位，不成为规则例外
}

function loadAll() {
  loadEl.className = '';
  Promise.all(PARTS.map(loadOne)).then(() => {
    layoutGifts();
    frameAll();
    loadEl.classList.add('hide');
    starTip.t0 = performance.now() + 260;   // 待遮罩淡出后再从暗到亮
  }).catch(err => {
    console.error(err);
    loadEl.className = 'err';
  });
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  buildStars();
  resizeFx();
  if (Object.keys(nodes).length) frameAll();
}

window.addEventListener('resize', resize);
canvas.addEventListener('dblclick', frameAll);

let lastT = 0;
function loop(t) {
  const dt = Math.min((t - lastT) / 1000, 0.05) || 0;
  lastT = t;
  controls.update();
  lockPitchLevel();
  updateBgmVolume();
  drawStars(dt, t);
  updateStarTip(t, dt);
  updateFireworks(dt);
  renderer.render(scene, camera);
  drawFireworks(dt);
  requestAnimationFrame(loop);
}

resize();
requestAnimationFrame(loop);
loadAll();