import * as THREE from 'three';

function createSeededRandom(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export interface ProceduralTextureSet {
  groundAlbedo: THREE.CanvasTexture;
  groundRoughness: THREE.CanvasTexture;
  concreteAlbedo: THREE.CanvasTexture;
  concreteHazardAlbedo: THREE.CanvasTexture;
  containerRedAlbedo: THREE.CanvasTexture;
  containerOliveAlbedo: THREE.CanvasTexture;
  containerBlueAlbedo: THREE.CanvasTexture;
  containerSandAlbedo: THREE.CanvasTexture;
  sandbagAlbedo: THREE.CanvasTexture;
  woodCrateAlbedo: THREE.CanvasTexture;
  skyDome: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  muzzleFlash: THREE.CanvasTexture;
  softParticle: THREE.CanvasTexture;
  dispose: () => void;
}

function finalizeColorTex(
  canvas: HTMLCanvasElement,
  maxAniso: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function buildGroundTextures(maxAniso: number) {
  const size = 512;
  const rand = createSeededRandom(42);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  // Base warm arid sand / compacted dirt
  ctx.fillStyle = '#c4a87e';
  ctx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, size, size);

  // Broad soil patches
  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 24 + rand() * 72;
    const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
    const warm = rand() > 0.45;
    grad.addColorStop(0, warm ? 'rgba(176, 144, 102, 0.28)' : 'rgba(216, 194, 158, 0.22)');
    grad.addColorStop(1, 'rgba(196, 168, 126, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    const rGrad = rctx.createRadialGradient(x, y, 2, x, y, r);
    const rv = Math.floor(190 + rand() * 55);
    rGrad.addColorStop(0, `rgba(${rv},${rv},${rv},0.35)`);
    rGrad.addColorStop(1, 'rgba(212,212,212,0)');
    rctx.fillStyle = rGrad;
    rctx.beginPath();
    rctx.arc(x, y, r, 0, Math.PI * 2);
    rctx.fill();
  }

  // Fine gravel & pebble speckle
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2.5;
    const shade = rand();
    if (shade < 0.35) {
      ctx.fillStyle = 'rgba(130, 104, 74, 0.32)';
    } else if (shade < 0.72) {
      ctx.fillStyle = 'rgba(232, 214, 182, 0.28)';
    } else {
      ctx.fillStyle = 'rgba(104, 88, 68, 0.26)';
    }
    ctx.fillRect(x, y, s, s);
  }

  // Faint wind ripples
  ctx.strokeStyle = 'rgba(160, 132, 96, 0.12)';
  ctx.lineWidth = 2;
  for (let y = 16; y < size; y += 34) {
    ctx.beginPath();
    for (let x = 0; x <= size; x += 16) {
      const wy = y + Math.sin(x * 0.025 + y * 0.06) * 5;
      if (x === 0) ctx.moveTo(x, wy);
      else ctx.lineTo(x, wy);
    }
    ctx.stroke();
  }

  const albedo = finalizeColorTex(albedoCanvas, maxAniso, 20, 20);
  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(20, 20);
  roughness.anisotropy = maxAniso;
  roughness.needsUpdate = true;
  return { albedo, roughness };
}

function buildConcreteTexture(maxAniso: number, withHazard: boolean): THREE.CanvasTexture {
  const size = 256;
  const rand = createSeededRandom(withHazard ? 109 : 77);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#aba69a';
  ctx.fillRect(0, 0, size, size);

  // Subtle formwork bands
  for (let y = 0; y < size; y += 64) {
    ctx.fillStyle = y % 128 === 0 ? 'rgba(255,250,240,0.06)' : 'rgba(60,55,48,0.06)';
    ctx.fillRect(0, y, size, 64);
    ctx.fillStyle = 'rgba(55,50,42,0.18)';
    ctx.fillRect(0, y, size, 2);
  }

  // Grit & weathering
  for (let i = 0; i < 2200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(80,75,66,0.18)' : 'rgba(228,224,214,0.16)';
    ctx.fillRect(x, y, s, s);
  }

  // Dust grime rising from base
  const dirtGrad = ctx.createLinearGradient(0, size * 0.55, 0, size);
  dirtGrad.addColorStop(0, 'rgba(150, 122, 86, 0)');
  dirtGrad.addColorStop(1, 'rgba(142, 114, 78, 0.45)');
  ctx.fillStyle = dirtGrad;
  ctx.fillRect(0, 0, size, size);

  if (withHazard) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, size * 0.14, size, size * 0.16);
    ctx.clip();
    ctx.fillStyle = '#d4a124';
    ctx.fillRect(0, size * 0.14, size, size * 0.16);
    ctx.fillStyle = '#24221f';
    for (let x = -size; x < size * 2; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, size * 0.3);
      ctx.lineTo(x + 18, size * 0.3);
      ctx.lineTo(x + 36, size * 0.14);
      ctx.lineTo(x + 18, size * 0.14);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // Wear over chevrons
    for (let i = 0; i < 280; i++) {
      ctx.fillStyle = 'rgba(170,164,152,0.35)';
      ctx.fillRect(rand() * size, size * (0.14 + rand() * 0.16), 2 + rand() * 4, 1 + rand() * 3);
    }
  }

  return finalizeColorTex(canvas, maxAniso, 1, 1);
}

function buildContainerTexture(
  baseHex: string,
  stripeHex: string,
  stencil: string,
  seed: number,
  maxAniso: number,
): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const rand = createSeededRandom(seed);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);

  // Corrugated vertical ribs with light/shadow gradient
  const ribW = 16;
  for (let x = 0; x < w; x += ribW) {
    const g = ctx.createLinearGradient(x, 0, x + ribW, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.22)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.12)');
    g.addColorStop(0.65, 'rgba(0,0,0,0.03)');
    g.addColorStop(1, 'rgba(0,0,0,0.26)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, ribW, h);
  }

  // Top & bottom frame rails
  ctx.fillStyle = 'rgba(20, 20, 18, 0.35)';
  ctx.fillRect(0, 0, w, 14);
  ctx.fillRect(0, h - 14, w, 14);

  // Accent stencil stripe
  ctx.fillStyle = stripeHex;
  ctx.globalAlpha = 0.72;
  ctx.fillRect(16, 26, 120, 10);
  ctx.globalAlpha = 1;

  // Cargo unit code stencil
  ctx.fillStyle = 'rgba(245, 240, 228, 0.72)';
  ctx.font = 'bold 28px monospace';
  ctx.fillText(stencil, 24, 72);

  // Rust streaks and sand dust
  for (let i = 0; i < 60; i++) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle =
      rand() > 0.45 ? 'rgba(96, 52, 26, 0.16)' : 'rgba(205, 178, 134, 0.14)';
    ctx.fillRect(x, y, 3 + rand() * 8, 8 + rand() * 44);
  }

  // Bottom dust wash
  const dust = ctx.createLinearGradient(0, h * 0.65, 0, h);
  dust.addColorStop(0, 'rgba(182, 152, 112, 0)');
  dust.addColorStop(1, 'rgba(182, 152, 112, 0.38)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 0, w, h);

  return finalizeColorTex(canvas, maxAniso, 1, 1);
}

function buildSandbagTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 256;
  const rand = createSeededRandom(311);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#b49b72';
  ctx.fillRect(0, 0, size, size);

  // Burlap weave lines
  for (let i = 0; i < size; i += 4) {
    ctx.fillStyle = i % 8 === 0 ? 'rgba(84, 68, 42, 0.13)' : 'rgba(232, 214, 176, 0.11)';
    ctx.fillRect(0, i, size, 2);
    ctx.fillRect(i, 0, 2, size);
  }

  // Sandbag seams
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(72, 56, 36, 0.14)' : 'rgba(220, 200, 160, 0.12)';
    ctx.fillRect(rand() * size, rand() * size, 3, 2);
  }

  return finalizeColorTex(canvas, maxAniso, 2, 1);
}

function buildWoodCrateTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 256;
  const rand = createSeededRandom(501);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#8b6e4a';
  ctx.fillRect(0, 0, size, size);

  // Planks
  for (let y = 0; y < size; y += 42) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,235,200,0.06)' : 'rgba(40,28,16,0.09)';
    ctx.fillRect(0, y, size, 42);
    ctx.fillStyle = 'rgba(34,24,14,0.4)';
    ctx.fillRect(0, y, size, 3);
  }

  // Outer frame battens
  ctx.strokeStyle = '#5c462d';
  ctx.lineWidth = 22;
  ctx.strokeRect(11, 11, size - 22, size - 22);

  // Diagonal brace
  ctx.beginPath();
  ctx.moveTo(22, 22);
  ctx.lineTo(size - 22, size - 22);
  ctx.lineWidth = 14;
  ctx.strokeStyle = '#6b5235';
  ctx.stroke();

  // Corner bolts
  ctx.fillStyle = '#36322d';
  const corners = [
    [16, 16],
    [size - 16, 16],
    [16, size - 16],
    [size - 16, size - 16],
  ];
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  return finalizeColorTex(canvas, maxAniso, 1, 1);
}

function buildSkyDomeTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Sunlit arid desert golden-hour gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#2c5b8c');
  grad.addColorStop(0.28, '#5f90bd');
  grad.addColorStop(0.46, '#c2c8c8');
  grad.addColorStop(0.52, '#e4cfaf');
  grad.addColorStop(0.58, '#d4b88d');
  grad.addColorStop(1.0, '#9b815f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle cirrus clouds
  const rand = createSeededRandom(999);
  for (let i = 0; i < 42; i++) {
    const cx = rand() * w;
    const cy = h * (0.14 + rand() * 0.28);
    const rw = 65 + rand() * 160;
    const rh = 8 + rand() * 20;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rw);
    g.addColorStop(0, 'rgba(255, 248, 232, 0.24)');
    g.addColorStop(1, 'rgba(255, 248, 232, 0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, rh / rw);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rw, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Sun glow disc positioned matching key directional light
  const sx = w * 0.24;
  const sy = h * 0.34;
  const sunGrad = ctx.createRadialGradient(sx, sy, 6, sx, sy, 130);
  sunGrad.addColorStop(0, 'rgba(255, 252, 238, 0.98)');
  sunGrad.addColorStop(0.12, 'rgba(255, 234, 184, 0.65)');
  sunGrad.addColorStop(0.45, 'rgba(255, 214, 152, 0.16)');
  sunGrad.addColorStop(1, 'rgba(255, 214, 152, 0)');
  ctx.fillStyle = sunGrad;
  ctx.beginPath();
  ctx.arc(sx, sy, 130, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(24, 18, 12, 0.65)');
  grad.addColorStop(0.55, 'rgba(24, 18, 12, 0.26)');
  grad.addColorStop(1, 'rgba(24, 18, 12, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function buildMuzzleFlashTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  const core = ctx.createRadialGradient(c, c, 2, c, c, c * 0.9);
  core.addColorStop(0, 'rgba(255, 255, 240, 1)');
  core.addColorStop(0.25, 'rgba(255, 216, 110, 0.9)');
  core.addColorStop(0.55, 'rgba(255, 136, 36, 0.42)');
  core.addColorStop(1, 'rgba(255, 96, 12, 0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  // Sharp starburst spikes
  ctx.save();
  ctx.translate(c, c);
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    const sg = ctx.createLinearGradient(0, -4, 0, -c * 0.95);
    sg.addColorStop(0, 'rgba(255, 248, 210, 0.9)');
    sg.addColorStop(1, 'rgba(255, 160, 40, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.lineTo(0, -c * 0.92);
    ctx.lineTo(6, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildSoftParticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function buildThemedGroundTexture(
  theme: 'harbor' | 'arctic' | 'refinery',
  maxAniso: number,
): { albedo: THREE.CanvasTexture; roughness: THREE.CanvasTexture } {
  const size = 512;
  const rand = createSeededRandom(theme === 'harbor' ? 733 : theme === 'arctic' ? 907 : 619);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  if (theme === 'harbor') {
    // Weathered maritime concrete/asphalt deck
    ctx.fillStyle = '#5a626b';
    ctx.fillRect(0, 0, size, size);
    rctx.fillStyle = '#b8b8b8';
    rctx.fillRect(0, 0, size, size);

    // Slab grid expansion joints
    ctx.strokeStyle = 'rgba(30, 34, 40, 0.45)';
    ctx.lineWidth = 3;
    for (let i = 0; i <= size; i += 128) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }

    // Damp patches (lower roughness) & salt stains
    for (let i = 0; i < 42; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 20 + rand() * 68;
      const dark = rand() > 0.45;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, dark ? 'rgba(42, 48, 56, 0.34)' : 'rgba(130, 140, 150, 0.16)');
      g.addColorStop(1, 'rgba(90, 98, 107, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      if (dark) {
        const rg = rctx.createRadialGradient(x, y, 2, x, y, r);
        rg.addColorStop(0, 'rgba(82, 82, 82, 0.5)');
        rg.addColorStop(1, 'rgba(184, 184, 184, 0)');
        rctx.fillStyle = rg;
        rctx.beginPath();
        rctx.arc(x, y, r, 0, Math.PI * 2);
        rctx.fill();
      }
    }

    for (let i = 0; i < 3600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(34,38,44,0.28)' : 'rgba(148,158,170,0.2)';
      ctx.fillRect(x, y, 1 + rand() * 2, 1 + rand() * 2);
    }
  } else if (theme === 'arctic') {
    // Sunlit packed alpine snow with wind drifts
    ctx.fillStyle = '#dce6ef';
    ctx.fillRect(0, 0, size, size);
    rctx.fillStyle = '#c8c8c8';
    rctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 55; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 28 + rand() * 78;
      const cool = rand() > 0.45;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, cool ? 'rgba(176, 198, 222, 0.34)' : 'rgba(248, 251, 255, 0.45)');
      g.addColorStop(1, 'rgba(220, 230, 239, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Wind-carved sastrugi streaks
    ctx.strokeStyle = 'rgba(162, 184, 210, 0.22)';
    ctx.lineWidth = 3;
    for (let y = 18; y < size; y += 30) {
      ctx.beginPath();
      for (let x = 0; x <= size; x += 20) {
        const wy = y + Math.sin(x * 0.02 + y * 0.08) * 6;
        if (x === 0) ctx.moveTo(x, wy);
        else ctx.lineTo(x, wy);
      }
      ctx.stroke();
    }

    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = rand() > 0.55 ? 'rgba(255,255,255,0.45)' : 'rgba(148,172,196,0.22)';
      ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
    }
  } else {
    // Mesa Refinery sun-baked red-ochre canyon earth + oil-stained concrete yard patches
    ctx.fillStyle = '#9c6e4b';
    ctx.fillRect(0, 0, size, size);
    rctx.fillStyle = '#cecece';
    rctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 58; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 24 + rand() * 76;
      const oilPatch = rand() < 0.28;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(
        0,
        oilPatch
          ? 'rgba(46, 38, 32, 0.36)'
          : rand() > 0.5
            ? 'rgba(182, 128, 84, 0.30)'
            : 'rgba(128, 82, 52, 0.26)',
      );
      g.addColorStop(1, 'rgba(156, 110, 75, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      if (oilPatch) {
        const rg = rctx.createRadialGradient(x, y, 2, x, y, r);
        rg.addColorStop(0, 'rgba(90, 90, 90, 0.55)');
        rg.addColorStop(1, 'rgba(206, 206, 206, 0)');
        rctx.fillStyle = rg;
        rctx.beginPath();
        rctx.arc(x, y, r, 0, Math.PI * 2);
        rctx.fill();
      }
    }

    for (let i = 0; i < 4200; i++) {
      ctx.fillStyle =
        rand() > 0.52 ? 'rgba(68, 44, 28, 0.26)' : 'rgba(218, 172, 128, 0.22)';
      ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2.4, 1 + rand() * 2.4);
    }
  }

  const albedo = finalizeColorTex(albedoCanvas, maxAniso, 18, 18);
  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(18, 18);
  roughness.anisotropy = maxAniso;
  roughness.needsUpdate = true;
  return { albedo, roughness };
}

export function buildThemedSkyTexture(theme: 'harbor' | 'arctic' | 'refinery'): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, h);

  if (theme === 'harbor') {
    grad.addColorStop(0.0, '#274463');
    grad.addColorStop(0.28, '#537391');
    grad.addColorStop(0.46, '#96aebf');
    grad.addColorStop(0.52, '#c7b8a8');
    grad.addColorStop(0.58, '#5e7382');
    grad.addColorStop(1.0, '#2a3c4a');
  } else if (theme === 'refinery') {
    grad.addColorStop(0.0, '#233b5d');
    grad.addColorStop(0.26, '#5c6b86');
    grad.addColorStop(0.44, '#c78c68');
    grad.addColorStop(0.52, '#edc18b');
    grad.addColorStop(0.58, '#b8764c');
    grad.addColorStop(1.0, '#6a422c');
  } else {
    grad.addColorStop(0.0, '#1f4f85');
    grad.addColorStop(0.28, '#5b95cb');
    grad.addColorStop(0.47, '#c4ddf2');
    grad.addColorStop(0.52, '#eaf3fa');
    grad.addColorStop(0.58, '#c6d6e6');
    grad.addColorStop(1.0, '#8ba3bc');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const rand = createSeededRandom(theme === 'harbor' ? 515 : theme === 'refinery' ? 647 : 811);
  for (let i = 0; i < 48; i++) {
    const cx = rand() * w;
    const cy = h * (0.12 + rand() * 0.3);
    const rw = 70 + rand() * 170;
    const rh = 10 + rand() * 24;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rw);
    g.addColorStop(
      0,
      theme === 'harbor'
        ? 'rgba(220, 228, 236, 0.28)'
        : theme === 'refinery'
          ? 'rgba(255, 224, 186, 0.26)'
          : 'rgba(255, 255, 255, 0.35)',
    );
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, rh / rw);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rw, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const sx = theme === 'harbor' ? w * 0.72 : theme === 'refinery' ? w * 0.18 : w * 0.32;
  const sy = theme === 'harbor' ? h * 0.38 : theme === 'refinery' ? h * 0.42 : h * 0.3;
  const sunGrad = ctx.createRadialGradient(sx, sy, 6, sx, sy, 130);
  sunGrad.addColorStop(0, 'rgba(255, 252, 244, 0.96)');
  sunGrad.addColorStop(
    0.14,
    theme === 'harbor'
      ? 'rgba(255, 218, 172, 0.55)'
      : theme === 'refinery'
        ? 'rgba(255, 198, 120, 0.72)'
        : 'rgba(220, 240, 255, 0.65)',
  );
  sunGrad.addColorStop(0.5, 'rgba(255, 240, 220, 0.14)');
  sunGrad.addColorStop(1, 'rgba(255, 240, 220, 0)');
  ctx.fillStyle = sunGrad;
  ctx.beginPath();
  ctx.arc(sx, sy, 130, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function buildHelipadTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#474643';
  ctx.fillRect(0, 0, size, size);

  const rand = createSeededRandom(404);
  for (let i = 0; i < 2400; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(28,26,24,0.2)' : 'rgba(130,124,116,0.16)';
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  // Hazard border dashes
  ctx.strokeStyle = '#e5a93c';
  ctx.lineWidth = 14;
  ctx.setLineDash([28, 18]);
  ctx.strokeRect(18, 18, size - 36, size - 36);
  ctx.setLineDash([]);

  // Outer circle
  const c = size / 2;
  ctx.strokeStyle = '#f2ede2';
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(c, c, 180, 0, Math.PI * 2);
  ctx.stroke();

  // Inner accent circle
  ctx.strokeStyle = '#e5a93c';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(c, c, 152, 0, Math.PI * 2);
  ctx.stroke();

  // Bold H marking
  ctx.fillStyle = '#f2ede2';
  ctx.fillRect(c - 72, c - 86, 32, 172);
  ctx.fillRect(c + 40, c - 86, 32, 172);
  ctx.fillRect(c - 72, c - 16, 144, 32);

  return finalizeColorTex(canvas, maxAniso, 1, 1);
}

export function createProceduralTextures(maxAniso: number): ProceduralTextureSet {
  const ground = buildGroundTextures(maxAniso);
  const concreteAlbedo = buildConcreteTexture(maxAniso, false);
  const concreteHazardAlbedo = buildConcreteTexture(maxAniso, true);
  const containerRedAlbedo = buildContainerTexture('#8c3c2f', '#e5c158', 'BRV-06', 11, maxAniso);
  const containerOliveAlbedo = buildContainerTexture('#4f5a44', '#d8a63c', 'FOB-14', 22, maxAniso);
  const containerBlueAlbedo = buildContainerTexture('#385970', '#d8e4ec', 'ALP-01', 33, maxAniso);
  const containerSandAlbedo = buildContainerTexture('#9d8663', '#2e2b26', 'SUP-09', 44, maxAniso);
  const sandbagAlbedo = buildSandbagTexture(maxAniso);
  const woodCrateAlbedo = buildWoodCrateTexture(maxAniso);
  const skyDome = buildSkyDomeTexture();
  const contactShadow = buildContactShadowTexture();
  const muzzleFlash = buildMuzzleFlashTexture();
  const softParticle = buildSoftParticleTexture();

  const all: THREE.Texture[] = [
    ground.albedo,
    ground.roughness,
    concreteAlbedo,
    concreteHazardAlbedo,
    containerRedAlbedo,
    containerOliveAlbedo,
    containerBlueAlbedo,
    containerSandAlbedo,
    sandbagAlbedo,
    woodCrateAlbedo,
    skyDome,
    contactShadow,
    muzzleFlash,
    softParticle,
  ];

  return {
    groundAlbedo: ground.albedo,
    groundRoughness: ground.roughness,
    concreteAlbedo,
    concreteHazardAlbedo,
    containerRedAlbedo,
    containerOliveAlbedo,
    containerBlueAlbedo,
    containerSandAlbedo,
    sandbagAlbedo,
    woodCrateAlbedo,
    skyDome,
    contactShadow,
    muzzleFlash,
    softParticle,
    dispose: () => {
      all.forEach((t) => t.dispose());
    },
  };
}
