/* =====================================================================
   余晖 · The Last Light
   废土之上，阳光正好 —— 一只黑色绿瞳的猫，游走在无人的世界。

   纯 Canvas 2D 程序化渲染：
   · 鼠标移动  -> 视角视差（环视）
   · 鼠标滚轮  -> 沿废墟深处推进（伪 3D 景深，无限穿行）
   坐标系：X 左右，Y 上为正，Z 景深（越大越远），相机沿 +Z 推进。
   投影：scale = focal / dz；sx = halfW + (x-camX)*scale；sy = horizon - (y-camY)*scale
   ===================================================================== */
(() => {
  'use strict';

  // ------------------------------------------------------------------
  // 0. 工具函数
  // ------------------------------------------------------------------
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  const smooth = (t) => t * t * (3 - 2 * t);

  // 稳定的伪随机（基于种子），用于程序化结构
  function hash(n) {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return s - Math.floor(s);
  }
  // 一维值噪声
  function vnoise(x) {
    const i = Math.floor(x);
    const f = x - i;
    const u = smooth(f);
    return lerp(hash(i), hash(i + 1), u);
  }
  function fbm(x) {
    let v = 0, amp = 0.5, freq = 1;
    for (let i = 0; i < 4; i++) {
      v += amp * vnoise(x * freq);
      freq *= 2; amp *= 0.5;
    }
    return v;
  }

  // ------------------------------------------------------------------
  // 1. 画布与尺寸
  // ------------------------------------------------------------------
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d', { alpha: false });
  let W = 0, H = 0, halfW = 0, halfH = 0, DPR = 1;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    halfW = W / 2;
    halfH = H / 2;
    canvas.width = Math.floor(W * DPR);
    canvas.height = Math.floor(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    buildGrain();
  }
  window.addEventListener('resize', resize);

  // ------------------------------------------------------------------
  // 2. 输入：鼠标视差 + 滚轮景深
  // ------------------------------------------------------------------
  const input = {
    targetLookX: 0, targetLookY: 0,   // -1..1
    lookX: 0, lookY: 0,
    pointerX: 0, pointerY: 0,          // 屏幕坐标（用于猫回看）
    targetPointerX: 0, targetPointerY: 0,
    travelVel: 0,                      // 滚轮带来的瞬时推进速度
    interacted: false,
  };

  function setPointer(px, py) {
    input.targetPointerX = px;
    input.targetPointerY = py;
    input.targetLookX = clamp((px / W) * 2 - 1, -1, 1);
    input.targetLookY = clamp((py / H) * 2 - 1, -1, 1);
    onInteract();
  }
  window.addEventListener('mousemove', (e) => setPointer(e.clientX, e.clientY));
  window.addEventListener('touchmove', (e) => {
    if (e.touches[0]) setPointer(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });

  window.addEventListener('wheel', (e) => {
    input.travelVel += clamp(e.deltaY, -120, 120) * 0.9;
    onInteract();
  }, { passive: true });

  // 触摸拖动也能推进
  let lastTouchY = null;
  window.addEventListener('touchstart', (e) => {
    if (e.touches[0]) lastTouchY = e.touches[0].clientY;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (e.touches[0] && lastTouchY != null) {
      const dy = lastTouchY - e.touches[0].clientY;
      input.travelVel += dy * 2.2;
      lastTouchY = e.touches[0].clientY;
    }
  }, { passive: true });

  // 设备方向（移动端轻微视差）
  window.addEventListener('deviceorientation', (e) => {
    if (e.gamma == null) return;
    input.targetLookX = clamp(e.gamma / 35, -1, 1);
    input.targetLookY = clamp((e.beta - 45) / 35, -1, 1);
  });

  // ------------------------------------------------------------------
  // 3. 相机 / 投影
  // ------------------------------------------------------------------
  const cam = {
    x: 0, y: 42,        // 视点高度（地面之上）
    z: 0,               // 沿 +Z 推进
    autoDrift: 7,       // 自动缓慢前行，制造"生命感"
    focal: 430,
    near: 26,
    far: 1900,
    panX: 150,          // 鼠标水平视差幅度
    panY: 70,
  };

  // 把世界坐标投影到屏幕。返回 null 表示在近裁剪面之内。
  function project(x, y, z) {
    const dz = z - cam.z;
    if (dz <= cam.near) return null;
    const scale = cam.focal / dz;
    return {
      sx: halfW + (x - cam.x) * scale,
      sy: horizonY() - (y - cam.y) * scale,
      scale,
      dz,
    };
  }
  // 地平线随垂直视角浮动
  function horizonY() {
    return halfH + cam.lookY * cam.panY + H * 0.06;
  }

  // ------------------------------------------------------------------
  // 4. 调色板
  // ------------------------------------------------------------------
  const SKY_TOP = [44, 52, 58];      // 落尘的青灰
  const SKY_MID = [150, 96, 60];     // 暖棕
  const SKY_HORIZON = [255, 211, 150];
  const HAZE = [214, 168, 120];      // 远雾色（建筑融入其中）
  const NEAR_RUIN = [30, 23, 18];    // 近处废墟剪影
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const mix = (c1, c2, t) => [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];

  // 太阳在天空的相对位置（屏幕比例），略偏右上
  const sun = { rx: 0.66, ry: 0.30 };
  function sunScreen() {
    // 太阳随视角轻微反向移动（远景视差），并随地平线浮动
    const x = W * sun.rx - cam.lookX * 40;
    const y = H * sun.ry + cam.lookY * 30 + (horizonY() - halfH) * 0.4;
    return { x, y };
  }

  // ------------------------------------------------------------------
  // 5. 场景物体
  // ------------------------------------------------------------------
  // 5.1 建筑/废墟（伪 3D，循环回收）
  const TYPES = ['tower', 'block', 'broken', 'tank', 'tree', 'billboard', 'arch'];
  let buildings = [];

  function spawnBuilding(zBase) {
    // 左右两侧排布，留出中央"道路"
    const side = Math.random() < 0.5 ? -1 : 1;
    const lane = rand(150, 760);
    const x = side * lane + rand(-40, 40);
    const type = pickType(lane);
    const b = {
      x,
      z: zBase,
      seed: rand(0, 1000),
      type,
      w: 0, h: 0,
      sunlit: Math.random() < 0.5,
    };
    sizeBuilding(b);
    return b;
  }
  function pickType(lane) {
    // 近道路放小物（车、树、残骸），远处放高楼
    if (lane > 520) return pick(['tower', 'block', 'tower', 'broken', 'arch']);
    if (lane > 300) return pick(['block', 'broken', 'billboard', 'tower']);
    return pick(['tank', 'tree', 'broken', 'tree', 'tank']);
  }
  function sizeBuilding(b) {
    switch (b.type) {
      case 'tower': b.w = rand(80, 150); b.h = rand(300, 620); break;
      case 'block': b.w = rand(140, 260); b.h = rand(140, 300); break;
      case 'broken': b.w = rand(120, 220); b.h = rand(120, 260); break;
      case 'arch': b.w = rand(160, 240); b.h = rand(160, 240); break;
      case 'billboard': b.w = rand(120, 170); b.h = rand(140, 220); break;
      case 'tank': b.w = rand(70, 120); b.h = rand(40, 70); break;
      case 'tree': b.w = rand(60, 110); b.h = rand(120, 220); break;
    }
  }

  function initBuildings() {
    buildings = [];
    const count = 46;
    for (let i = 0; i < count; i++) {
      buildings.push(spawnBuilding(rand(cam.near + 40, cam.far)));
    }
  }

  function recycleBuildings() {
    for (const b of buildings) {
      if (b.z - cam.z <= cam.near) {
        const nb = spawnBuilding(cam.z + cam.far + rand(0, 120));
        Object.assign(b, nb);
      }
    }
  }

  // 5.2 云
  let clouds = [];
  function initClouds() {
    clouds = [];
    for (let i = 0; i < 7; i++) {
      clouds.push({
        x: rand(-0.2, 1.2),
        y: rand(0.05, 0.42),
        s: rand(0.6, 1.6),
        spd: rand(0.0008, 0.0024),
        op: rand(0.06, 0.18),
        seed: rand(0, 100),
      });
    }
  }

  // 5.3 鸟群（远处偶尔掠过的孤鸟）
  let birds = [];
  function maybeSpawnBirds() {
    if (birds.length === 0 && Math.random() < 0.004) {
      const n = randInt(2, 5);
      const baseY = rand(0.12, 0.32);
      const dir = Math.random() < 0.5 ? 1 : -1;
      const startX = dir === 1 ? -0.1 : 1.1;
      for (let i = 0; i < n; i++) {
        birds.push({
          x: startX - dir * i * 0.02,
          y: baseY + i * 0.012 + rand(-0.01, 0.01),
          dir,
          spd: rand(0.0012, 0.002),
          phase: rand(0, TAU),
          flap: rand(6, 10),
        });
      }
    }
  }

  // 5.4 尘埃光尘粒子（近相机，参与视差，在光柱中发亮）
  let motes = [];
  function initMotes() {
    motes = [];
    for (let i = 0; i < 220; i++) {
      motes.push(newMote(true));
    }
  }
  function newMote(anywhere) {
    return {
      x: rand(-900, 900),
      y: rand(-40, 280),
      z: cam.z + (anywhere ? rand(cam.near + 10, 900) : rand(700, 950)),
      r: rand(0.6, 2.2),
      drift: rand(-6, 6),
      bob: rand(0, TAU),
      bobSpd: rand(0.4, 1.2),
    };
  }

  // 5.5 前景草丛（贴近相机的剪影）
  let grass = [];
  function initGrass() {
    grass = [];
    for (let i = 0; i < 60; i++) {
      grass.push({
        x: rand(-1100, 1100),
        z: cam.z + rand(cam.near + 8, 260),
        h: rand(18, 54),
        blades: randInt(3, 6),
        seed: rand(0, 100),
      });
    }
  }
  function recycleGrass() {
    for (const g of grass) {
      if (g.z - cam.z <= cam.near) {
        g.z = cam.z + rand(220, 300);
        g.x = rand(-1100, 1100);
        g.h = rand(18, 54);
        g.blades = randInt(3, 6);
        g.seed = rand(0, 100);
      }
    }
  }

  // ------------------------------------------------------------------
  // 6. 猫（黑色剪影 · 绿瞳 · 步态物理 · 陪你前行）
  // ------------------------------------------------------------------
  const cat = {
    x: 120,                 // 世界 X
    zOff: 250,              // 相对相机的固定景深（始终在你前方）
    facing: 1,              // 朝向 1 右 / -1 左
    vx: 0,
    targetX: 120,
    state: 'walk',          // walk / pause / look
    stateT: 0,
    walkPhase: 0,
    bob: 0,
    tail: [],               // 尾巴节点链
    headTurn: 0,            // 头部转向（看光标）
    blink: 0,
    blinkT: rand(2, 5),
    dust: [],               // 踏地扬尘
    footPrev: [0, 0, 0, 0],
  };
  function initCat() {
    cat.tail = [];
    for (let i = 0; i < 6; i++) cat.tail.push({ x: 0, y: 0, px: 0, py: 0 });
    cat.x = rand(-200, 200);
    cat.targetX = cat.x;
  }

  function updateCat(dt, t) {
    cat.stateT -= dt;
    // 状态机：行走 -> 停顿/张望 -> 行走
    if (cat.stateT <= 0) {
      if (cat.state === 'walk') {
        cat.state = Math.random() < 0.5 ? 'pause' : 'look';
        cat.stateT = rand(1.6, 3.6);
      } else {
        cat.state = 'walk';
        cat.stateT = rand(3, 6);
        // 选一个新的漫游目标
        cat.targetX = clamp(cat.x + rand(-360, 360), -560, 560);
        cat.zOff = clamp(cat.zOff + rand(-60, 60), 180, 360);
      }
    }

    // 运动
    let desiredVx = 0;
    if (cat.state === 'walk') {
      const dx = cat.targetX - cat.x;
      desiredVx = clamp(dx * 1.4, -90, 90);
      if (Math.abs(dx) < 6) cat.targetX = clamp(cat.x + rand(-360, 360), -560, 560);
    }
    // 加减速（物理惯性）
    cat.vx = lerp(cat.vx, desiredVx, 1 - Math.pow(0.0015, dt));
    cat.x += cat.vx * dt;
    if (Math.abs(cat.vx) > 4) cat.facing = cat.vx > 0 ? 1 : -1;

    // 步态相位与身体起伏
    const speed = Math.abs(cat.vx);
    cat.walkPhase += dt * (2.2 + speed * 0.05);
    cat.bob = Math.sin(cat.walkPhase * 2) * (0.5 + speed * 0.02);

    // 看向光标：当 pause/look 或光标靠近时，头部转向
    const cs = catScreen();
    if (cs) {
      const dxp = input.pointerX - cs.x;
      const wantTurn = clamp(dxp / 260, -1, 1);
      const lookStrength = cat.state === 'look' ? 1 : (cat.state === 'pause' ? 0.6 : 0.25);
      cat.headTurn = lerp(cat.headTurn, wantTurn * lookStrength, 1 - Math.pow(0.02, dt));
    }

    // 眨眼
    cat.blinkT -= dt;
    if (cat.blinkT <= 0) { cat.blink = 1; cat.blinkT = rand(2.5, 6); }
    if (cat.blink > 0) cat.blink = Math.max(0, cat.blink - dt * 7);

    // 踏地扬尘：当某只脚处于触地相位时偶尔生成
    if (cs && speed > 12) {
      const phase = cat.walkPhase % TAU;
      if (Math.random() < dt * speed * 0.06) {
        cat.dust.push({
          x: cs.x - cat.facing * cs.scale * rand(4, 16),
          y: cs.groundY,
          vx: -cat.facing * rand(4, 14),
          vy: rand(-6, -16),
          life: 1, max: rand(0.6, 1.1),
          r: cs.scale * rand(8, 16),
        });
      }
    }
    for (let i = cat.dust.length - 1; i >= 0; i--) {
      const d = cat.dust[i];
      d.life -= dt / d.max;
      d.x += d.vx * dt; d.y += d.vy * dt; d.vy += 26 * dt;
      if (d.life <= 0) cat.dust.splice(i, 1);
    }

    updateTail(dt, cs, t);
  }

  function catScreen() {
    const p = project(cat.x, 0, cam.z + cat.zOff);
    if (!p) return null;
    return { x: p.sx, groundY: p.sy, scale: p.scale, dz: p.dz };
  }

  // 尾巴：节点链 + 弹簧 + 风，制造惯性甩动
  function updateTail(dt, cs, t) {
    if (!cs) return;
    const baseScale = cs.scale;
    const bodyY = cs.groundY - 36 * baseScale + cat.bob * baseScale;
    const rootX = cs.x - cat.facing * 26 * baseScale;
    const rootY = bodyY - 6 * baseScale;
    const seg = 13 * baseScale;
    const tail = cat.tail;
    tail[0].x = rootX; tail[0].y = rootY;
    const breeze = Math.sin(t * 1.4) * 6 + Math.sin(t * 0.6) * 4;
    for (let i = 1; i < tail.length; i++) {
      const n = tail[i];
      const vx = (n.x - n.px) * 0.86;
      const vy = (n.y - n.py) * 0.86;
      n.px = n.x; n.py = n.y;
      n.x += vx; n.y += vy;
      // 重力 + 上翘趋势 + 风
      n.y += (6 - i * 2.2) * baseScale * dt * 6;
      n.x += (-cat.facing * (1.5 + i * 0.5) + breeze * 0.04) * baseScale * dt * 6;
      // 约束到固定段长
      const prev = tail[i - 1];
      const ddx = n.x - prev.x, ddy = n.y - prev.y;
      const dist = Math.hypot(ddx, ddy) || 0.0001;
      const diff = (dist - seg) / dist;
      n.x -= ddx * diff; n.y -= ddy * diff;
    }
  }

  // ------------------------------------------------------------------
  // 7. 颗粒噪点纹理（预渲染一次，叠加时随机偏移）
  // ------------------------------------------------------------------
  let grainCanvas = null;
  function buildGrain() {
    const size = 220;
    grainCanvas = document.createElement('canvas');
    grainCanvas.width = size; grainCanvas.height = size;
    const gctx = grainCanvas.getContext('2d');
    const img = gctx.createImageData(size, size);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = (Math.random() * 255) | 0;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    gctx.putImageData(img, 0, 0);
  }

  // ------------------------------------------------------------------
  // 8. 渲染各图层
  // ------------------------------------------------------------------

  // 8.1 天空
  function drawSky() {
    const hy = horizonY();
    const g = ctx.createLinearGradient(0, 0, 0, hy + 60);
    g.addColorStop(0, rgba(SKY_TOP, 1));
    g.addColorStop(0.5, rgba(mix(SKY_TOP, SKY_MID, 0.7), 1));
    g.addColorStop(0.82, rgba(SKY_MID, 1));
    g.addColorStop(1, rgba(SKY_HORIZON, 1));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, hy + 60);
  }

  // 8.2 太阳 + 光晕
  function drawSun() {
    const s = sunScreen();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // 大范围暖光晕
    const glow = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, W * 0.7);
    glow.addColorStop(0, 'rgba(255,225,170,0.55)');
    glow.addColorStop(0.18, 'rgba(255,200,130,0.28)');
    glow.addColorStop(0.5, 'rgba(240,160,90,0.08)');
    glow.addColorStop(1, 'rgba(240,160,90,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    // 日盘
    const r = Math.min(W, H) * 0.075;
    const disc = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r * 2.2);
    disc.addColorStop(0, 'rgba(255,250,235,0.98)');
    disc.addColorStop(0.4, 'rgba(255,232,190,0.9)');
    disc.addColorStop(1, 'rgba(255,210,150,0)');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r * 2.2, 0, TAU);
    ctx.fill();
    ctx.restore();
    return s;
  }

  // 8.3 体积光（上帝光线），从太阳向下发散
  function drawGodRays(s, t) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const rays = 11;
    for (let i = 0; i < rays; i++) {
      const baseAng = (i / rays) * TAU;
      const ang = Math.PI * 0.5 + (i - rays / 2) * 0.12 + Math.sin(t * 0.2 + i) * 0.01;
      const flick = 0.05 + 0.05 * (0.5 + 0.5 * Math.sin(t * 0.6 + i * 1.7));
      const len = H * 1.3;
      const spread = lerp(40, 150, hash(i) );
      const dx = Math.cos(ang), dy = Math.sin(ang);
      // 垂直于光线方向的扩散
      const px = -dy, py = dx;
      const x1 = s.x + px * 4, y1 = s.y + py * 4;
      const x2 = s.x + dx * len + px * spread, y2 = s.y + dy * len + py * spread;
      const x3 = s.x + dx * len - px * spread, y3 = s.y + dy * len - py * spread;
      const grad = ctx.createLinearGradient(s.x, s.y, s.x + dx * len, s.y + dy * len);
      grad.addColorStop(0, `rgba(255,224,170,${flick})`);
      grad.addColorStop(1, 'rgba(255,224,170,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x3, y3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // 8.4 云
  function drawClouds(t) {
    const hy = horizonY();
    ctx.save();
    for (const c of clouds) {
      c.x += c.spd;
      if (c.x > 1.3) c.x = -0.3;
      const cx = c.x * W;
      const cy = c.y * hy;
      const w = 220 * c.s, h = 46 * c.s;
      const g = ctx.createLinearGradient(cx, cy - h, cx, cy + h);
      g.addColorStop(0, `rgba(60,52,48,${c.op})`);
      g.addColorStop(1, `rgba(120,90,66,${c.op * 0.4})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      // 用几个椭圆叠出蓬松云
      for (let i = 0; i < 5; i++) {
        const ox = (i - 2) * w * 0.28 + Math.sin(c.seed + i) * 12;
        const oy = Math.cos(c.seed + i * 1.3) * h * 0.3;
        const rr = h * (0.7 + 0.5 * hash(c.seed + i));
        ctx.moveTo(cx + ox + rr, cy + oy);
        ctx.ellipse(cx + ox, cy + oy, rr * 1.6, rr, 0, 0, TAU);
      }
      ctx.fill();
    }
    ctx.restore();
  }

  // 8.5 远景天际线（雾中残破的城市轮廓，纯剪影）
  function drawSkyline() {
    const hy = horizonY();
    ctx.save();
    // 两层，远近不同
    for (let layer = 0; layer < 2; layer++) {
      const depth = layer === 0 ? 0.16 : 0.34;
      const yBase = hy - H * 0.0;
      const col = mix(HAZE, NEAR_RUIN, depth);
      ctx.fillStyle = rgba(col, layer === 0 ? 0.5 : 0.7);
      ctx.beginPath();
      ctx.moveTo(0, hy + 4);
      const step = 14;
      const par = cam.lookX * (10 + layer * 16);
      for (let x = -40; x <= W + 40; x += step) {
        const n = fbm((x + par + layer * 1000) * 0.006 + layer * 9);
        const spike = (hash(Math.floor((x + par) / 46) + layer * 50) > 0.78) ? rand(0.4, 1) : 0;
        const h = (n * 0.6 + spike * 0.5) * H * (0.10 + layer * 0.12);
        ctx.lineTo(x - par, hy - h);
      }
      ctx.lineTo(W + 40, hy + 4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // 8.6 地面
  function drawGround() {
    const hy = horizonY();
    const g = ctx.createLinearGradient(0, hy, 0, H);
    g.addColorStop(0, rgba(mix(SKY_HORIZON, [120, 86, 58], 0.5), 1));
    g.addColorStop(0.25, rgba([96, 70, 50], 1));
    g.addColorStop(1, rgba([34, 25, 19], 1));
    ctx.fillStyle = g;
    ctx.fillRect(0, hy - 1, W, H - hy + 1);

    // 地面上的反光暖带（朝向太阳处更亮）
    const s = sunScreen();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const lg = ctx.createRadialGradient(s.x, hy + 4, 0, s.x, hy + 4, W * 0.5);
    lg.addColorStop(0, 'rgba(255,200,130,0.22)');
    lg.addColorStop(1, 'rgba(255,200,130,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(0, hy, W, H - hy);
    ctx.restore();

    // 透视裂纹/纹理条带
    ctx.save();
    ctx.strokeStyle = 'rgba(20,14,10,0.18)';
    for (let i = 0; i < 16; i++) {
      const zz = cam.z + cam.near + i * 95 + (cam.z % 95);
      const p1 = project(-1600, 0, zz);
      const p2 = project(1600, 0, zz);
      if (p1 && p2) {
        ctx.lineWidth = clamp(p1.scale * 60, 0.5, 4);
        ctx.beginPath();
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 8.7 建筑/废墟绘制
  function drawBuildings() {
    // 远 -> 近排序（画家算法）
    const list = buildings.slice().sort((a, b) => (b.z - cam.z) - (a.z - cam.z));
    const s = sunScreen();
    for (const b of list) {
      const baseP = project(b.x, 0, b.z);
      if (!baseP) continue;
      const topP = project(b.x, b.h, b.z);
      if (!topP) continue;
      const distFrac = clamp((b.z - cam.z) / cam.far, 0, 1);
      const col = mix(NEAR_RUIN, HAZE, Math.pow(distFrac, 0.7));
      const w = b.w * baseP.scale;
      const x = baseP.sx;
      const yb = baseP.sy;
      const yt = topP.sy;
      // 太阳在物体的哪一侧 -> 边缘暖光
      const sunSide = s.x > x ? 1 : -1;
      ctx.save();
      drawByType(b, x, yb, yt, w, col, sunSide, distFrac);
      ctx.restore();
    }
  }

  function jagTop(x0, yt, w, seed, n) {
    // 返回锯齿状破损顶部点
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const fx = i / n;
      const jx = x0 + fx * w;
      const jy = yt + (hash(seed + i) - 0.3) * Math.abs(w) * 0.18;
      pts.push([jx, jy]);
    }
    return pts;
  }

  function drawByType(b, x, yb, yt, w, col, sunSide, distFrac) {
    const half = w / 2;
    const x0 = x - half, x1 = x + half;
    const fill = rgba(col, 1);
    const rim = `rgba(255,216,160,${lerp(0.5, 0.1, distFrac)})`;

    if (b.type === 'tree') {
      drawDeadTree(b, x, yb, yt, w, col, sunSide);
      return;
    }
    if (b.type === 'tank') {
      drawWreck(b, x, yb, w, col, sunSide, distFrac);
      return;
    }

    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(x0, yb);
    ctx.lineTo(x0, yt + (b.type === 'broken' ? Math.abs(w) * 0.2 : 0));
    // 顶部
    if (b.type === 'arch') {
      // 残拱
      ctx.lineTo(x0, yt);
      ctx.quadraticCurveTo(x, yt - Math.abs(w) * 0.5, x1, yt);
    } else if (b.type === 'billboard') {
      ctx.lineTo(x0, yt);
      ctx.lineTo(x1, yt);
    } else {
      const pts = jagTop(x0, yt, w, b.seed, b.type === 'broken' ? 7 : 5);
      for (const p of pts) ctx.lineTo(p[0], p[1]);
    }
    ctx.lineTo(x1, yb);
    ctx.closePath();
    ctx.fill();

    // 窗洞（更暗的方块）
    if ((b.type === 'tower' || b.type === 'block') && w > 26) {
      ctx.fillStyle = `rgba(0,0,0,${lerp(0.45, 0.08, distFrac)})`;
      const cols = clamp(Math.floor(Math.abs(w) / 22), 1, 6);
      const rows = clamp(Math.floor((yb - yt) / 26), 1, 16);
      const ww = Math.abs(w) / cols * 0.5;
      const wh = (yb - yt) / rows * 0.5;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (hash(b.seed + r * 7 + c * 13) < 0.62) {
            const wx = x0 + (c + 0.5) * (Math.abs(w) / cols) - ww / 2;
            const wy = yt + (r + 0.6) * ((yb - yt) / rows) - wh / 2;
            ctx.fillRect(wx, wy, ww, wh);
          }
        }
      }
    }

    // 朝阳一侧的暖色边缘光（希望/反差感）
    if (b.sunlit) {
      ctx.strokeStyle = rim;
      ctx.lineWidth = clamp(w * 0.03, 0.6, 3);
      ctx.beginPath();
      const ex = sunSide > 0 ? x1 : x0;
      ctx.moveTo(ex, yb);
      ctx.lineTo(ex, yt);
      ctx.stroke();
    }

    // 广告牌支架
    if (b.type === 'billboard') {
      ctx.fillStyle = fill;
      ctx.fillRect(x - w * 0.04, yt, w * 0.08, yb - yt + 40);
      // 牌面残光
      ctx.strokeStyle = rim;
      ctx.lineWidth = clamp(w * 0.02, 0.5, 2);
      ctx.strokeRect(x0, yt, w, (yb - yt) * 0.5);
    }
  }

  function drawDeadTree(b, x, yb, yt, w, col, sunSide) {
    ctx.strokeStyle = rgba(col, 1);
    ctx.lineCap = 'round';
    const trunkH = yb - yt;
    ctx.lineWidth = Math.max(1, Math.abs(w) * 0.08);
    // 主干 + 递归枝
    const branch = (x0, y0, ang, len, depth) => {
      if (depth <= 0 || len < 4) return;
      const x2 = x0 + Math.cos(ang) * len;
      const y2 = y0 + Math.sin(ang) * len;
      ctx.lineWidth = Math.max(0.6, depth * Math.abs(w) * 0.02);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const sway = Math.sin((b.seed + depth) ) * 0.2;
      branch(x2, y2, ang - 0.5 + sway + hash(b.seed + depth) * 0.2, len * 0.72, depth - 1);
      branch(x2, y2, ang + 0.5 + sway - hash(b.seed + depth + 1) * 0.2, len * 0.68, depth - 1);
    };
    branch(x, yb, -Math.PI / 2 + (hash(b.seed) - 0.5) * 0.2, trunkH * 0.55, 5);
  }

  function drawWreck(b, x, yb, w, col, sunSide, distFrac) {
    // 废弃车辆/锈罐剪影
    const half = Math.abs(w) / 2;
    const h = Math.abs(w) * 0.42;
    ctx.fillStyle = rgba(col, 1);
    ctx.beginPath();
    ctx.moveTo(x - half, yb);
    ctx.lineTo(x - half, yb - h * 0.55);
    ctx.quadraticCurveTo(x - half * 0.5, yb - h, x - half * 0.1, yb - h);
    ctx.lineTo(x + half * 0.3, yb - h);
    ctx.quadraticCurveTo(x + half * 0.7, yb - h * 0.95, x + half, yb - h * 0.5);
    ctx.lineTo(x + half, yb);
    ctx.closePath();
    ctx.fill();
    // 轮子
    ctx.beginPath();
    ctx.arc(x - half * 0.5, yb, h * 0.22, 0, TAU);
    ctx.arc(x + half * 0.55, yb, h * 0.22, 0, TAU);
    ctx.fill();
    // 暖边
    ctx.strokeStyle = `rgba(255,210,150,${lerp(0.35, 0.08, distFrac)})`;
    ctx.lineWidth = clamp(Math.abs(w) * 0.02, 0.5, 2);
    ctx.beginPath();
    const ex = sunSide > 0 ? x + half : x - half;
    ctx.moveTo(ex, yb);
    ctx.lineTo(ex, yb - h * 0.5);
    ctx.stroke();
  }

  // 8.8 草丛
  function drawGrass(t) {
    const list = grass.slice().sort((a, b) => (b.z - cam.z) - (a.z - cam.z));
    for (const g of list) {
      const p = project(g.x, 0, g.z);
      if (!p) continue;
      const h = g.h * p.scale;
      if (h < 1) continue;
      const sway = Math.sin(t * 1.6 + g.seed) * h * 0.12;
      ctx.strokeStyle = `rgba(22,16,11,${clamp(0.7 - (g.z - cam.z) / 400, 0.1, 0.7)})`;
      ctx.lineWidth = clamp(p.scale * 3, 0.5, 2.4);
      ctx.lineCap = 'round';
      for (let i = 0; i < g.blades; i++) {
        const bx = p.sx + (i - g.blades / 2) * p.scale * 4;
        ctx.beginPath();
        ctx.moveTo(bx, p.sy);
        ctx.quadraticCurveTo(bx + sway * 0.5, p.sy - h * 0.6, bx + sway + (hash(g.seed + i) - 0.5) * h * 0.3, p.sy - h);
        ctx.stroke();
      }
    }
  }

  // 8.9 鸟
  function drawBirds(t) {
    const hy = horizonY();
    for (let i = birds.length - 1; i >= 0; i--) {
      const b = birds[i];
      b.x += b.dir * b.spd;
      b.phase += 0.18;
      if (b.x > 1.2 || b.x < -0.2) { birds.splice(i, 1); continue; }
      const bx = b.x * W - cam.lookX * 26;
      const by = b.y * hy + Math.sin(b.phase * 0.3) * 6;
      const wing = Math.sin(b.phase) * b.flap;
      ctx.strokeStyle = 'rgba(28,20,16,0.6)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(bx - b.flap, by + Math.abs(wing) * 0.4);
      ctx.quadraticCurveTo(bx, by - wing, bx, by);
      ctx.quadraticCurveTo(bx, by - wing, bx + b.flap, by + Math.abs(wing) * 0.4);
      ctx.stroke();
    }
  }

  // 8.10 尘埃光尘
  function drawMotes(t) {
    const s = sunScreen();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const m of motes) {
      m.bob += 0; // 占位
      const wob = Math.sin(t * m.bobSpd + m.bob) * 10;
      const p = project(m.x + wob, m.y + Math.cos(t * m.bobSpd * 0.7 + m.bob) * 8, m.z);
      if (!p) { Object.assign(m, newMote(false)); continue; }
      if (p.sx < -20 || p.sx > W + 20 || p.sy < -20 || p.sy > H + 20) continue;
      // 越靠近太阳越亮
      const dToSun = Math.hypot(p.sx - s.x, p.sy - s.y) / W;
      const bright = clamp(0.5 - dToSun, 0.04, 0.5);
      const r = m.r * p.scale * 1.4;
      ctx.fillStyle = `rgba(255,230,180,${bright})`;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, Math.max(0.4, r), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    // 缓慢横向漂移并随相机回收
    for (const m of motes) {
      m.x += m.drift * 0.016;
      if (m.z - cam.z <= cam.near) Object.assign(m, newMote(false));
    }
  }

  // 8.11 猫
  function drawCat(t) {
    const cs = catScreen();
    if (!cs) return;
    const s = cs.scale;
    const f = cat.facing;
    const x = cs.x;
    const gy = cs.groundY;

    // 影子
    ctx.save();
    ctx.fillStyle = 'rgba(10,7,5,0.34)';
    ctx.beginPath();
    ctx.ellipse(x, gy + 1, 46 * s, 9 * s, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 踏地扬尘（在猫之后绘制于地面）
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const d of cat.dust) {
      ctx.fillStyle = `rgba(190,150,100,${0.09 * d.life})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r * (1.2 - d.life * 0.4), 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    const bodyY = gy - 34 * s + cat.bob * s;
    ctx.save();
    ctx.fillStyle = '#070605';

    // 腿（步态）：四条，前后交替
    const legPairs = [
      { bx: 22, ph: 0 },       // 前外
      { bx: 16, ph: Math.PI }, // 前内
      { bx: -18, ph: Math.PI },// 后内
      { bx: -24, ph: 0 },      // 后外
    ];
    ctx.strokeStyle = '#070605';
    ctx.lineCap = 'round';
    for (const lp of legPairs) {
      const swing = Math.sin(cat.walkPhase * 2 + lp.ph) * Math.min(1, Math.abs(cat.vx) * 0.02 + 0.05);
      const hipX = x + f * lp.bx * s;
      const hipY = bodyY + 10 * s;
      const footX = hipX + f * swing * 16 * s;
      const lift = Math.max(0, Math.cos(cat.walkPhase * 2 + lp.ph)) * Math.min(1, Math.abs(cat.vx) * 0.02);
      const footY = gy - lift * 12 * s;
      ctx.lineWidth = 5 * s;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.quadraticCurveTo(hipX + f * swing * 8 * s, (hipY + footY) / 2, footX, footY);
      ctx.stroke();
    }

    // 尾巴（节点链）
    ctx.lineWidth = 7 * s;
    ctx.strokeStyle = '#070605';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cat.tail[0].x, cat.tail[0].y);
    for (let i = 1; i < cat.tail.length; i++) {
      ctx.lineTo(cat.tail[i].x, cat.tail[i].y);
    }
    ctx.stroke();
    // 尾尖收细
    const tip = cat.tail[cat.tail.length - 1];
    ctx.fillStyle = '#070605';
    ctx.beginPath(); ctx.arc(tip.x, tip.y, 3 * s, 0, TAU); ctx.fill();

    // 身体（拱背的猫）
    ctx.beginPath();
    ctx.moveTo(x - f * 30 * s, bodyY + 8 * s);
    ctx.quadraticCurveTo(x - f * 34 * s, bodyY - 18 * s, x - f * 6 * s, bodyY - 20 * s);
    ctx.quadraticCurveTo(x + f * 20 * s, bodyY - 22 * s, x + f * 30 * s, bodyY - 6 * s);
    ctx.quadraticCurveTo(x + f * 34 * s, bodyY + 12 * s, x + f * 20 * s, bodyY + 12 * s);
    ctx.lineTo(x - f * 24 * s, bodyY + 12 * s);
    ctx.closePath();
    ctx.fill();

    // 头部（带转向）
    const turn = cat.headTurn;
    const headX = x + f * (34 + turn * 6) * s;
    const headY = bodyY - 14 * s;
    ctx.beginPath();
    ctx.ellipse(headX, headY, 13 * s, 12 * s, 0, 0, TAU);
    ctx.fill();
    // 耳朵
    const ear = (ox) => {
      ctx.beginPath();
      ctx.moveTo(headX + f * (ox - 6) * s, headY - 8 * s);
      ctx.lineTo(headX + f * ox * s, headY - 20 * s);
      ctx.lineTo(headX + f * (ox + 7) * s, headY - 8 * s);
      ctx.closePath();
      ctx.fill();
    };
    ear(-2); ear(9);
    ctx.restore();

    // 绿瞳 + 辉光
    drawCatEyes(headX, headY, s, f, turn);
  }

  function drawCatEyes(headX, headY, s, f, turn) {
    const eyeOpen = 1 - cat.blink;
    if (eyeOpen <= 0.02) return;
    // 两眼：近眼 + 远眼，随头部转向略微分开/聚拢
    const ey = headY - 1.5 * s;
    const nearX = headX + f * (3 + turn * 2) * s;   // 靠观者的近眼
    const farX = headX + f * (14 + turn * 2) * s;   // 远眼（朝向行进方向）
    const eyes = [
      { x: nearX, r: 13 * s, core: 3.0 * s },
      { x: farX, r: 11 * s, core: 2.4 * s },
    ];

    // 辉光（紧致一些，避免两眼糊成一团）
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const e of eyes) {
      const glow = ctx.createRadialGradient(e.x, ey, 0, e.x, ey, e.r);
      glow.addColorStop(0, `rgba(150,255,195,${0.85 * eyeOpen})`);
      glow.addColorStop(0.28, `rgba(95,235,155,${0.32 * eyeOpen})`);
      glow.addColorStop(1, 'rgba(80,220,140,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(e.x, ey, e.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    ctx.save();
    for (const e of eyes) {
      // 眼核（杏仁形）
      ctx.fillStyle = `rgba(205,255,220,${eyeOpen})`;
      ctx.beginPath();
      ctx.ellipse(e.x, ey, e.core, e.core * 1.25 * eyeOpen, 0, 0, TAU);
      ctx.fill();
      // 竖瞳
      ctx.fillStyle = `rgba(5,28,15,${eyeOpen})`;
      ctx.beginPath();
      ctx.ellipse(e.x, ey, e.core * 0.32, e.core * 1.15 * eyeOpen, 0, 0, TAU);
      ctx.fill();
      // 高光点
      ctx.fillStyle = `rgba(255,255,255,${0.8 * eyeOpen})`;
      ctx.beginPath();
      ctx.arc(e.x - e.core * 0.3, ey - e.core * 0.4, e.core * 0.18, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // 8.12 前景框（边缘的枯枝/暗影，增加纵深与压迫的孤寂感）
  function drawForegroundFrame(t) {
    const sway = Math.sin(t * 0.7) * 6;
    ctx.save();
    ctx.fillStyle = 'rgba(8,6,4,0.92)';
    // 左上枯枝
    ctx.strokeStyle = 'rgba(8,6,4,0.92)';
    ctx.lineCap = 'round';
    const branch = (x0, y0, ang, len, wdt, depth) => {
      if (depth <= 0) return;
      const x2 = x0 + Math.cos(ang) * len;
      const y2 = y0 + Math.sin(ang) * len;
      ctx.lineWidth = wdt;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo((x0 + x2) / 2 + sway, (y0 + y2) / 2, x2, y2);
      ctx.stroke();
      branch(x2, y2, ang - 0.6, len * 0.7, wdt * 0.6, depth - 1);
      branch(x2, y2, ang + 0.4, len * 0.66, wdt * 0.6, depth - 1);
    };
    branch(-10, -10, 0.5, W * 0.16, 16, 5);
    ctx.restore();
  }

  // 8.13 后期：暗角 + 暖色调 + 颗粒
  let grainOffset = 0;
  function drawPostFX(t) {
    // 暖色调融合（叠加）
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = 'rgba(255,180,110,0.18)';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // 暗角
    ctx.save();
    const vig = ctx.createRadialGradient(halfW, halfH * 1.05, H * 0.2, halfW, halfH, H * 0.85);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.7, 'rgba(0,0,0,0.12)');
    vig.addColorStop(1, 'rgba(10,6,3,0.62)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // 颗粒噪点
    if (grainCanvas) {
      ctx.save();
      ctx.globalAlpha = 0.045;
      ctx.globalCompositeOperation = 'overlay';
      grainOffset = (grainOffset + 1) % 180;
      const ox = -((Math.random() * 180) | 0);
      const oy = -((Math.random() * 180) | 0);
      const pat = ctx.createPattern(grainCanvas, 'repeat');
      ctx.translate(ox, oy);
      ctx.fillStyle = pat;
      ctx.fillRect(-ox, -oy, W, H);
      ctx.restore();
    }
  }

  // ------------------------------------------------------------------
  // 9. 主循环
  // ------------------------------------------------------------------
  let last = performance.now();
  let started = false;
  let timeSec = 0;

  function frame(now) {
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.05) dt = 0.05; // 防止卡顿后跳跃
    timeSec += dt;

    // 相机平滑
    const k = 1 - Math.pow(0.0009, dt);
    input.lookX = lerp(input.lookX, input.targetLookX, k);
    input.lookY = lerp(input.lookY, input.targetLookY, k);
    input.pointerX = lerp(input.pointerX, input.targetPointerX, 1 - Math.pow(0.005, dt));
    input.pointerY = lerp(input.pointerY, input.targetPointerY, 1 - Math.pow(0.005, dt));
    cam.lookX = input.lookX;
    cam.lookY = input.lookY;
    cam.x = input.lookX * cam.panX;

    // 推进：自动漂移 + 滚轮惯性
    cam.z += (cam.autoDrift + input.travelVel) * dt;
    input.travelVel *= Math.pow(0.05, dt); // 衰减
    if (Math.abs(input.travelVel) < 0.5) input.travelVel = 0;
    // 防止倒退太多
    if (cam.z < 0) { cam.z = 0; input.travelVel = Math.max(0, input.travelVel); }

    recycleBuildings();
    recycleGrass();
    maybeSpawnBirds();
    updateCat(dt, timeSec);

    // ---- 渲染 ----
    drawSky();
    const s = drawSun();
    drawGodRays(s, timeSec);
    drawClouds(timeSec);
    drawBirds(timeSec);
    drawSkyline();
    drawGround();
    drawBuildings();
    drawGrass(timeSec);
    drawMotes(timeSec);
    drawCat(timeSec);
    drawForegroundFrame(timeSec);
    drawPostFX(timeSec);

    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------
  // 10. 启动 / UI
  // ------------------------------------------------------------------
  function onInteract() {
    if (input.interacted) return;
    input.interacted = true;
    const hint = document.getElementById('hint');
    if (hint) setTimeout(() => hint.classList.add('fade'), 2600);
  }

  function startClock() {
    const el = document.getElementById('clock');
    if (!el) return;
    const tick = () => {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      el.textContent = `LAT. 00°00'  ·  ${p(d.getHours())}:${p(d.getMinutes())}  ·  NO SIGNAL`;
    };
    tick();
    setInterval(tick, 10000);
  }

  function boot() {
    resize();
    initBuildings();
    initClouds();
    initMotes();
    initGrass();
    initCat();
    input.pointerX = input.targetPointerX = halfW;
    input.pointerY = input.targetPointerY = halfH;
    startClock();

    requestAnimationFrame(frame);

    // 隐去加载层、浮现标题
    setTimeout(() => {
      const loader = document.getElementById('loader');
      if (loader) loader.classList.add('gone');
      ['hud', 'hint', 'signature'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('hidden');
      });
    }, 1400);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
