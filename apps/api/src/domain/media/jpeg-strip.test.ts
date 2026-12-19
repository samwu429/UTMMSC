import { describe, expect, it } from 'vitest';
import { sniffJpeg } from './image-sniff';
import { isJpegMetadataMarker, JpegStripError, stripJpegMetadata } from './jpeg-strip';

const bytesOf = (text: string) => [...text].map((ch) => ch.charCodeAt(0));

/** A marker segment: 0xFF, the marker, a big-endian length that counts itself, then the payload. */
/** 一个标记段：0xFF、标记、包含自身在内的大端长度，然后是内容。 */
function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
const APP0 = segment(0xe0, [...bytesOf('JFIF'), 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
/** EXIF with a GPS IFD: the latitude and longitude of where the photo was taken. */
/** 带 GPS IFD 的 EXIF：拍照地点的纬度和经度。 */
const GPS = bytesOf('GPSLatitude 43.5486N GPSLongitude 79.6629W');
const APP1 = segment(0xe1, [...bytesOf('Exif'), 0x00, 0x00, ...bytesOf('MM'), 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, ...GPS]);
const XMP = segment(0xe1, bytesOf('http://ns.adobe.com/xap/1.0/ <x:xmpmeta>owner</x:xmpmeta>'));
const APP2 = segment(0xe2, [...bytesOf('ICC_PROFILE'), 0x00, 0x01, 0x01, ...new Array<number>(16).fill(0x42)]);
const APP13 = segment(0xed, [...bytesOf('Photoshop 3.0'), 0x00, ...bytesOf('8BIM IPTC byline')]);
const APP15 = segment(0xef, bytesOf('vendor notes'));
const COM = segment(0xfe, bytesOf('secret comment'));
const DQT = segment(0xdb, [0x00, ...new Array<number>(64).fill(1)]);
const SOF0 = segment(0xc0, [0x08, 0x00, 0x30, 0x00, 0x40, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
const DHT = segment(0xc4, [0x00, 0x01, ...new Array<number>(15).fill(0), 0x05]);
const DRI = segment(0xdd, [0x00, 0x10]);
const SOS = segment(0xda, [0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00]);
/** Scan data with a stuffed 0xFF and a restart marker inside, as entropy-coded data carries them. */
/** 含有一个填充的 0xFF 和一个重启标记的扫描数据，熵编码数据中就是这样携带它们的。 */
const SCAN = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78, 0x9a];
const SCAN2 = [0xab, 0xff, 0x00, 0xcd, 0xff, 0xd7, 0xef];

const has = (haystack: Uint8Array, needle: number[]) => {
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
};

describe('stripJpegMetadata', () => {
  it('drops EXIF with its GPS, XMP, IPTC, other APPn and comments, keeping the picture byte for byte', () => {
    const input = Uint8Array.from([...SOI, ...APP0, ...APP1, ...XMP, ...APP2, ...APP13, ...APP15, ...COM, ...DQT, ...SOF0, ...DHT, ...DRI, ...SOS, ...SCAN, ...EOI]);
    expect(has(input, GPS)).toBe(true);
    const out = stripJpegMetadata(input);
    expect([...out]).toEqual([...SOI, ...APP0, ...APP2, ...DQT, ...SOF0, ...DHT, ...DRI, ...SOS, ...SCAN, ...EOI]);
    for (const secret of [GPS, bytesOf('Exif'), bytesOf('xmpmeta'), bytesOf('Photoshop'), bytesOf('vendor'), bytesOf('secret')]) expect(has(out, secret)).toBe(false);
    expect(sniffJpeg(out)).toEqual({ type: 'image/jpeg', width: 64, height: 48 });
  });

  it('walks every scan of a progressive JPEG, dropping a comment between scans and anything after EOI', () => {
    const appended = [...SOI, ...APP1, ...DQT, ...SOF0, ...SOS, ...SCAN, ...EOI];
    const input = Uint8Array.from([...SOI, ...APP0, ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN, ...COM, ...DHT, ...SOS, ...SCAN2, ...EOI, ...appended]);
    const out = stripJpegMetadata(input);
    expect([...out]).toEqual([...SOI, ...APP0, ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN, ...DHT, ...SOS, ...SCAN2, ...EOI]);
    expect(has(out, GPS)).toBe(false);
  });

  it('drops fill bytes before a marker and leaves a clean JPEG unchanged', () => {
    const clean = [...SOI, ...APP0, ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN, ...EOI];
    expect([...stripJpegMetadata(Uint8Array.from(clean))]).toEqual(clean);
    const filled = [...SOI, ...APP0, 0xff, 0xff, ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN, ...EOI];
    expect([...stripJpegMetadata(Uint8Array.from(filled))]).toEqual(clean);
  });

  it('refuses anything malformed', () => {
    const body = [...APP0, ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN];
    const cases: number[][] = [
      [],
      [...body, ...EOI],
      [0xff, 0xd9, ...body],
      [...SOI, ...APP0, ...EOI],
      [...SOI, ...body],
      [...SOI, ...APP0, 0x00, ...DQT],
      [...SOI, 0xff, 0xe1, 0x00, 0x40, 0x01],
      [...SOI, 0xff, 0xe1, 0x00, 0x01, ...body, ...EOI],
      [...SOI, ...APP0, ...SOI, ...body, ...EOI],
      [...SOI, ...APP0, 0xff],
    ];
    for (const bytes of cases) expect(() => stripJpegMetadata(Uint8Array.from(bytes)), bytes.length.toString()).toThrow(JpegStripError);
  });
});

describe('isJpegMetadataMarker', () => {
  it('is APP1, APP3 to APP15 and COM, never APP0, APP2 or a structural marker', () => {
    const dropped = [0xe1, ...Array.from({ length: 13 }, (_, i) => 0xe3 + i), 0xfe];
    for (let marker = 0; marker <= 0xff; marker += 1) expect(isJpegMetadataMarker(marker), marker.toString(16)).toBe(dropped.includes(marker));
  });
});
