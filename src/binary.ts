/** Extensions skipped without reading: images, media, fonts, archives, executables, databases, models. */
export const BINARY_EXTENSIONS: ReadonlySet<string> = new Set(
  `
  png jpg jpeg gif bmp ico icns webp avif tif tiff psd heic heif raw cr2 nef svg svgz eps ai
  mp3 mp4 m4a m4v mov avi mkv webm wav flac ogg oga ogv opus aac wma wmv flv mpg mpeg 3gp
  ttf otf woff woff2 eot ttc
  pdf doc docx xls xlsx ppt pptx odt ods odp rtf pages numbers key
  zip tar gz tgz bz2 xz 7z rar zst lz4 lzma jar war ear apk aab ipa dmg iso img deb rpm msi cab
  exe dll so dylib bin o a lib class pyc pyo pyd wasm node elf
  sqlite sqlite3 db db3 mdb accdb dbf
  parquet avro orc feather arrow pkl pickle npy npz h5 hdf5 pt pth onnx safetensors ckpt tflite mlmodel gguf
  glb fbx blend 3ds dae stl
  swf fla lockb
  `
    .trim()
    .split(/\s+/),
);

/** Lower-case extension without the dot, or `''`. `.env` and `Makefile` have none. */
export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** True for paths whose extension marks a binary or media file. */
export function hasBinaryExtension(path: string): boolean {
  return BINARY_EXTENSIONS.has(extensionOf(path));
}

const SAMPLE = 8000;

/**
 * Content check, as Git does: a NUL byte in the first 8000 bytes means binary. Text with a
 * high share of other control characters counts as binary too. UTF-16 text has NULs and is
 * treated as binary.
 */
export function isBinary(data: Uint8Array): boolean {
  const len = Math.min(data.length, SAMPLE);
  if (len === 0) return false;
  let control = 0;
  for (let i = 0; i < len; i++) {
    const b = data[i]!;
    if (b === 0) return true;
    // Allowed: tab, LF, VT, FF, CR, ESC (ANSI colors in logs), backspace.
    if (b < 32 && b !== 9 && b !== 10 && b !== 11 && b !== 12 && b !== 13 && b !== 27 && b !== 8) control++;
  }
  return control / len > 0.1;
}
