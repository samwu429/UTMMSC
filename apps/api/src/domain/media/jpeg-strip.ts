/**
 * Strips metadata from a JPEG without decoding it, for wall images. The phone already re-encodes every photo through a
 * canvas, which writes no metadata; this is the second line, for an upload that skipped the phone's pipeline. It walks
 * the marker segments from SOI and drops APP1 (EXIF and XMP, where cameras put GPS), APP3 to APP15 (APP13 holds IPTC)
 * and COM, keeping APP0 (JFIF), APP2 (the ICC colour profile), the quantisation and Huffman tables, the frame header,
 * the restart interval and every scan with its entropy-coded data exactly as they are. The walk continues through the
 * scans of a progressive JPEG (so a comment between scans goes too) and ends at EOI: bytes after it, such as a second
 * picture with its own EXIF appended by some cameras, are dropped. Anything that does not parse is refused by throwing.
 * 不解码地去除 JPEG 中的元数据，用于表白墙图片。手机已经用 canvas 重新编码了每张照片，canvas 不写任何元数据；这里是第二道防线，
 * 针对绕过手机处理流程的上传。从 SOI 开始逐个读取标记段：去掉 APP1（EXIF 和 XMP，相机把 GPS 写在这里）、APP3 到 APP15（APP13 存放 IPTC）
 * 和 COM；保留 APP0（JFIF）、APP2（ICC 色彩配置）、量化表和哈夫曼表、帧头、重启间隔，以及每一段扫描及其熵编码数据，原样不动。
 * 渐进式 JPEG 的多段扫描也会逐段读取（因此扫描之间的注释同样会被去掉），读到 EOI 为止：其后的字节（例如某些相机附加的、
 * 带有自己 EXIF 的第二张图）会被丢弃。任何无法解析的内容都以抛出异常的方式拒绝。
 */

export class JpegStripError extends Error {
  constructor(reason: string) {
    super(`malformed JPEG: ${reason}`);
  }
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;

/** APP1, APP3 to APP15 and COM: the segments that carry metadata rather than the picture. */
/** APP1、APP3 到 APP15 以及 COM：这些标记段承载的是元数据而不是图像本身。 */
export function isJpegMetadataMarker(marker: number): boolean {
  return marker === 0xe1 || (marker >= 0xe3 && marker <= 0xef) || marker === 0xfe;
}

/** Restart markers and TEM stand alone, with no length. */
/** 重启标记和 TEM 单独出现，没有长度字段。 */
function standalone(marker: number): boolean {
  return (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01;
}

/**
 * The end of the entropy-coded data that starts at `from`: the index of the 0xFF that begins the next real marker.
 * Inside the data a 0xFF is followed by a stuffed 00 or a restart marker, and fill bytes (more 0xFF) may come before a
 * marker; all of these belong to the scan.
 * 从 `from` 开始的熵编码数据的结束位置：下一个真正标记的 0xFF 所在的下标。数据中的 0xFF 后面跟着填充的 00 或重启标记，
 * 标记之前还可以有填充字节（更多的 0xFF）；这些都属于扫描数据。
 */
function scanEnd(bytes: Uint8Array, from: number): number {
  let at = from;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }
    let next = at + 1;
    while (next < bytes.length && bytes[next] === 0xff) next += 1;
    if (next >= bytes.length) throw new JpegStripError('scan data runs past the end');
    const marker = bytes[next] ?? 0;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      at = next + 1;
      continue;
    }
    return at;
  }
  throw new JpegStripError('no marker after the scan data');
}

/** The JPEG without its metadata segments, ending at EOI. Throws JpegStripError for anything malformed. */
/** 去掉元数据标记段、以 EOI 结尾的 JPEG。格式错误时抛出 JpegStripError。 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  const length = bytes.length;
  if (length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) throw new JpegStripError('no SOI');
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let scanned = false;
  let at = 2;
  while (at < length) {
    if (bytes[at] !== 0xff) throw new JpegStripError(`expected a marker at ${at}`);
    // Any number of 0xFF fill bytes may come before a marker; they are not copied.
    // 标记之前可以有任意个 0xFF 填充字节；它们不会被复制。
    while (at < length && bytes[at] === 0xff) at += 1;
    if (at >= length) throw new JpegStripError('ends inside a marker');
    const marker = bytes[at] ?? 0;
    const start = at - 1;
    at += 1;
    if (marker === EOI) {
      if (!scanned) throw new JpegStripError('EOI before any scan');
      parts.push(Uint8Array.of(0xff, EOI));
      return concat(parts);
    }
    if (marker === SOI || marker === 0x00) throw new JpegStripError(`unexpected marker ${marker.toString(16)}`);
    if (standalone(marker)) {
      parts.push(Uint8Array.of(0xff, marker));
      continue;
    }
    if (at + 2 > length) throw new JpegStripError('ends inside a segment length');
    const segment = ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
    if (segment < 2 || at + segment > length) throw new JpegStripError(`bad segment length at ${start}`);
    const end = at + segment;
    if (marker === SOS) {
      // The scan header, then its entropy-coded data up to the next marker, all kept as they are.
      // 扫描头以及其后直到下一个标记为止的熵编码数据，全部原样保留。
      const dataEnd = scanEnd(bytes, end);
      parts.push(Uint8Array.of(0xff, marker), bytes.subarray(at, dataEnd));
      scanned = true;
      at = dataEnd;
      continue;
    }
    if (!isJpegMetadataMarker(marker)) parts.push(Uint8Array.of(0xff, marker), bytes.subarray(at, end));
    at = end;
  }
  throw new JpegStripError('no EOI');
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
