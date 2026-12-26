import wrapperUrl from 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url';
import wasmUrl from 'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url';
import { dracoDecoder, type DracoModule } from './draco';
import type { LoadEnv } from './loadSet';
import { bitmapToTexture } from './picture';
import type { Codecs } from './parseGltf';

function once<T>(make: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => {
    p ??= make().catch((e) => {
      p = null;
      throw e;
    });
    return p;
  };
}

async function get(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
}

const codecs: Codecs = {
  draco: once(async () => {
    const [js, wasm] = await Promise.all([get(wrapperUrl).then((r) => r.text()), get(wasmUrl).then((r) => r.arrayBuffer())]);
    // classic script, and a module worker has no importScripts
    const factory = new Function(`${js}\nreturn DracoDecoderModule;`)() as (config: object) => unknown;
    // The module has its own then(), don't resolve with it
    const { draco } = await new Promise<{ draco: DracoModule }>((done) => {
      factory({ wasmBinary: wasm, onModuleLoaded: (m: DracoModule) => done({ draco: m }) });
    });
    return dracoDecoder(draco);
  }),
  meshopt: once(async () => {
    const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
    await MeshoptDecoder.ready;
    return (count, stride, source, mode, filter) => {
      const out = new Uint8Array(count * stride);
      MeshoptDecoder.decodeGltfBuffer(out, count, stride, source, mode, filter);
      return out;
    };
  }),
};

export const browserEnv: LoadEnv = {
  decode: (bytes, mime) => bitmapToTexture(new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime })),
  codecs,
};
