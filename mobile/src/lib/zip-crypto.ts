/**
 * Minimal ZIP writing with traditional (PKWARE ZipCrypto) password
 * protection — pure TypeScript, no dependency, no dynamic import.
 *
 * Why hand-rolled: the obvious library (@zip.js/zip.js) cannot be
 * bundled for this app — its codec loader uses a dynamic `import()`
 * that Hermes, the JavaScript engine the Android build uses, cannot
 * compile, so `expo export` fails. This module writes the same
 * standard format by hand instead: stored (uncompressed) entries,
 * each encrypted with the traditional ZipCrypto stream cipher, which
 * every standard unzip tool understands (Windows Explorer, macOS
 * Archive Utility, `unzip`, Python's `zipfile`, 7-Zip).
 *
 * Honest limit: ZipCrypto is the old, widely compatible protection,
 * not modern AES. It stops anyone opening the ZIP without the
 * password — extracting without one is refused, and a wrong password
 * fails the header check — but it is not as strong as AES-256
 * against a determined attacker with the file in hand. It is the
 * format every operating system can open with the password; a
 * stronger AES entry format would need a tool most phones and PCs
 * do not have built in. The password is still never stored anywhere.
 *
 * Format, per the ZIP specification (APPNOTE):
 * - Local file header, general-purpose bit 0 set (encrypted), bit 3
 *   clear (CRC and sizes are known up front, so no data descriptor).
 * - 12-byte encryption header: 11 random bytes, then the high byte
 *   of the data's CRC-32. Encrypted with the same stream.
 * - The data itself, stored (method 0), encrypted byte by byte.
 * - Central directory + end-of-central-directory record.
 *
 * ZipCrypto stream: keys start at 0x12345678 / 0x23456789 /
 * 0x34567890 and are updated from each plaintext byte with CRC-32;
 * the keystream byte is derived from key2. Decryption is the same
 * operation in reverse (plaintext byte = cipher byte XOR keystream,
 * then update the keys with the plaintext byte).
 */

const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const MULTIPLIER = 134775813;

class ZipCrypto {
  private key0 = 0x12345678;
  private key1 = 0x23456789;
  private key2 = 0x34567890;

  constructor(password: string) {
    const bytes = new TextEncoder().encode(password);
    for (const b of bytes) this.updateKeys(b);
  }

  private updateKeys(byte: number): void {
    this.key0 = crc32Byte(this.key0, byte);
    this.key1 = (Math.imul(this.key1 + (this.key0 & 0xff), MULTIPLIER) + 1) >>> 0;
    this.key2 = crc32Byte(this.key2, (this.key1 >>> 24) & 0xff);
  }

  private keystreamByte(): number {
    const temp = (this.key2 | 2) >>> 0;
    return ((Math.imul(temp, temp ^ 1) >>> 8) & 0xff) >>> 0;
  }

  /** Encrypt plaintext bytes (updates the keys from the plaintext, as the format requires). */
  encrypt(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      out[i] = data[i] ^ this.keystreamByte();
      this.updateKeys(data[i]);
    }
    return out;
  }

  /** Decrypt cipher bytes (updates the keys from the recovered plaintext). */
  decrypt(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const plain = data[i] ^ this.keystreamByte();
      out[i] = plain;
      this.updateKeys(plain);
    }
    return out;
  }
}

function crc32Byte(crc: number, byte: number): number {
  return (CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const cryptoObject = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => void } }).crypto;
  if (cryptoObject?.getRandomValues) {
    cryptoObject.getRandomValues(out);
    return out;
  }
  // Fallback where no secure random source exists: time + Math.random.
  // ZipCrypto's header bytes only need to be unpredictable, and the
  // cipher itself is the old format — this is not the security layer.
  let seed = Date.now() ^ Math.floor(Math.random() * 0xffffffff);
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    out[i] = (seed >>> 16) & 0xff;
  }
  return out;
}

function u16(value: number): [number, number] {
  return [value & 0xff, (value >> 8) & 0xff];
}

function u32(value: number): [number, number, number, number] {
  return [
    value & 0xff,
    (value >> 8) & 0xff,
    (value >> 16) & 0xff,
    (value >> 24) & 0xff,
  ];
}

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

/**
 * Build a password-protected ZIP (stored entries, ZipCrypto).
 * Throws on an empty password. The returned bytes are the whole
 * `.zip` file.
 */
export function buildEncryptedZip(
  entries: ZipEntryInput[],
  password: string,
): Uint8Array {
  if (password === "") {
    throw new Error("A password is needed to protect the ZIP.");
  }
  const now = new Date();
  // DOS date/time for the headers (otherwise tools show 1980-00-00).
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((Math.floor(now.getSeconds() / 2)) & 0x1f);
  const dosDate =
    (((now.getFullYear() - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);
  const localParts: number[] = [];
  const centralParts: number[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const crc = crc32(entry.data);
    const crypto = new ZipCrypto(password);
    const header = new Uint8Array(12);
    header.set(randomBytes(11), 0);
    header[11] = (crc >>> 24) & 0xff;
    const encrypted = new Uint8Array(12 + entry.data.length);
    encrypted.set(crypto.encrypt(header), 0);
    encrypted.set(crypto.encrypt(entry.data), 12);
    const encryptedSize = encrypted.length;

    const localHeader = [
      ...u32(0x04034b50), // local file header signature
      ...u16(20), // version needed to extract
      ...u16(0x0001), // flags: bit 0 = encrypted
      ...u16(0), // method: stored
      ...u16(dosTime), // mod time
      ...u16(dosDate), // mod date
      ...u32(crc),
      ...u32(encryptedSize),
      ...u32(entry.data.length),
      ...u16(nameBytes.length),
      ...u16(0), // extra field length
    ];
    localParts.push(...localHeader, ...nameBytes, ...encrypted);

    const centralHeader = [
      ...u32(0x02014b50), // central directory signature
      ...u16(20), // version made by
      ...u16(20), // version needed to extract
      ...u16(0x0001), // flags: encrypted
      ...u16(0), // method: stored
      ...u16(dosTime), // mod time
      ...u16(dosDate), // mod date
      ...u32(crc),
      ...u32(encryptedSize),
      ...u32(entry.data.length),
      ...u16(nameBytes.length),
      ...u16(0), // extra field length
      ...u16(0), // comment length
      ...u16(0), // disk number
      ...u16(0), // internal attributes
      ...u32(0), // external attributes
      ...u32(offset), // local header offset
    ];
    centralParts.push(...centralHeader, ...nameBytes);
    offset += localHeader.length + nameBytes.length + encryptedSize;
  }

  const centralStart = offset;
  const centralSize = centralParts.length;
  const end = [
    ...u32(0x06054b50), // end of central directory signature
    ...u16(0), // disk number
    ...u16(0), // central directory disk
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(centralSize),
    ...u32(centralStart),
    ...u16(0), // comment length
  ];

  return new Uint8Array([...localParts, ...centralParts, ...end]);
}

function readU16(bytes: Uint8Array, at: number): number {
  return bytes[at] | (bytes[at + 1] << 8);
}

function readU32(bytes: Uint8Array, at: number): number {
  return (
    (bytes[at] |
      (bytes[at + 1] << 8) |
      (bytes[at + 2] << 16) |
      (bytes[at + 3] << 24)) >>>
    0
  );
}

/**
 * Decrypt one entry of a ZIP built by `buildEncryptedZip`, by name.
 * Throws "Invalid password" when the password is wrong (header check
 * byte or CRC does not match) and a plain error when the entry is
 * not there. Used by the export tests — and by any future restore.
 */
export function decryptZipEntry(
  zipBytes: Uint8Array,
  name: string,
  password: string,
): Uint8Array {
  // Walk the local headers to find the entry.
  let at = 0;
  while (at + 30 <= zipBytes.length) {
    if (readU32(zipBytes, at) !== 0x04034b50) break;
    const flags = readU16(zipBytes, at + 6);
    const method = readU16(zipBytes, at + 8);
    const crc = readU32(zipBytes, at + 14);
    const compressedSize = readU32(zipBytes, at + 18);
    const nameLength = readU16(zipBytes, at + 26);
    const extraLength = readU16(zipBytes, at + 28);
    const entryName = new TextDecoder().decode(
      zipBytes.subarray(at + 30, at + 30 + nameLength),
    );
    const dataStart = at + 30 + nameLength + extraLength;
    if (entryName === name) {
      if ((flags & 0x0001) === 0) {
        throw new Error("That ZIP entry is not protected.");
      }
      if (method !== 0) {
        throw new Error("That ZIP entry uses a compression this app cannot read.");
      }
      const crypto = new ZipCrypto(password);
      const encrypted = zipBytes.subarray(dataStart, dataStart + compressedSize);
      const decrypted = crypto.decrypt(encrypted);
      // The last header byte must be the high byte of the CRC —
      // a wrong password fails here 255 times out of 256.
      if (decrypted[11] !== ((crc >>> 24) & 0xff)) {
        throw new Error("Invalid password");
      }
      const plain = decrypted.subarray(12);
      if (crc32(plain) !== crc) {
        throw new Error("Invalid password");
      }
      return plain;
    }
    at = dataStart + compressedSize;
  }
  throw new Error(`That ZIP has no ${name} in it.`);
}
