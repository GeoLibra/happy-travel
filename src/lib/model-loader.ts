import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import localforage from 'localforage';

// Configure localforage
localforage.config({
  name: 'happy-travel',
  storeName: 'models'
});

const GLB_MAGIC_LITTLE_ENDIAN = 0x46546c67; // 'glTF'

export const isValidGlbBuffer = (buffer: unknown): buffer is ArrayBuffer => {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 12) {
    return false;
  }
  const view = new DataView(buffer);
  return view.getUint32(0, true) === GLB_MAGIC_LITTLE_ENDIAN;
};

const createGLTFLoader = () => {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
};

const parseGLTFBuffer = (buffer: ArrayBuffer): Promise<GLTF> => {
  return new Promise<GLTF>((resolve, reject) => {
    const loader = createGLTFLoader();
    loader.parse(
      buffer,
      '',
      (result) => {
        resolve(result);
      },
      (error) => {
        console.error('[ModelLoader] Error parsing GLTF buffer:', error);
        reject(error);
      }
    );
  });
};

export const loadModelWithCache = async (
  url: string,
  onProgress?: (progress: number) => void
): Promise<GLTF> => {
  const cachedModel = await localforage.getItem<ArrayBuffer>(url).catch(() => null);

  if (cachedModel) {
    if (isValidGlbBuffer(cachedModel)) {
      try {
        console.log(`[ModelLoader] Loading ${url} from cache`);
        const parsed = await parseGLTFBuffer(cachedModel);
        onProgress?.(100);
        return parsed;
      } catch {
        console.warn(`[ModelLoader] Evicting corrupted cached model for ${url}`);
        await localforage.removeItem(url).catch(() => {});
      }
    } else {
      console.warn(`[ModelLoader] Evicting non-GLB cached entry for ${url}`);
      await localforage.removeItem(url).catch(() => {});
    }
  }

  console.log(`[ModelLoader] Fetching ${url} from server`);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch model: ${response.statusText}`);
  }

  let arrayBuffer: ArrayBuffer;
  const contentLengthHeader = response.headers.get('content-length');
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

  if (response.body && Number.isFinite(totalBytes) && totalBytes > 0 && onProgress) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let receivedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        receivedBytes += value.byteLength;
        const pct = Math.min(96, Math.round((receivedBytes / totalBytes) * 96));
        onProgress(pct);
      }
    }

    const merged = new Uint8Array(receivedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    arrayBuffer = merged.buffer;
  } else {
    arrayBuffer = await response.arrayBuffer();
  }

  if (!isValidGlbBuffer(arrayBuffer)) {
    throw new Error(`Fetched asset for ${url} is not a valid GLB binary`);
  }

  // Parse before caching so transient HTML fallbacks or truncated downloads
  // can never poison IndexedDB across reloads.
  const parsed = await parseGLTFBuffer(arrayBuffer);
  onProgress?.(100);

  void localforage.setItem(url, arrayBuffer).catch(() => {});

  return parsed;
};
