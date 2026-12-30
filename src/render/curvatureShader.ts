import * as T from 'three'
import type { PBRTextureSet } from './pbrTextures'

export const worldUniforms = {
  uTime: { value: 0 },
  uCurvature: { value: 0.22 },
  uSunDir: { value: new T.Vector3(0.32, 0.27, -0.95).normalize() },
  uSunColor: { value: new T.Color(0xffcf88) },
  uSkyColor: { value: new T.Color(0x355c8e) },
  uFogColor: { value: new T.Color(0xe0bda8) },
  uLightLevel: { value: 1.08 },
  uSwordPos: { value: new T.Vector3(0, 320, 0) },
  uSwordColor: { value: new T.Color(0x52f8ee) },
  uSwordStrength: { value: 0.8 },
}

/**
 * Shared optical world curvature and localized sword glow.
 * Applied uniformly to terrain, 3D foliage, giant trees, chains, peaks, AND cultivators so Stage 2 AI
 * racers NEVER sink below curved terrain!
 */
export function applyWorldCurvature<M extends T.Material>(material: M, swordBounceWeight = 0.16): M {
  const prev = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer)
    Object.assign(shader.uniforms, {
      uCurvature: worldUniforms.uCurvature,
      uSwordPos: worldUniforms.uSwordPos,
      uSwordColor: worldUniforms.uSwordColor,
      uSwordStrength: worldUniforms.uSwordStrength,
      uBounceWeight: { value: swordBounceWeight },
    })

    shader.vertexShader =
      'uniform float uCurvature;\nvarying vec3 vOdysseyWorldP;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      vec4 mvPosition = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        mvPosition = instanceMatrix * mvPosition;
      #endif
      vec4 odysseyWP = modelMatrix * mvPosition;
      vOdysseyWorldP = odysseyWP.xyz;
      mvPosition = viewMatrix * odysseyWP;
      float fwdDist = max(0.0, -mvPosition.z - 16.0);
      float bend = uCurvature * (fwdDist * fwdDist * 0.00012);
      mvPosition.y += min(bend, 48.0);
      gl_Position = projectionMatrix * mvPosition;
    `,
      )

    if (swordBounceWeight > 0) {
      shader.fragmentShader =
        `uniform vec3 uSwordPos, uSwordColor;
        uniform float uSwordStrength, uBounceWeight;
        varying vec3 vOdysseyWorldP;
        float oHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float oNoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(oHash(i), oHash(i + vec2(1.0, 0.0)), f.x),
                     mix(oHash(i + vec2(0.0, 1.0)), oHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }\n` +
        shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `
        vec3 sDiff = vOdysseyWorldP - uSwordPos;
        float sDist2 = dot(sDiff, sDiff);
        float sGlow = (uSwordStrength * uBounceWeight * 0.24) / (1.0 + sDist2 * 0.75);
        gl_FragColor.rgb += uSwordColor * min(sGlow, 0.14);
        #include <dithering_fragment>
      `,
        )
    }
  }
  material.customProgramCacheKey = () => `taixu_v3_${swordBounceWeight.toFixed(2)}`
  return material
}

/** Blend albedo and height gradients in the same world basis, before PBR lighting. */
export function triplanar(tex: PBRTextureSet, sea: number) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.92 })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      oRock: { value: tex.cliffColor },
      oGrass: { value: tex.meadowColor },
      oRockN: { value: tex.cliffNormal },
      oGrassN: { value: tex.meadowNormal },
      oJoints: { value: tex.jointNormalAO },
      oGrain: { value: tex.grainNormalRoughness },
      oSea: { value: sea },
    })
    shader.vertexShader =
      'varying vec3 vOdysseyWorldN; varying float vDamp; varying float vIsInstanced; attribute float damp;\n' +
      shader.vertexShader.replace(
        '#include <defaultnormal_vertex>',
        `
        #include <defaultnormal_vertex>
        vOdysseyWorldN = inverseTransformDirection(transformedNormal, viewMatrix);
        vDamp = damp;
        #ifdef USE_INSTANCING
          vIsInstanced = 1.0;
        #else
          vIsInstanced = 0.0;
        #endif
      `,
      )
    shader.fragmentShader =
      `
      varying vec3 vOdysseyWorldN;
      varying float vDamp;
      varying float vIsInstanced;
      uniform sampler2D oRock, oGrass, oRockN, oGrassN;
      uniform sampler2D oJoints, oGrain;
      uniform float oSea;

      vec4 odysseyDetail(sampler2D surface, vec3 uv, vec3 w) {
        vec3 a = texture2D(surface,uv.zy).rgb;
        vec3 b = texture2D(surface,uv.xz).rgb;
        vec3 c = texture2D(surface,uv.xy).rgb;
        vec3 g = vec3(0.,a.yx*2.-1.)*w.x + vec3(b.x*2.-1.,0.,b.y*2.-1.)*w.y
               + vec3(c.xy*2.-1.,0.)*w.z;
        return vec4(g,dot(vec3(a.z,b.z,c.z),w));
      }
    ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      vec3 n = normalize(vOdysseyWorldN) * (gl_FrontFacing ? 1. : -1.);
      vec3 p = vOdysseyWorldP;
      vec3 w = pow(abs(n),vec3(4.));
      w /= max(.0001,dot(w,vec3(1.)));
      float slope = 1. - max(n.y,0.);
      vec2 plane = p.xz + vec2(.38,-.72)*p.y;
      float macro = oNoise(plane / 50.);
      float patchiness = oNoise(plane*.29);
      float wet = clamp(max(vDamp, 1.-smoothstep(1.,9.,p.y-oSea))+.22*macro-.08,0.,1.);
      float steep = smoothstep(.11,.42,slope+patchiness*.17-.07);
      steep = max(steep,smoothstep(.52,.9,vDamp));
      if (vIsInstanced > 0.5) {
        steep = max(steep,.87-.38*vDamp);
      }
      vec3 warp = vec3(oNoise(p.zy*.11),oNoise(p.xz*.12),oNoise(p.xy*.09));
      vec3 r = p/13. + macro*1.62 + .17*warp;
      if (vIsInstanced > 0.5) {
        r += vec3(.16,.38,.27);
      }
      vec2 grassUV = p.xz*.15 + vec2(.37,.19) + warp.xz*.32;
      vec3 rock = texture2D(oRock,r.zy).rgb*w.x + texture2D(oRock,r.xz).rgb*w.y
                + texture2D(oRock,r.xy).rgb*w.z;
      float band = sin(p.y*.69 + macro*8.5 + patchiness*2.3 + warp.z*3.);
      float ledge = smoothstep(-.85,.74,band);
      float overhangAO = mix(.58,1.,smoothstep(-.76,.12,n.y));
      rock *= mix(.64,1.17,ledge) * (.63+.54*patchiness);
      vec3 moss = texture2D(oGrass,grassUV).rgb * mix(vec3(.57,.74,.66), vec3(1.23,1.15,.82), macro);
      float range = distance(p,cameraPosition);
      float detail = 1.-smoothstep(19.,85.,range);
      float closeUp = 1.-smoothstep(3.,19.,range);
      vec4 joint = vec4(0.,0.,0.,1.);
      vec4 grain = vec4(0.,0.,0.,.73);
      if(detail>0.) joint = odysseyDetail(oJoints,p/5.+warp*.38+macro,w);
      if(closeUp>0.) grain = odysseyDetail(oGrain,p/.5+warp,w);
      float cavity = mix(1.,joint.a,detail*(.42+.58*steep));
      float crystal = closeUp * (1.-smoothstep(.26,.61,grain.a));
      diffuseColor.rgb *= mix(moss*vec3(.59,.66,.56),rock*vec3(.84,.89,.94),steep)
                        * mix(.64,1.26,macro)*overhangAO*(1.-.32*wet)*cavity
                        * (1.+.22*crystal+.16*(grain.a-.73)*closeUp);
    `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
      #include <roughnessmap_fragment>
      roughnessFactor = clamp(mix(.92,.31,wet) + (grain.a-.73)*closeUp*.46
                              - crystal*.18 + (1.-cavity)*.14,.15,.98);
    `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      vec2 nx = texture2D(oRockN,r.zy).xy*2.-1.;
      vec2 ny = texture2D(oRockN,r.xz).xy*2.-1.;
      vec2 nz = texture2D(oRockN,r.xy).xy*2.-1.;
      vec2 lawn = texture2D(oGrassN,grassUV).xy*2.-1.;
      vec3 grad = mix(vec3(lawn.x,0.,lawn.y),
        vec3(0.,nx.y,nx.x)*w.x+vec3(ny.x,0.,ny.y)*w.y+vec3(nz,0.)*w.z, steep);
      grad += joint.xyz*detail*(.54+1.18*steep) + grain.xyz*closeUp*(.49+.31*wet);
      grad -= n * dot(n, grad);
      normal = normalize(normal + mat3(viewMatrix) * grad * .86);
    `,
        )
  }
  applyWorldCurvature(material, 0.16)
  material.customProgramCacheKey = () => 'odyssey-triplanar'
  return material
}
