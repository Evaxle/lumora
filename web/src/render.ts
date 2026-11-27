import { baseGrade, crop, surface, type Grade } from './core'
import { buildGrade, type Cube } from './grade'
const vertex =
  '#version 300 es\nin vec2 p;out vec2 uv;void main(){uv=vec2((p.x+1.)*.5,(1.-p.y)*.5);gl_Position=vec4(p,0,1);}'
const fragment = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 uv;out vec4 pixel;
uniform sampler2D source;uniform sampler3D grade;uniform vec4 rect;uniform vec4 spatial;uniform vec2 texel;uniform vec4 calibration;uniform float bloom;uniform vec4 extra;
void main(){
vec2 t=rect.xy+uv*rect.zw;
vec2 radial=t-.5;float rr=dot(radial,radial);t=.5+radial*(1.+calibration.x*rr+calibration.y*rr*rr);
vec3 c=texture(source,t).rgb;if(calibration.z!=0.)c.r=texture(source,t+radial*rr*calibration.z).r;if(calibration.w!=0.)c.b=texture(source,t+radial*rr*calibration.w).b;
if(spatial.z!=0.||spatial.w!=0.||bloom!=0.||any(notEqual(extra,vec4(0.)))){
vec3 blur=(texture(source,t+vec2(texel.x,0)).rgb+texture(source,t-vec2(texel.x,0)).rgb+texture(source,t+vec2(0,texel.y)).rgb+texture(source,t-vec2(0,texel.y)).rgb)*.25;
c=mix(c,blur,spatial.w*(1.-smoothstep(.015,.12,length(c-blur))))+(c-blur)*spatial.z+max(blur-.7,0.)*bloom;
vec3 wide=(texture(source,t+texel*4.).rgb+texture(source,t-texel*4.).rgb+texture(source,t+texel*vec2(4.,-4.)).rgb+texture(source,t+texel*vec2(-4.,4.)).rgb)*.25;
float luma=dot(c,vec3(.2126,.7152,.0722));float lb=dot(blur,vec3(.2126,.7152,.0722));
c=mix(c,blur+(luma-lb),extra.w*(1.-smoothstep(.015,.12,abs(luma-lb))))+(c-wide)*extra.x*.5+(c-blur)*extra.y*.7;
c.r+=max(max(wide.g,wide.b)-.72,0.)*extra.z*.65;
}
c=texture(grade,clamp(c,0.,1.)*(16./17.)+.5/17.).rgb;
float noise=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;
pixel=vec4(c*(1.-spatial.x*smoothstep(.2,.72,length(uv-.5)))+noise*spatial.y,1.);
}`
export interface Frame {
  ratio: number
  zoom: number
  x: number
  y: number
  squeeze: number
  grade: Grade
  calibration?: [number, number, number, number]
  cube?: Cube
}
const neutralGrade = JSON.stringify(baseGrade)
export function needsGrading(f: Frame) {
  return Boolean(
    f.calibration ||
      f.cube ||
      (f.grade !== baseGrade && JSON.stringify(f.grade) !== neutralGrade),
  )
}
export class Renderer {
  gl: WebGL2RenderingContext | null
  program?: WebGLProgram
  source?: WebGLTexture
  lut?: WebGLTexture
  key = ''
  size = ''
  uniforms = new Map<string, WebGLUniformLocation | null>()
  lastCube?: Cube
  table?: Uint8Array
  constructor(
    readonly canvas: HTMLCanvasElement,
    raster = false,
  ) {
    this.gl = raster
      ? null
      : canvas.getContext('webgl2', {
          alpha: false,
          antialias: false,
          preserveDrawingBuffer: true,
        })
    const gl = this.gl
    if (!gl) return
    const prog = gl.createProgram()!
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      gl.attachShader(prog, s)
      gl.deleteShader(s)
    }
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(prog) || 'GPU initialization failed')
    this.program = prog
    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    )
    const pos = gl.getAttribLocation(prog, 'p')
    gl.enableVertexAttribArray(pos)
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0)
    this.source = gl.createTexture()!
    this.lut = gl.createTexture()!
    for (const [unit, target, texture, name] of [
      [0, gl.TEXTURE_2D, this.source, 'source'],
      [1, gl.TEXTURE_3D, this.lut, 'grade'],
    ] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(target, texture)
      for (const param of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(target, param, gl.LINEAR)
      for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(target, param, gl.CLAMP_TO_EDGE)
      gl.uniform1i(gl.getUniformLocation(prog, name), unit)
    }
  }
  draw(
    image: CanvasImageSource,
    w: number,
    h: number,
    f: Frame,
    width: number,
    height: number,
  ) {
    if (!w || !h) return
    const c = this.canvas,
      gl = this.gl,
      g = f.grade,
      rect = crop(w, h, f.ratio, f.zoom, f.x, f.y, f.squeeze)
    width = Math.max(1, Math.round(width))
    height = Math.max(1, Math.round(height))
    if (c.width !== width) c.width = width
    if (c.height !== height) c.height = height
    if (!gl && !needsGrading(f)) {
      const ctx = c.getContext('2d')!
      ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, width, height)
      return
    }
    const key = JSON.stringify(g),
      changed = key !== this.key || f.cube !== this.lastCube
    if (changed) {
      this.table = buildGrade(g, f.cube)
      this.key = key
      this.lastCube = f.cube
    }
    if (gl) {
      const u = (n: string) => {
        if (!this.uniforms.has(n))
          this.uniforms.set(n, gl.getUniformLocation(this.program!, n))
        return this.uniforms.get(n) ?? null
      }
      gl.viewport(0, 0, width, height)
      gl.activeTexture(gl.TEXTURE0)
      const size = w + 'x' + h
      if (size === this.size)
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          image as TexImageSource,
        )
      else
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          image as TexImageSource,
        )
      this.size = size
      if (changed) {
        gl.activeTexture(gl.TEXTURE1)
        gl.texImage3D(
          gl.TEXTURE_3D,
          0,
          gl.RGBA8,
          17,
          17,
          17,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          this.table!,
        )
      }
      gl.uniform4f(u('rect'), rect.x / w, rect.y / h, rect.w / w, rect.h / h)
      gl.uniform4f(
        u('spatial'),
        g.vignette,
        g.grain +
          (g.profile === 'Fine Grain Monochrome' ? 0.04 * g.intensity : 0),
        g.sharpness,
        g.denoise,
      )
      gl.uniform2f(u('texel'), 1 / w, 1 / h)
      gl.uniform4f(
        u('calibration'),
        ...(f.calibration || ([0, 0, 0, 0] as const)),
      )
      gl.uniform1f(u('bloom'), g.bloom)
      gl.uniform4f(u('extra'), g.clarity, g.texture, g.halation, g.chromaNoise)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      return
    }
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, width, height)
    if (key === neutralGrade && !f.cube) return
    const im = ctx.getImageData(0, 0, width, height),
      d = im.data,
      t = this.table!
    for (let i = 0; i < d.length; i += 4) {
      const r = (d[i] * 16) / 255,
        g = (d[i + 1] * 16) / 255,
        b = (d[i + 2] * 16) / 255,
        ri = Math.min(15, r | 0),
        gi = Math.min(15, g | 0),
        bi = Math.min(15, b | 0),
        fr = r - ri,
        fg = g - gi,
        fb = b - bi,
        base = (ri + gi * 17 + bi * 289) * 4
      for (let k = 0; k < 3; k++) {
        const j = base + k,
          a = t[j] + fr * (t[j + 4] - t[j]),
          c = t[j + 68] + fr * (t[j + 72] - t[j + 68]),
          e = t[j + 1156] + fr * (t[j + 1160] - t[j + 1156]),
          f = t[j + 1224] + fr * (t[j + 1228] - t[j + 1224])
        d[i + k] = (a + (c - a) * fg) * (1 - fb) + (e + (f - e) * fg) * fb
      }
    }
    ctx.putImageData(im, 0, 0)
  }
  destroy() {
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
export function thumbnail(c: HTMLCanvasElement) {
  const t = surface(200, (200 * c.height) / c.width)
  t.getContext('2d')!.drawImage(c, 0, 0, t.width, t.height)
  return t
}
