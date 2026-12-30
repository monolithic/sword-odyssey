import * as T from 'three'
import { clamp } from '../core/spline3d'

export interface PBRTextureSet {
  needles: T.Texture
  meadowColor: T.Texture
  meadowNormal: T.Texture
  barkColor: T.Texture
  barkNormal: T.Texture
  cliffColor: T.Texture
  cliffNormal: T.Texture
  waterNormal: T.Texture
  jointNormalAO: T.Texture
  grainNormalRoughness: T.Texture
  markDirty: () => void
  dispose: () => void
}

// Periodic value noise and distance to a Voronoi bisector. The lattice wraps on both axes,
// so the derivatives also match across the texture boundary.
function stoneHash(x: number, y: number) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function periodic(u: number, v: number, n: number) {
  const x = u * n,
    y = v * n,
    i = Math.floor(x),
    j = Math.floor(y)
  const a = i & (n - 1),
    b = j & (n - 1),
    c = (i + 1) & (n - 1),
    d = (j + 1) & (n - 1)
  const fx = x - i,
    fy = y - j
  const sx = fx * fx * (3 - 2 * fx),
    sy = fy * fy * (3 - 2 * fy)
  return (
    (stoneHash(a, b) * (1 - sx) + stoneHash(c, b) * sx) * (1 - sy) +
    (stoneHash(a, d) * (1 - sx) + stoneHash(c, d) * sx) * sy
  )
}

function fracture(u: number, v: number) {
  const x = u * 4,
    y = v * 8
  const i = Math.floor(x),
    j = Math.floor(y)
  let near = 10,
    next = 10
  for (let b = j - 1; b <= j + 1; b++)
    for (let a = i - 1; a <= i + 1; a++) {
      const dx = a + 0.12 + 0.76 * stoneHash(a & 3, b & 7) - x
      const dy = b + 0.12 + 0.76 * stoneHash((a & 3) + 17, b & 7) - y
      const d = dx * dx + dy * dy
      if (d < near) {
        next = near
        near = d
      } else next = Math.min(next, d)
    }
  return Math.sqrt(next) - Math.sqrt(near)
}

function paintedCanvas(size: number, paint: (u: number, v: number, d: Uint8ClampedArray, k: number) => void) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  const pixels = ctx.createImageData(size, size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4
      paint(x / size, y / size, pixels.data, k)
      pixels.data[k + 3] = 255
    }
  ctx.putImageData(pixels, 0, 0)
  return c
}

function albedo(kind: 'cliff' | 'meadow' | 'bark') {
  const meadow = kind === 'meadow',
    bark = kind === 'bark'
  return paintedCanvas(kind === 'cliff' ? 1024 : 512, (u, v, d, k) => {
    const coarse = periodic(u, v, 4)
    const grain = periodic(u, v, 512) - 0.5
    const speck = periodic(u, v, 128) - 0.5
    const mid = periodic(u, v, 16)
    const fleck = periodic(u, v, 64)
    const a = u + 0.08 * coarse + 0.018 * mid + 0.006 * fleck
    const b = v + 0.055 * coarse + 0.012 * mid + 0.004 * speck
    if (meadow) {
      const tuft = periodic(a, b * 2, 128)
      const value = 0.52 + 0.32 * mid + 0.22 * coarse + 0.38 * speck + 0.58 * grain + 0.34 * tuft
      const straw = clamp((tuft + grain * 0.52 - 0.75) * 3) * (0.42 + fleck)
      d[k] = (64 + 38 * coarse + 65 * straw) * value
      d[k + 1] = (88 + 32 * mid + 51 * straw) * value
      d[k + 2] = (45 + 20 * mid + 29 * straw) * value
      return
    }
    const cut = bark
      ? periodic(a * 8, b, 16)
      : fracture(a + 0.018 * fleck + 0.005 * speck, b * 2 + 0.019 * fleck + 0.009 * speck)
    const seam = 1 - clamp(cut * (bark ? 2.1 : 12))
    const strata = periodic(a, b * 4, 32)
    const veins = 1 - Math.abs(strata * 2 - 1)
    const light =
      0.36 + 0.43 * coarse + 0.32 * mid + 0.22 * fleck + 0.18 * veins + 0.29 * speck + 0.25 * grain
    const value = light * (1 - seam * (bark ? 0.61 : 0.16 + 0.43 * mid)) * (bark ? 1 : 0.875 + 0.25 * veins)
    d[k] = (bark ? 117 : 134 + mid * 27) * value
    d[k + 1] = (bark ? 82 : 133 + coarse * 19) * value
    d[k + 2] = (bark ? 58 : 132 + mid * 9) * value
  })
}

// Packed linear maps: signed tangent normal XY in RG, cavity visibility / crystal roughness in B.
// Avoid alpha premultiplication and two extra triplanar sampler sets.
function mineralDetail(micro: boolean) {
  const size = micro ? 512 : 1024
  const height = new Float32Array(size * size)
  const mask = new Float32Array(height.length)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size,
        k = y * size + x
      const fine = periodic(u, v, 256)
      if (micro) {
        const chip = periodic(u, v, 64)
        const grain = stoneHash(x, y)
        height[k] = 0.52 * chip + 0.34 * fine + 0.14 * grain
        mask[k] = 0.78 - 0.51 * clamp((chip + 0.42 * fine - 0.87) * 4) + 0.19 * (grain - 0.5)
      } else {
        const warp = periodic(u, v, 8)
        const a = u + 0.092 * warp + 0.022 * periodic(u, v, 32) + 0.006 * fine
        const b = v + 0.04 * periodic(u, v, 4) + 0.008 * periodic(u, v, 64) + 0.004 * fine
        const gap = fracture(a, b)
        const seam = 1 - clamp(gap * 14)
        const strata = periodic(a, b * 4, 16)
        const line = 1 - clamp(Math.abs(strata - 0.43) * 13)
        height[k] = 0.34 * warp + 0.25 * strata + 0.12 * fine - 0.27 * seam - 0.075 * line
        mask[k] = (1 - (0.23 + 0.56 * strata) * seam - 0.08 * (1 - clamp(gap * 4))) * (1 - 0.43 * line)
      }
    }
  return paintedCanvas(size, (u, v, d, k) => {
    const x = u * size,
      y = v * size
    const row = y * size,
      wrap = size - 1
    const dx = (height[row + ((x - 1) & wrap)] - height[row + ((x + 1) & wrap)]) * (micro ? 2.1 : 4.2)
    const dy =
      (height[((y + 1) & wrap) * size + x] - height[((y - 1) & wrap) * size + x]) * (micro ? 2.1 : 4.2)
    const scale = 127 / Math.sqrt(1 + dx * dx + dy * dy)
    d[k] = 128 + dx * scale
    d[k + 1] = 128 + dy * scale
    d[k + 2] = mask[k / 4] * 255
  })
}

/** Tangent-space RGB normals from periodic Sobel gradients of the procedural albedo. */
function deriveNormalCanvas(colorCanvas: HTMLCanvasElement, strength = 2.4): HTMLCanvasElement {
  const w = Math.min(512, colorCanvas.width)
  const h = Math.min(512, colorCanvas.height)
  const srcC = document.createElement('canvas')
  srcC.width = w
  srcC.height = h
  const sCtx = srcC.getContext('2d')!
  sCtx.drawImage(colorCanvas, 0, 0, w, h)
  const sd = sCtx.getImageData(0, 0, w, h).data
  const rawLum = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    rawLum[i] = (0.299 * sd[i * 4] + 0.587 * sd[i * 4 + 1] + 0.114 * sd[i * 4 + 2]) / 255
  }
  // 3x3 box-blur luminance before Sobel to remove high-frequency grain pixel crunch ("deep-fried" noise)
  const lum = new Float32Array(w * h)
  const rawAt = (x: number, y: number) => rawLum[((y + h) % h) * w + ((x + w) % w)]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      lum[y * w + x] =
        (rawAt(x - 1, y - 1) +
          rawAt(x, y - 1) +
          rawAt(x + 1, y - 1) +
          rawAt(x - 1, y) +
          2 * rawAt(x, y) +
          rawAt(x + 1, y) +
          rawAt(x - 1, y + 1) +
          rawAt(x, y + 1) +
          rawAt(x + 1, y + 1)) /
        10
    }
  }

  const outC = document.createElement('canvas')
  outC.width = w
  outC.height = h
  const oCtx = outC.getContext('2d')!
  const out = oCtx.createImageData(w, h)
  const od = out.data

  const at = (x: number, y: number) => lum[((y + h) % h) * w + ((x + w) % w)]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx =
        at(x + 1, y - 1) +
        2 * at(x + 1, y) +
        at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1))
      const gy =
        at(x - 1, y + 1) +
        2 * at(x, y + 1) +
        at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1))
      const nx = -gx * strength
      const ny = -gy * strength
      const nz = 1.0
      const invLen = 1 / Math.hypot(nx, ny, nz)
      const idx = (y * w + x) * 4
      od[idx] = Math.round(clamp(nx * invLen * 0.5 + 0.5) * 255)
      od[idx + 1] = Math.round(clamp(ny * invLen * 0.5 + 0.5) * 255)
      od[idx + 2] = Math.round(clamp(nz * invLen * 0.5 + 0.5) * 255)
      od[idx + 3] = 255
    }
  }
  oCtx.putImageData(out, 0, 0)
  return outC
}

/** Procedural tileable rippling water normal map for the crystal mountain creek */
function createWaterNormalCanvas(): HTMLCanvasElement {
  const s = 256
  const c = document.createElement('canvas')
  c.width = s
  c.height = s
  const ctx = c.getContext('2d')!
  const im = ctx.createImageData(s, s)
  const d = im.data
  // Periodic, anisotropic wind waves. Different frequencies have independent
  // bearings and phases to avoid the lattice produced by crossed sine waves.
  const height = new Float32Array(s * s)
  for (let i = 0; i < 38; i++) {
    const azimuth = 1.36 + 0.8 * Math.sin(i * 134.4)
    const k = 3 * 1.086 ** i
    const a = (Math.round(k * Math.cos(azimuth)) * Math.PI * 2) / s
    const b = (Math.round(k * Math.sin(azimuth)) * Math.PI * 2) / s
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        height[y * s + x] += Math.sin(x * a + y * b + i * 38.745) / k
      }
  }
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const dx = (height[y * s + ((x + 1) % s)] - height[y * s + ((x + s - 1) % s)]) * 2.5
      const dy = (height[((y + 1) % s) * s + x] - height[((y + s - 1) % s) * s + x]) * 1.85
      const len = Math.hypot(dx, dy, 1)
      const i = (y * s + x) * 4
      d[i] = Math.round(((dx / len) * 0.5 + 0.5) * 255)
      d[i + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255)
      d[i + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255)
      d[i + 3] = 255
    }
  ctx.putImageData(im, 0, 0)
  return c
}

function wrapTex(canvas: HTMLCanvasElement, repeatX: number, repeatY: number, isColor: boolean) {
  const tex = new T.CanvasTexture(canvas)
  tex.wrapS = T.RepeatWrapping
  tex.wrapT = T.RepeatWrapping
  tex.repeat.set(repeatX, repeatY)
  tex.anisotropy = 8
  if (isColor) tex.colorSpace = T.SRGBColorSpace
  return tex
}

// One frond per card. Draw opaque twigs first, then individual needle sprays.
// The transparent texels contain no white matte, even in the lower mip levels.
function coniferTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const ctx = c.getContext('2d')!
  let seed = 918
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  function line(x: number, y: number, u: number, v: number, width: number, color: string) {
    ctx.beginPath()
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.stroke()
  }
  line(256, 0, 256, 485, 10, '#493826')
  for (let i = 0; i < 48; i++) {
    const t = i / 48,
      side = i % 2 ? 1 : -1
    const x = 256 + side * (1 - t ** 2) * (134 + rand() * 92)
    const y = 435 * t,
      end = y + 32 + rand() * 82 * (1 - t)
    line(256, y, x, end, 6 - 3 * t, '#394833')
    for (let j = 0; j < 63; j++) {
      const u = j / 63,
        a = 256 + (x - 256) * u,
        b = y + (end - y) * u
      const color = ['#112d2c', '#204532', '#366041', '#75833f'][Math.floor(rand() * 2.4 + u * 1.55)]
      line(a, b, a + side * (rand() * 30 + 4), b + rand() * 42 - 12, 1.5 + rand() * 2.8, color)
    }
  }
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.premultiplyAlpha = true
  tex.anisotropy = 4
  return tex
}

export async function loadPBRTextures(): Promise<PBRTextureSet> {
  const meadowC = albedo('meadow')
  const barkC = albedo('bark')
  const cliffC = albedo('cliff')
  const jointNormalAO = wrapTex(mineralDetail(false), 1, 1, false)
  const grainNormalRoughness = wrapTex(mineralDetail(true), 1, 1, false)
  const needles = coniferTexture()

  const meadowColor = wrapTex(meadowC, 1, 1, true)
  const meadowNormal = wrapTex(deriveNormalCanvas(meadowC, 0.85), 1, 1, false)
  meadowColor.offset.set(0.37, 0.19)
  meadowNormal.offset.set(0.37, 0.19)
  const barkColor = wrapTex(barkC, 2, 1, true)
  const barkNormal = wrapTex(deriveNormalCanvas(barkC, 1.3), 2, 1, false)
  const cliffColor = wrapTex(cliffC, 1, 1, true)
  const cliffNormal = wrapTex(deriveNormalCanvas(cliffC, 1.05), 1, 1, false)
  const waterNormal = wrapTex(createWaterNormalCanvas(), 2, 18, false)

  const all = [
    needles,
    meadowColor,
    meadowNormal,
    barkColor,
    barkNormal,
    cliffColor,
    cliffNormal,
    waterNormal,
    jointNormalAO,
    grainNormalRoughness,
  ]
  return {
    needles,
    meadowColor,
    meadowNormal,
    barkColor,
    barkNormal,
    cliffColor,
    cliffNormal,
    waterNormal,
    jointNormalAO,
    grainNormalRoughness,
    markDirty() {
      for (const t of all) t.needsUpdate = true
    },
    dispose() {
      for (const t of all) t.dispose()
    },
  }
}
