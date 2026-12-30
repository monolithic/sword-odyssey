# 《御剑太虚 / Sword Odyssey》

> **100% Pure Procedural WebGL2 3D Xianxia Sword-Flight Experience** — **0 external `.glb` models, 0 external image textures, 0 external audio files.**

Play online (GitHub Pages): **https://monolithic.github.io/sword-odyssey/**

---

## Highlights

- **Dual Training Grounds (Zero-Leak In-Place Hot Switch)**
  - **初级试炼 · 山海游历道 (Classic Route · 3.4 km, 6 Acts)**: Golden-hour peaks → Waterfall Amphitheater → Red Canyon & Colossal Sacred Tree Hollow → Interlocking Celestial Iron Chains across Floating Immortal Mountains → Coastal Pine Cliffs → Leap & Deck-Brake onto the 120m Celestial Sword-Ark (`86–281 km/h`).
  - **中级试炼 · 绝壁天坠道 (Plunge Route · 3.1 km, 5 Acts)**: Wingsuit-inspired vertical plunge (`-60°` cloud dive) → Wet Vertical Cliff (real-time cliff shadow + pass-through waterfall curtain) → 11m Twin-Peak Knife-Gap → Translucent Glowing Sapphire Ice Crevasse → Deep Thunderstorm Volumetric Clouds (3D forked lightning + screen raindrop refraction + sunset Ark boarding, `130–320 km/h`).
- **Genuine Jolt Physics WASM**: 120 Hz fixed-timestep dynamic capsule with CCD (`LinearCast`), shared-mesh obstacle & cliff colliders, widened open-air boundary wind-barriers (`>= halfWidth + 14m`, zero mid-course forced recall — physically scrape & spark through turns), and pre-built multi-body batch hooks.
- **100% Procedural Graphics**:
  - `128³` Perlin-Worley Half-Res Ray-Marched Volumetric Clouds with separable depth-bilateral denoising;
  - 13 Canvas-generated PBR textures + World-Space 3-Scale (`50m / 5m / 0.5m`) Triplanar Rock/Meadow/Ice Shaders + Custom HDR HalfFloat Kawase Bloom / FXAA / Raindrop / ACES Post-Process;
  - Pure procedural Xuanxia streamlined armor, dynamic wind-whipped cape, forged swept cloud-wing greatsword, and proximity-lit cyan-gold `BoundaryWindRibbons` (护道流风).
- **Native Web Audio 3D HRTF Soundscape**: `PannerNode (HRTF)` + orthonormal camera-synced `AudioListener`, zero continuous oscillator drones, organic mountain air + variable-rate cape whipping, dual zone convolver reverbs (Canyon Stone vs Glacial Ice), tree-hollow occlusion lowpass, pelting raindrops, localized lightning crack + weak-rolloff rolling mountain thunder, and `WaveShaperNode` soft peak limiter (`<= 0.96`).

---

## Controls

| Key / Input | Action |
| :--- | :--- |
| `W` / `↑` | 催剑提速 (Accelerate) |
| `A` / `D` / `←` / `→` | 压弯转向 (Steer) |
| `S + A/D` | 斩风切弯 (Edge Carve — sharp turn + fast Qi charge) |
| `Shift` | 长虹破境 (Prism Surge — high-speed burst) |
| `Space` | 踏气腾跃 (Jump) |
| `Mouse Drag` / `Q` `E` | 360° 自由环绕观景 (Free-Orbit Camera) |
| `F` | 镜头自动回正 / 锁定角度 (Toggle Orbit Lock) |
| `V` | 切换追视 / 第一人称剑锋视角 (Chase / Blade View) |
| `C` | 电影 / 舒适镜头模式 (Cinema / Comfort Mode) |
| `M` / `P` / `R` | 静音 / 暂停 / 重开 (Mute / Pause / Restart) |

---

## Local Development

```bash
npm install
npm run dev        # Dev server at http://localhost:5174/
npm run typecheck  # TypeScript strict check
npm test           # 126 automated tests (real Jolt WASM, Raycaster, Web Audio)
npm run build      # Production static bundle -> dist/
npm run preview    # Preview production bundle at http://localhost:4174/
```
