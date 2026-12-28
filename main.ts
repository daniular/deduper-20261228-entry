// Last-Line Deduper: keep one copy of every distinct line, the copy at
// its last occurrence, in the order of those last occurrences.
//
// Method: walk the file bytes backwards, line by line. The first time a
// line is met on this walk is its last occurrence, so that copy is kept
// and every earlier copy is dropped. Kept lines are compacted in place
// against the end of the buffer (the kept suffix is never longer than
// the suffix already walked, so compaction only moves bytes rightwards,
// into space that has already been processed), and the answer is the
// final suffix of the buffer, written with one write.
//
// Seen lines live in a custom open-addressing hash table (linear
// probing). Each slot packs a 9-bit fingerprint of the line's hash and
// the offset where the kept copy now stands in the compacted suffix;
// that region never moves again, so comparisons read stable bytes. A
// fingerprint match is always confirmed by comparing every byte, so
// hash collisions (crafted or not) can only cost time, never correctness.
//
// The hash is FNV-1a over the line's bytes in reverse order (the order
// the backward walk meets them), accumulated in the same loop that
// searches for the preceding LF, so each byte is visited once for
// scanning and hashing. Long kept lines are moved with the native
// copyWithin and long duplicate candidates compared with the native
// compare; short lines use plain loops, which beat native call overhead.
//
// Three copies of the walk exist: a fast one for inputs under 8 MiB,
// where an offset fits in 23 bits and the packing constants are
// literals; a variant for files of long lines (average at least 64
// bytes, estimated from samples), which scans for LF without hashing
// and then hashes a spread of at most 17 bytes of each long line
// instead of every byte; and a general one for inputs of 8 MiB or
// more that derives the packing from the input size. The sampled hash
// is safe for the same reason as above: fingerprint matches are always
// confirmed byte for byte.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const LF = 10;

// Fast walk: buf.length < 2^23, so (fingerprint << 23) | (offset + 1)
// packs a slot into one Uint32, with 0 meaning empty.
function dedupFast(buf) {
  const n = buf.length;
  let cap = 16;
  while (cap * 8 < n) cap <<= 1;
  if (n < 32768) {
    while (cap * 2 < n) cap <<= 1;
  }
  let mask = cap - 1;
  let table = new Uint32Array(cap);
  let inserted = 0;
  let write = n;
  let end = n;

  while (end > 0) {
    // Find the start of the last remaining line, hashing its bytes.
    let i = end - 2;
    let hash = 0x811c9dc5 | 0;
    while (i >= 0) {
      const b = buf[i];
      if (b === LF) break;
      hash = Math.imul(hash ^ b, 0x01000193);
      i--;
    }
    const start = i + 1;
    const len = end - 1 - start;

    // Probe the table for this line.
    let idx = hash & mask;
    const fingerprint = (hash >>> 23) & 0x1ff;
    let duplicate = false;
    let slot = -1;
    for (;;) {
      const value = table[idx];
      if (value === 0) {
        slot = idx;
        break;
      }
      if (value >>> 23 === fingerprint) {
        const other = (value & 0x7fffff) - 1;
        if (buf[other + len] === LF) {
          if (len > 256) {
            if (buf.compare(buf, other, other + len, start, start + len) === 0) {
              duplicate = true;
              break;
            }
          } else {
            let j = 0;
            while (j < len && buf[other + j] === buf[start + j]) j++;
            if (j === len) {
              duplicate = true;
              break;
            }
          }
        }
      }
      idx = (idx + 1) & mask;
    }

    if (!duplicate) {
      // Keep this copy: move it against the kept suffix and record
      // where it landed.
      const lineLen = end - start;
      write -= lineLen;
      if (write !== start) {
        if (lineLen > 128) {
          buf.copyWithin(write, start, end);
        } else {
          let dest = write + lineLen - 1;
          let src = end - 1;
          while (src >= start) buf[dest--] = buf[src--];
        }
      }
      table[slot] = (fingerprint << 23) | (write + 1);
      inserted++;

      // Grow before probing degrades: rehash from the kept copies,
      // whose bytes are stable in the compacted suffix.
      if (inserted > cap * 0.9) {
        const old = table;
        cap <<= 1;
        mask = cap - 1;
        table = new Uint32Array(cap);
        for (let k = 0; k < old.length; k++) {
          const value = old[k];
          if (value !== 0) {
            const other = (value & 0x7fffff) - 1;
            const otherEnd = buf.indexOf(LF, other);
            let h = 0x811c9dc5 | 0;
            for (let j = otherEnd - 1; j >= other; j--) {
              h = Math.imul(h ^ buf[j], 0x01000193);
            }
            let x = h & mask;
            while (table[x] !== 0) x = (x + 1) & mask;
            table[x] = value;
          }
        }
      }
    }
    end = start;
  }
  return buf.subarray(write);
}

// Long-line walk (inputs under 8 MiB, average line at least 64 bytes):
// hashing every byte of a thousand-byte line costs more than it saves,
// so long lines are hashed from a spread of sampled bytes. Short lines
// in the same file are still hashed in full.
function dedupLongLines(buf) {
  const n = buf.length;
  let cap = 16;
  while (cap * 8 < n) cap <<= 1;
  let mask = cap - 1;
  let table = new Uint32Array(cap);
  let inserted = 0;
  let write = n;
  let end = n;

  while (end > 0) {
    let i = end - 2;
    while (i >= 0 && buf[i] !== LF) i--;
    const start = i + 1;
    const len = end - 1 - start;

    let hash = (0x811c9dc5 ^ len) | 0;
    if (len <= 32) {
      for (let j = end - 2; j >= start; j--) {
        hash = Math.imul(hash ^ buf[j], 0x01000193);
      }
    } else {
      const step = (len >> 4) | 1;
      for (let j = end - 2; j >= start; j -= step) {
        hash = Math.imul(hash ^ buf[j], 0x01000193);
      }
    }

    let idx = hash & mask;
    const fingerprint = (hash >>> 23) & 0x1ff;
    let duplicate = false;
    let slot = -1;
    for (;;) {
      const value = table[idx];
      if (value === 0) {
        slot = idx;
        break;
      }
      if (value >>> 23 === fingerprint) {
        const other = (value & 0x7fffff) - 1;
        if (buf[other + len] === LF) {
          if (len > 256) {
            if (buf.compare(buf, other, other + len, start, start + len) === 0) {
              duplicate = true;
              break;
            }
          } else {
            let j = 0;
            while (j < len && buf[other + j] === buf[start + j]) j++;
            if (j === len) {
              duplicate = true;
              break;
            }
          }
        }
      }
      idx = (idx + 1) & mask;
    }

    if (!duplicate) {
      const lineLen = end - start;
      write -= lineLen;
      if (write !== start) {
        if (lineLen > 64) {
          buf.copyWithin(write, start, end);
        } else {
          let dest = write + lineLen - 1;
          let src = end - 1;
          while (src >= start) buf[dest--] = buf[src--];
        }
      }
      table[slot] = (fingerprint << 23) | (write + 1);
      inserted++;

      if (inserted > cap * 0.9) {
        const old = table;
        cap <<= 1;
        mask = cap - 1;
        table = new Uint32Array(cap);
        for (let k = 0; k < old.length; k++) {
          const value = old[k];
          if (value !== 0) {
            const other = (value & 0x7fffff) - 1;
            const otherEnd = buf.indexOf(LF, other);
            const otherLen = otherEnd - other;
            let h = (0x811c9dc5 ^ otherLen) | 0;
            if (otherLen <= 32) {
              for (let j = otherEnd - 1; j >= other; j--) {
                h = Math.imul(h ^ buf[j], 0x01000193);
              }
            } else {
              const step = (otherLen >> 4) | 1;
              for (let j = otherEnd - 1; j >= other; j -= step) {
                h = Math.imul(h ^ buf[j], 0x01000193);
              }
            }
            let x = h & mask;
            while (table[x] !== 0) x = (x + 1) & mask;
            table[x] = value;
          }
        }
      }
    }
    end = start;
  }
  return buf.subarray(write);
}

// Estimate the average line length from three 4 KiB samples.
function averageLineLength(buf) {
  const n = buf.length;
  let lines = 0;
  let sampled = 0;
  for (let chunk = 0; chunk < 3; chunk++) {
    const from = chunk === 0 ? 0 : chunk === 1 ? n >> 1 : n - 4096;
    const to = Math.min(n, from + 4096);
    for (let i = from; i < to; i++) {
      if (buf[i] === LF) lines++;
    }
    sampled += to - from;
  }
  return lines === 0 ? sampled : sampled / lines;
}

// General walk for inputs of 8 MiB or more: the offset needs more than
// 23 bits, so the fingerprint shrinks to whatever bits remain.
function dedupLarge(buf) {
  const n = buf.length;
  let shift = 23;
  while ((1 << shift) <= n) shift++;
  const startMask = (1 << shift) - 1;
  const fingerprintMask = (1 << (32 - shift)) - 1;

  let cap = 16;
  while (cap * 8 < n) cap <<= 1;
  let mask = cap - 1;
  let table = new Uint32Array(cap);
  let inserted = 0;
  let write = n;
  let end = n;

  while (end > 0) {
    let i = end - 2;
    let hash = 0x811c9dc5 | 0;
    while (i >= 0) {
      const b = buf[i];
      if (b === LF) break;
      hash = Math.imul(hash ^ b, 0x01000193);
      i--;
    }
    const start = i + 1;
    const len = end - 1 - start;

    let idx = hash & mask;
    const fingerprint = (hash >>> shift) & fingerprintMask;
    let duplicate = false;
    let slot = -1;
    for (;;) {
      const value = table[idx];
      if (value === 0) {
        slot = idx;
        break;
      }
      if (value >>> shift === fingerprint) {
        const other = (value & startMask) - 1;
        if (buf[other + len] === LF) {
          if (len > 256) {
            if (buf.compare(buf, other, other + len, start, start + len) === 0) {
              duplicate = true;
              break;
            }
          } else {
            let j = 0;
            while (j < len && buf[other + j] === buf[start + j]) j++;
            if (j === len) {
              duplicate = true;
              break;
            }
          }
        }
      }
      idx = (idx + 1) & mask;
    }

    if (!duplicate) {
      const lineLen = end - start;
      write -= lineLen;
      if (write !== start) {
        if (lineLen > 128) {
          buf.copyWithin(write, start, end);
        } else {
          let dest = write + lineLen - 1;
          let src = end - 1;
          while (src >= start) buf[dest--] = buf[src--];
        }
      }
      table[slot] = (fingerprint << shift) | (write + 1);
      inserted++;

      if (inserted > cap * 0.9) {
        const old = table;
        cap <<= 1;
        mask = cap - 1;
        table = new Uint32Array(cap);
        for (let k = 0; k < old.length; k++) {
          const value = old[k];
          if (value !== 0) {
            const other = (value & startMask) - 1;
            const otherEnd = buf.indexOf(LF, other);
            let h = 0x811c9dc5 | 0;
            for (let j = otherEnd - 1; j >= other; j--) {
              h = Math.imul(h ^ buf[j], 0x01000193);
            }
            let x = h & mask;
            while (table[x] !== 0) x = (x + 1) & mask;
            table[x] = value;
          }
        }
      }
    }
    end = start;
  }
  return buf.subarray(write);
}

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inputDir)[0];
const buf = readFileSync(inputDir + '/' + name);

let answer;
if (buf.length === 0 || buf.lastIndexOf(LF, buf.length - 2) === -1) {
  // Empty, or a single line: the input is its own answer.
  answer = buf;
} else if (buf.length < 8388608) {
  answer =
    buf.length > 262144 && averageLineLength(buf) >= 64
      ? dedupLongLines(buf)
      : dedupFast(buf);
} else {
  answer = dedupLarge(buf);
}

const outName = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name + '.out';
writeFileSync(outputDir + '/' + outName, answer);
