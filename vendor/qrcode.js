/**
 * Minimal, zero-dependency, offline QR Code generator (ISO/IEC 18004).
 * Supports Byte mode (UTF-8), Versions 1-20, Error Correction Levels L and M.
 * Exposes window.QRCode (and module.exports in Node.js for testing).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QRCode = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // --- GF(2^8) Arithmetic with primitive polynomial 0x11d ---
  var GF_EXP = new Uint8Array(512);
  var GF_LOG = new Uint8Array(256);
  (function initGF() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) {
      GF_EXP[j] = GF_EXP[j - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1).fill(0);
      var factor = GF_EXP[i];
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEC(data, ecCount) {
    var gen = rsGeneratorPoly(ecCount);
    var res = new Uint8Array(ecCount);
    for (var i = 0; i < data.length; i++) {
      var coef = data[i] ^ res[0];
      res.copyWithin(0, 1);
      res[ecCount - 1] = 0;
      if (coef !== 0) {
        for (var j = 0; j < ecCount; j++) {
          res[j] ^= gfMul(gen[j + 1], coef);
        }
      }
    }
    return res;
  }

  // --- ISO/IEC 18004 Alignment Pattern Center Coordinates (Versions 1-20) ---
  var ALIGNMENT_PATTERNS = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90]
  ];

  // --- ISO/IEC 18004 Error Correction Block Tables (Versions 1-20) ---
  // Format per version: [ecPerBlock, g1Count, g1Data, g2Count, g2Data]
  var RS_BLOCKS_M = [
    null,
    [10, 1, 16, 0, 0],     // V1
    [16, 1, 28, 0, 0],     // V2
    [26, 1, 44, 0, 0],     // V3
    [18, 2, 32, 0, 0],     // V4
    [24, 2, 43, 0, 0],     // V5
    [16, 4, 27, 0, 0],     // V6
    [18, 4, 31, 0, 0],     // V7
    [22, 2, 38, 2, 39],    // V8
    [22, 3, 36, 2, 37],    // V9
    [26, 4, 43, 1, 44],    // V10
    [30, 1, 50, 4, 51],    // V11
    [22, 6, 36, 2, 37],    // V12
    [22, 8, 37, 1, 38],    // V13
    [24, 4, 40, 5, 41],    // V14
    [24, 5, 41, 5, 42],    // V15
    [28, 7, 45, 3, 46],    // V16
    [28, 10, 46, 1, 47],   // V17
    [26, 9, 43, 4, 44],    // V18
    [26, 3, 44, 11, 45],   // V19
    [26, 3, 41, 13, 42]    // V20
  ];

  var RS_BLOCKS_L = [
    null,
    [7, 1, 19, 0, 0],      // V1
    [10, 1, 34, 0, 0],     // V2
    [15, 1, 55, 0, 0],     // V3
    [20, 1, 80, 0, 0],     // V4
    [26, 1, 108, 0, 0],    // V5
    [18, 2, 68, 0, 0],     // V6
    [20, 2, 78, 0, 0],     // V7
    [24, 2, 97, 0, 0],     // V8
    [30, 2, 116, 0, 0],    // V9
    [18, 2, 68, 2, 69],    // V10
    [20, 4, 81, 0, 0],     // V11
    [24, 2, 92, 2, 93],    // V12
    [26, 4, 107, 0, 0],    // V13
    [30, 3, 115, 1, 116],  // V14
    [22, 5, 87, 1, 88],    // V15
    [24, 5, 98, 1, 99],    // V16
    [28, 1, 107, 5, 108],  // V17
    [30, 5, 120, 1, 121],  // V18
    [28, 3, 113, 4, 114],  // V19
    [28, 3, 107, 5, 108]   // V20
  ];

  // Format indicator bits: L = 01 (1), M = 00 (0)
  var EC_LEVELS = {
    M: { indicator: 0, table: RS_BLOCKS_M },
    L: { indicator: 1, table: RS_BLOCKS_L }
  };

  function getTotalDataBytes(entry) {
    return entry[1] * entry[2] + entry[3] * entry[4];
  }

  // --- UTF-8 Encoder (safe across browsers & Node) ---
  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c < 0xd800 || c >= 0xe000) {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      } else {
        i++;
        c = 0x10000 + (((c & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
        out.push(
          0xf0 | (c >> 18),
          0x80 | ((c >> 12) & 0x3f),
          0x80 | ((c >> 6) & 0x3f),
          0x80 | (c & 0x3f)
        );
      }
    }
    return out;
  }

  // --- Bit buffer ---
  function BitBuffer() {
    this.bits = [];
  }
  BitBuffer.prototype.push = function (value, length) {
    for (var i = length - 1; i >= 0; i--) {
      this.bits.push((value >>> i) & 1);
    }
  };

  // --- Choose smallest version that fits bytes ---
  function selectVersionAndLevel(byteLen, preferredLevel) {
    var order = preferredLevel === 'L' ? ['L'] : ['M', 'L'];
    for (var o = 0; o < order.length; o++) {
      var level = order[o];
      var table = EC_LEVELS[level].table;
      for (var v = 1; v < table.length; v++) {
        var countBits = v <= 9 ? 8 : 16;
        var headerBits = 4 + countBits;
        var capacityBits = getTotalDataBytes(table[v]) * 8;
        if (headerBits + byteLen * 8 <= capacityBits) {
          return { version: v, level: level, entry: table[v] };
        }
      }
    }
    throw new Error('QR 코드로 담기에는 주소가 너무 깁니다 (' + byteLen + ' bytes).');
  }

  // --- Encode data bytes + pad + Reed-Solomon interleave ---
  function buildCodewords(bytes, version, entry) {
    var totalDataBytes = getTotalDataBytes(entry);
    var totalDataBits = totalDataBytes * 8;
    var countBits = version <= 9 ? 8 : 16;

    var buf = new BitBuffer();
    buf.push(0b0100, 4); // Byte mode indicator
    buf.push(bytes.length, countBits);
    for (var i = 0; i < bytes.length; i++) {
      buf.push(bytes[i], 8);
    }

    // Terminator (up to 4 zero bits)
    var terminator = Math.min(4, totalDataBits - buf.bits.length);
    buf.push(0, terminator);

    // Pad to byte boundary
    while (buf.bits.length % 8 !== 0) {
      buf.bits.push(0);
    }

    // Pack to bytes
    var dataBytes = [];
    for (var b = 0; b < buf.bits.length; b += 8) {
      var val = 0;
      for (var k = 0; k < 8; k++) {
        val = (val << 1) | buf.bits[b + k];
      }
      dataBytes.push(val);
    }

    // Pad codewords 0xEC, 0x11
    var pads = [0xec, 0x11];
    var pi = 0;
    while (dataBytes.length < totalDataBytes) {
      dataBytes.push(pads[pi & 1]);
      pi++;
    }

    // Split into blocks and compute RS EC codewords
    var ecPerBlock = entry[0];
    var g1Count = entry[1], g1Size = entry[2];
    var g2Count = entry[3], g2Size = entry[4];

    var dataBlocks = [];
    var ecBlocks = [];
    var offset = 0;

    for (var g1 = 0; g1 < g1Count; g1++) {
      var block1 = dataBytes.slice(offset, offset + g1Size);
      offset += g1Size;
      dataBlocks.push(block1);
      ecBlocks.push(rsComputeEC(block1, ecPerBlock));
    }
    for (var g2 = 0; g2 < g2Count; g2++) {
      var block2 = dataBytes.slice(offset, offset + g2Size);
      offset += g2Size;
      dataBlocks.push(block2);
      ecBlocks.push(rsComputeEC(block2, ecPerBlock));
    }

    // Interleave data codewords, then EC codewords
    var finalBytes = [];
    var maxDataLen = Math.max(g1Size, g2Size);
    for (var col = 0; col < maxDataLen; col++) {
      for (var r = 0; r < dataBlocks.length; r++) {
        if (col < dataBlocks[r].length) {
          finalBytes.push(dataBlocks[r][col]);
        }
      }
    }
    for (var ecol = 0; ecol < ecPerBlock; ecol++) {
      for (var er = 0; er < ecBlocks.length; er++) {
        finalBytes.push(ecBlocks[er][ecol]);
      }
    }

    return finalBytes;
  }

  // --- BCH helpers for format & version info ---
  function computeFormatBits(ecIndicator, maskPattern) {
    var data = ((ecIndicator & 0x3) << 3) | (maskPattern & 0x7);
    var d = data << 10;
    var gen = 0x537; // x^10 + x^8 + x^5 + x^4 + x^2 + x + 1
    for (var i = 14; i >= 10; i--) {
      if ((d >>> i) & 1) {
        d ^= gen << (i - 10);
      }
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function computeVersionBits(version) {
    var d = version << 12;
    var gen = 0x1f25; // x^12 + x^11 + x^10 + x^9 + x^8 + x^5 + x^2 + 1
    for (var i = 17; i >= 12; i--) {
      if ((d >>> i) & 1) {
        d ^= gen << (i - 12);
      }
    }
    return (version << 12) | d;
  }

  // --- Mask predicates ---
  function maskFn(pattern, r, c) {
    switch (pattern) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  // --- Matrix creation ---
  function createMatrix(size) {
    var grid = new Array(size);
    for (var r = 0; r < size; r++) {
      grid[r] = new Int8Array(size); // -1 empty, 0 light, 1 dark
      grid[r].fill(-1);
    }
    return grid;
  }

  function setFunctionModule(grid, isFunc, r, c, dark) {
    grid[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  }

  function placeFinder(grid, isFunc, size, top, left) {
    for (var dr = -1; dr <= 7; dr++) {
      for (var dc = -1; dc <= 7; dc++) {
        var r = top + dr;
        var c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        var inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        var dark = false;
        if (inOuter) {
          var border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          var core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          dark = border || core;
        }
        setFunctionModule(grid, isFunc, r, c, dark);
      }
    }
  }

  function placeAlignment(grid, isFunc, centerR, centerC) {
    for (var dr = -2; dr <= 2; dr++) {
      for (var dc = -2; dc <= 2; dc++) {
        var dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFunctionModule(grid, isFunc, centerR + dr, centerC + dc, dist !== 1);
      }
    }
  }

  function reserveFormatAreas(grid, isFunc, size) {
    // Around top-left finder
    for (var i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunctionModule(grid, isFunc, 8, i, false);
        setFunctionModule(grid, isFunc, i, 8, false);
      }
    }
    // Bottom-left & top-right
    for (var j = 0; j < 7; j++) {
      setFunctionModule(grid, isFunc, size - 1 - j, 8, false);
    }
    for (var k = 0; k < 8; k++) {
      setFunctionModule(grid, isFunc, 8, size - 8 + k, false);
    }
    // Dark module
    setFunctionModule(grid, isFunc, size - 8, 8, true);
  }

  function writeFormatBits(grid, size, ecIndicator, maskPattern) {
    var bits = computeFormatBits(ecIndicator, maskPattern);
    // ISO/IEC 18004 Figure 25 (bit 14 = MSB, bit 0 = LSB)
    function bit(pos) { return (bits >>> pos) & 1; }

    grid[8][0] = bit(14);
    grid[8][1] = bit(13);
    grid[8][2] = bit(12);
    grid[8][3] = bit(11);
    grid[8][4] = bit(10);
    grid[8][5] = bit(9);
    grid[8][7] = bit(8);
    grid[8][8] = bit(7);
    grid[7][8] = bit(6);
    grid[5][8] = bit(5);
    grid[4][8] = bit(4);
    grid[3][8] = bit(3);
    grid[2][8] = bit(2);
    grid[1][8] = bit(1);
    grid[0][8] = bit(0);

    for (var m = 0; m < 7; m++) {
      grid[size - 1 - m][8] = bit(14 - m);
    }
    for (var n = 0; n < 8; n++) {
      grid[8][size - 8 + n] = bit(7 - n);
    }
  }

  function writeVersionBits(grid, isFunc, size, version) {
    if (version < 7) return;
    var bits = computeVersionBits(version);
    for (var i = 0; i < 18; i++) {
      var dark = ((bits >>> i) & 1) === 1;
      var r = Math.floor(i / 3);
      var c = size - 11 + (i % 3);
      setFunctionModule(grid, isFunc, r, c, dark);
      setFunctionModule(grid, isFunc, c, r, dark);
    }
  }

  function placeDataBits(grid, isFunc, size, codewords) {
    var bitIdx = 0;
    var totalBits = codewords.length * 8;
    var upward = true;

    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // Skip vertical timing column
      for (var step = 0; step < size; step++) {
        var r = upward ? (size - 1 - step) : step;
        for (var dx = 0; dx < 2; dx++) {
          var c = right - dx;
          if (!isFunc[r][c]) {
            var bit = 0;
            if (bitIdx < totalBits) {
              var byteVal = codewords[bitIdx >>> 3];
              bit = (byteVal >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            grid[r][c] = bit;
          }
        }
      }
      upward = !upward;
    }
  }

  function applyMaskCopy(baseGrid, isFunc, size, pattern) {
    var grid = createMatrix(size);
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        var v = baseGrid[r][c];
        if (!isFunc[r][c] && maskFn(pattern, r, c)) {
          v ^= 1;
        }
        grid[r][c] = v;
      }
    }
    return grid;
  }

  // --- Penalty scoring (ISO/IEC 18004 Section 7.8.3.1) ---
  function computePenalty(grid, size) {
    var penalty = 0;
    var r, c;

    // Rule 1: runs of 5+ same-color modules
    for (r = 0; r < size; r++) {
      var runColor = grid[r][0];
      var runLen = 1;
      for (c = 1; c < size; c++) {
        if (grid[r][c] === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = grid[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (c = 0; c < size; c++) {
      var cRunColor = grid[0][c];
      var cRunLen = 1;
      for (r = 1; r < size; r++) {
        if (grid[r][c] === cRunColor) {
          cRunLen++;
        } else {
          if (cRunLen >= 5) penalty += 3 + (cRunLen - 5);
          cRunColor = grid[r][c];
          cRunLen = 1;
        }
      }
      if (cRunLen >= 5) penalty += 3 + (cRunLen - 5);
    }

    // Rule 2: 2x2 blocks of same color
    for (r = 0; r < size - 1; r++) {
      for (c = 0; c < size - 1; c++) {
        var v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 3: finder-like patterns 1:1:3:1:1 with 4 light modules on either side
    function matchRule3(arr) {
      var hits = 0;
      for (var i = 0; i <= arr.length - 11; i++) {
        var p1 = arr[i] === 1 && arr[i + 1] === 0 && arr[i + 2] === 1 && arr[i + 3] === 1 &&
                 arr[i + 4] === 1 && arr[i + 5] === 0 && arr[i + 6] === 1 &&
                 arr[i + 7] === 0 && arr[i + 8] === 0 && arr[i + 9] === 0 && arr[i + 10] === 0;
        var p2 = arr[i] === 0 && arr[i + 1] === 0 && arr[i + 2] === 0 && arr[i + 3] === 0 &&
                 arr[i + 4] === 1 && arr[i + 5] === 0 && arr[i + 6] === 1 &&
                 arr[i + 7] === 1 && arr[i + 8] === 1 && arr[i + 9] === 0 && arr[i + 10] === 1;
        if (p1 || p2) hits++;
      }
      return hits;
    }
    for (r = 0; r < size; r++) {
      penalty += 40 * matchRule3(grid[r]);
    }
    var colArr = new Int8Array(size);
    for (c = 0; c < size; c++) {
      for (r = 0; r < size; r++) colArr[r] = grid[r][c];
      penalty += 40 * matchRule3(colArr);
    }

    // Rule 4: dark module balance
    var darkCount = 0;
    for (r = 0; r < size; r++) {
      for (c = 0; c < size; c++) {
        if (grid[r][c] === 1) darkCount++;
      }
    }
    var total = size * size;
    var pct = (darkCount * 100) / total;
    var prev5 = Math.abs(Math.floor(pct / 5) * 5 - 50);
    var next5 = Math.abs(Math.ceil(pct / 5) * 5 - 50);
    penalty += Math.min(prev5, next5) * 2;

    return penalty;
  }

  // --- Public encode() returning { version, level, size, mask, modules } ---
  function encode(text, options) {
    var opts = options || {};
    var bytes = utf8Bytes(String(text || ''));
    var chosen = selectVersionAndLevel(bytes.length, opts.ecLevel || 'M');
    var version = chosen.version;
    var level = chosen.level;
    var entry = chosen.entry;
    var size = 17 + version * 4;

    var grid = createMatrix(size);
    var isFunc = createMatrix(size);
    for (var ri = 0; ri < size; ri++) isFunc[ri].fill(0);

    // 1. Finder patterns + separators
    placeFinder(grid, isFunc, size, 0, 0);
    placeFinder(grid, isFunc, size, 0, size - 7);
    placeFinder(grid, isFunc, size, size - 7, 0);

    // 2. Alignment patterns
    var centers = ALIGNMENT_PATTERNS[version];
    for (var a = 0; a < centers.length; a++) {
      for (var b = 0; b < centers.length; b++) {
        var isTopLeft = a === 0 && b === 0;
        var isTopRight = a === 0 && b === centers.length - 1;
        var isBottomLeft = a === centers.length - 1 && b === 0;
        if (isTopLeft || isTopRight || isBottomLeft) continue;
        placeAlignment(grid, isFunc, centers[a], centers[b]);
      }
    }

    // 3. Timing patterns
    for (var t = 8; t < size - 8; t++) {
      var dark = t % 2 === 0;
      if (!isFunc[6][t]) setFunctionModule(grid, isFunc, 6, t, dark);
      if (!isFunc[t][6]) setFunctionModule(grid, isFunc, t, 6, dark);
    }

    // 4. Reserve format & version information
    reserveFormatAreas(grid, isFunc, size);
    writeVersionBits(grid, isFunc, size, version);

    // 5. Place data + EC codewords
    var codewords = buildCodewords(bytes, version, entry);
    placeDataBits(grid, isFunc, size, codewords);

    // 6. Pick best mask pattern
    var ecIndicator = EC_LEVELS[level].indicator;
    var bestMask = 0;
    var bestPenalty = Infinity;
    var bestGrid = null;

    for (var mask = 0; mask < 8; mask++) {
      var candidate = applyMaskCopy(grid, isFunc, size, mask);
      writeFormatBits(candidate, size, ecIndicator, mask);
      var penalty = computePenalty(candidate, size);
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestMask = mask;
        bestGrid = candidate;
      }
    }

    return {
      version: version,
      level: level,
      size: size,
      mask: bestMask,
      modules: bestGrid
    };
  }

  // --- SVG renderer (crisp at any DPI with quiet zone) ---
  function toSVG(text, options) {
    var opts = options || {};
    var margin = typeof opts.margin === 'number' ? opts.margin : 4;
    var darkColor = opts.dark || '#16302B';
    var lightColor = opts.light || '#FFFFFF';
    var pixelSize = opts.size || 240;

    var qr = encode(text, opts);
    var total = qr.size + margin * 2;
    var paths = [];

    for (var r = 0; r < qr.size; r++) {
      var row = qr.modules[r];
      var runStart = -1;
      for (var c = 0; c < qr.size; c++) {
        if (row[c] === 1 && runStart === -1) {
          runStart = c;
        } else if (row[c] !== 1 && runStart !== -1) {
          paths.push('M' + (runStart + margin) + ',' + (r + margin) + 'h' + (c - runStart) + 'v1h-' + (c - runStart) + 'z');
          runStart = -1;
        }
      }
      if (runStart !== -1) {
        paths.push('M' + (runStart + margin) + ',' + (r + margin) + 'h' + (qr.size - runStart) + 'v1h-' + (qr.size - runStart) + 'z');
      }
    }

    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" ' +
      'width="' + pixelSize + '" height="' + pixelSize + '" shape-rendering="crispEdges" ' +
      'role="img" aria-label="QR 코드">' +
      '<rect width="' + total + '" height="' + total + '" fill="' + lightColor + '"/>' +
      '<path d="' + paths.join('') + '" fill="' + darkColor + '"/>' +
      '</svg>'
    );
  }

  function render(container, text, options) {
    if (!container) return null;
    var svg = toSVG(text, options);
    container.innerHTML = svg;
    return svg;
  }

  return {
    encode: encode,
    toSVG: toSVG,
    render: render
  };
});
