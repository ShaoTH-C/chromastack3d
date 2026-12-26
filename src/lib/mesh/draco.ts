import type { DracoDecode } from './parseGltf';

interface Handle {
  ptr: number;
}
interface Status {
  ok: () => boolean;
}
interface Geometry extends Handle {
  num_points: () => number;
  num_faces: () => number;
}
interface Attribute extends Handle {
  num_components: () => number;
}
interface Decoder {
  GetEncodedGeometryType: (buffer: Handle) => number;
  DecodeBufferToMesh: (buffer: Handle, mesh: Geometry) => Status;
  GetAttributeByUniqueId: (mesh: Geometry, id: number) => Attribute;
  GetAttributeDataArrayForAllPoints: (mesh: Geometry, attribute: Attribute, type: number, bytes: number, ptr: number) => boolean;
  GetTrianglesUInt32Array: (mesh: Geometry, bytes: number, ptr: number) => boolean;
}
export interface DracoModule {
  Decoder: new () => Decoder;
  DecoderBuffer: new () => Handle & { Init: (data: Int8Array, length: number) => void };
  Mesh: new () => Geometry;
  destroy: (o: unknown) => void;
  _malloc: (bytes: number) => number;
  _free: (ptr: number) => void;
  HEAPF32: Float32Array;
  TRIANGULAR_MESH: number;
  DT_INT8: number;
  DT_UINT8: number;
  DT_INT16: number;
  DT_UINT16: number;
  DT_UINT32: number;
  DT_FLOAT32: number;
}

type View = Int8ArrayConstructor | Uint8ArrayConstructor | Int16ArrayConstructor | Uint16ArrayConstructor | Uint32ArrayConstructor | Float32ArrayConstructor;

export function dracoDecoder(draco: DracoModule): DracoDecode {
  const types: Record<number, [number, View]> = {
    5120: [draco.DT_INT8, Int8Array],
    5121: [draco.DT_UINT8, Uint8Array],
    5122: [draco.DT_INT16, Int16Array],
    5123: [draco.DT_UINT16, Uint16Array],
    5125: [draco.DT_UINT32, Uint32Array],
    5126: [draco.DT_FLOAT32, Float32Array],
  };
  // the heap moves when it grows, so read it after every call
  const copy = <T extends View>(ptr: number, length: number, Type: T) =>
    new Type((draco.HEAPF32.buffer as ArrayBuffer).slice(ptr, ptr + length * Type.BYTES_PER_ELEMENT)) as InstanceType<T>;

  return (bytes, attributes) => {
    const decoder = new draco.Decoder();
    const buffer = new draco.DecoderBuffer();
    const mesh = new draco.Mesh();
    try {
      buffer.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength);
      if (decoder.GetEncodedGeometryType(buffer) !== draco.TRIANGULAR_MESH) throw new Error('not a mesh');
      if (!decoder.DecodeBufferToMesh(buffer, mesh).ok() || mesh.ptr === 0) throw new Error('decode failed');
      const points = mesh.num_points();
      const out: Record<string, ArrayLike<number>> = {};
      for (const [name, { id, componentType }] of Object.entries(attributes)) {
        const attribute = decoder.GetAttributeByUniqueId(mesh, id);
        const [type, Type] = types[componentType] ?? types[5126];
        const length = points * attribute.num_components();
        const size = length * Type.BYTES_PER_ELEMENT;
        const ptr = draco._malloc(size);
        decoder.GetAttributeDataArrayForAllPoints(mesh, attribute, type, size, ptr);
        out[name] = copy(ptr, length, Type);
        draco._free(ptr);
      }
      const corners = mesh.num_faces() * 3;
      const ptr = draco._malloc(corners * 4);
      decoder.GetTrianglesUInt32Array(mesh, corners * 4, ptr);
      const indices = copy(ptr, corners, Uint32Array);
      draco._free(ptr);
      return { indices, attributes: out };
    } finally {
      draco.destroy(mesh);
      draco.destroy(buffer);
      draco.destroy(decoder);
    }
  };
}
