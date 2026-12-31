import { ShaderChunk, type IUniform, type Material, type WebGLProgramParametersWithUniforms } from 'three';

export interface Patch {
  uniforms?: Record<string, IUniform>;
  vertexPars?: string;
  vertex?: string;
  /** Replaces the starting position of each vertex. */
  begin?: string;
  fragmentPars?: string;
  /** Code inserted after an include in the fragment shader. */
  after?: Record<string, string>;
  /** Replacements inside a shader chunk: [chunk, text, replacement]. */
  within?: [keyof typeof ShaderChunk, string, string][];
}
const swap = (s: string, a: string, b: string) => {
  if (!s.includes(a)) throw new Error(`Shader text not found: ${a}`);
  return s.replace(a, b);
};

/** Extends a standard material. Throws if a three.js update removes the shader code it relies on. */
export function patch<M extends Material>(material: M, key: string, p: Patch): M {
  material.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    Object.assign(s.uniforms, p.uniforms);
    if (p.vertexPars)
      s.vertexShader = swap(s.vertexShader, '#include <common>', `#include <common>\n${p.vertexPars}`);
    if (p.vertex)
      s.vertexShader = swap(
        s.vertexShader,
        '#include <project_vertex>',
        `#include <project_vertex>\n${p.vertex}`,
      );
    if (p.begin) s.vertexShader = swap(s.vertexShader, '#include <begin_vertex>', p.begin);
    if (p.fragmentPars)
      s.fragmentShader = swap(s.fragmentShader, '#include <common>', `#include <common>\n${p.fragmentPars}`);
    const chunks = new Map<string, string>();
    for (const [name, a, b] of p.within ?? [])
      chunks.set(name, swap(chunks.get(name) ?? ShaderChunk[name], a, b));
    for (const [name, text] of Object.entries(p.after ?? {})) {
      const inc = `#include <${name}>`;
      s.fragmentShader = swap(s.fragmentShader, inc, `${chunks.get(name) ?? inc}\n${text}`);
      chunks.delete(name);
    }
    for (const [name, text] of chunks) s.fragmentShader = swap(s.fragmentShader, `#include <${name}>`, text);
  };
  material.customProgramCacheKey = () => key;
  return material;
}
