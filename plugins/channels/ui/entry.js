var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key2 of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key2) && key2 !== except)
        __defProp(to, key2, { get: () => from[key2], enumerable: !(desc = __getOwnPropDesc(from, key2)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// node_modules/qrcode/lib/can-promise.js
var require_can_promise = __commonJS({
  "node_modules/qrcode/lib/can-promise.js"(exports, module) {
    module.exports = function() {
      return typeof Promise === "function" && Promise.prototype && Promise.prototype.then;
    };
  }
});

// node_modules/qrcode/lib/core/utils.js
var require_utils = __commonJS({
  "node_modules/qrcode/lib/core/utils.js"(exports) {
    var toSJISFunction;
    var CODEWORDS_COUNT = [
      0,
      // Not used
      26,
      44,
      70,
      100,
      134,
      172,
      196,
      242,
      292,
      346,
      404,
      466,
      532,
      581,
      655,
      733,
      815,
      901,
      991,
      1085,
      1156,
      1258,
      1364,
      1474,
      1588,
      1706,
      1828,
      1921,
      2051,
      2185,
      2323,
      2465,
      2611,
      2761,
      2876,
      3034,
      3196,
      3362,
      3532,
      3706
    ];
    exports.getSymbolSize = function getSymbolSize(version) {
      if (!version) throw new Error('"version" cannot be null or undefined');
      if (version < 1 || version > 40) throw new Error('"version" should be in range from 1 to 40');
      return version * 4 + 17;
    };
    exports.getSymbolTotalCodewords = function getSymbolTotalCodewords(version) {
      return CODEWORDS_COUNT[version];
    };
    exports.getBCHDigit = function(data) {
      let digit = 0;
      while (data !== 0) {
        digit++;
        data >>>= 1;
      }
      return digit;
    };
    exports.setToSJISFunction = function setToSJISFunction(f) {
      if (typeof f !== "function") {
        throw new Error('"toSJISFunc" is not a valid function.');
      }
      toSJISFunction = f;
    };
    exports.isKanjiModeEnabled = function() {
      return typeof toSJISFunction !== "undefined";
    };
    exports.toSJIS = function toSJIS(kanji) {
      return toSJISFunction(kanji);
    };
  }
});

// node_modules/qrcode/lib/core/error-correction-level.js
var require_error_correction_level = __commonJS({
  "node_modules/qrcode/lib/core/error-correction-level.js"(exports) {
    exports.L = { bit: 1 };
    exports.M = { bit: 0 };
    exports.Q = { bit: 3 };
    exports.H = { bit: 2 };
    function fromString(string) {
      if (typeof string !== "string") {
        throw new Error("Param is not a string");
      }
      const lcStr = string.toLowerCase();
      switch (lcStr) {
        case "l":
        case "low":
          return exports.L;
        case "m":
        case "medium":
          return exports.M;
        case "q":
        case "quartile":
          return exports.Q;
        case "h":
        case "high":
          return exports.H;
        default:
          throw new Error("Unknown EC Level: " + string);
      }
    }
    exports.isValid = function isValid(level) {
      return level && typeof level.bit !== "undefined" && level.bit >= 0 && level.bit < 4;
    };
    exports.from = function from(value, defaultValue) {
      if (exports.isValid(value)) {
        return value;
      }
      try {
        return fromString(value);
      } catch (e) {
        return defaultValue;
      }
    };
  }
});

// node_modules/qrcode/lib/core/bit-buffer.js
var require_bit_buffer = __commonJS({
  "node_modules/qrcode/lib/core/bit-buffer.js"(exports, module) {
    function BitBuffer() {
      this.buffer = [];
      this.length = 0;
    }
    BitBuffer.prototype = {
      get: function(index) {
        const bufIndex = Math.floor(index / 8);
        return (this.buffer[bufIndex] >>> 7 - index % 8 & 1) === 1;
      },
      put: function(num, length) {
        for (let i = 0; i < length; i++) {
          this.putBit((num >>> length - i - 1 & 1) === 1);
        }
      },
      getLengthInBits: function() {
        return this.length;
      },
      putBit: function(bit) {
        const bufIndex = Math.floor(this.length / 8);
        if (this.buffer.length <= bufIndex) {
          this.buffer.push(0);
        }
        if (bit) {
          this.buffer[bufIndex] |= 128 >>> this.length % 8;
        }
        this.length++;
      }
    };
    module.exports = BitBuffer;
  }
});

// node_modules/qrcode/lib/core/bit-matrix.js
var require_bit_matrix = __commonJS({
  "node_modules/qrcode/lib/core/bit-matrix.js"(exports, module) {
    function BitMatrix(size) {
      if (!size || size < 1) {
        throw new Error("BitMatrix size must be defined and greater than 0");
      }
      this.size = size;
      this.data = new Uint8Array(size * size);
      this.reservedBit = new Uint8Array(size * size);
    }
    BitMatrix.prototype.set = function(row, col, value, reserved) {
      const index = row * this.size + col;
      this.data[index] = value;
      if (reserved) this.reservedBit[index] = true;
    };
    BitMatrix.prototype.get = function(row, col) {
      return this.data[row * this.size + col];
    };
    BitMatrix.prototype.xor = function(row, col, value) {
      this.data[row * this.size + col] ^= value;
    };
    BitMatrix.prototype.isReserved = function(row, col) {
      return this.reservedBit[row * this.size + col];
    };
    module.exports = BitMatrix;
  }
});

// node_modules/qrcode/lib/core/alignment-pattern.js
var require_alignment_pattern = __commonJS({
  "node_modules/qrcode/lib/core/alignment-pattern.js"(exports) {
    var getSymbolSize = require_utils().getSymbolSize;
    exports.getRowColCoords = function getRowColCoords(version) {
      if (version === 1) return [];
      const posCount = Math.floor(version / 7) + 2;
      const size = getSymbolSize(version);
      const intervals = size === 145 ? 26 : Math.ceil((size - 13) / (2 * posCount - 2)) * 2;
      const positions = [size - 7];
      for (let i = 1; i < posCount - 1; i++) {
        positions[i] = positions[i - 1] - intervals;
      }
      positions.push(6);
      return positions.reverse();
    };
    exports.getPositions = function getPositions(version) {
      const coords = [];
      const pos = exports.getRowColCoords(version);
      const posLength = pos.length;
      for (let i = 0; i < posLength; i++) {
        for (let j = 0; j < posLength; j++) {
          if (i === 0 && j === 0 || // top-left
          i === 0 && j === posLength - 1 || // bottom-left
          i === posLength - 1 && j === 0) {
            continue;
          }
          coords.push([pos[i], pos[j]]);
        }
      }
      return coords;
    };
  }
});

// node_modules/qrcode/lib/core/finder-pattern.js
var require_finder_pattern = __commonJS({
  "node_modules/qrcode/lib/core/finder-pattern.js"(exports) {
    var getSymbolSize = require_utils().getSymbolSize;
    var FINDER_PATTERN_SIZE = 7;
    exports.getPositions = function getPositions(version) {
      const size = getSymbolSize(version);
      return [
        // top-left
        [0, 0],
        // top-right
        [size - FINDER_PATTERN_SIZE, 0],
        // bottom-left
        [0, size - FINDER_PATTERN_SIZE]
      ];
    };
  }
});

// node_modules/qrcode/lib/core/mask-pattern.js
var require_mask_pattern = __commonJS({
  "node_modules/qrcode/lib/core/mask-pattern.js"(exports) {
    exports.Patterns = {
      PATTERN000: 0,
      PATTERN001: 1,
      PATTERN010: 2,
      PATTERN011: 3,
      PATTERN100: 4,
      PATTERN101: 5,
      PATTERN110: 6,
      PATTERN111: 7
    };
    var PenaltyScores = {
      N1: 3,
      N2: 3,
      N3: 40,
      N4: 10
    };
    exports.isValid = function isValid(mask) {
      return mask != null && mask !== "" && !isNaN(mask) && mask >= 0 && mask <= 7;
    };
    exports.from = function from(value) {
      return exports.isValid(value) ? parseInt(value, 10) : void 0;
    };
    exports.getPenaltyN1 = function getPenaltyN1(data) {
      const size = data.size;
      let points = 0;
      let sameCountCol = 0;
      let sameCountRow = 0;
      let lastCol = null;
      let lastRow = null;
      for (let row = 0; row < size; row++) {
        sameCountCol = sameCountRow = 0;
        lastCol = lastRow = null;
        for (let col = 0; col < size; col++) {
          let module2 = data.get(row, col);
          if (module2 === lastCol) {
            sameCountCol++;
          } else {
            if (sameCountCol >= 5) points += PenaltyScores.N1 + (sameCountCol - 5);
            lastCol = module2;
            sameCountCol = 1;
          }
          module2 = data.get(col, row);
          if (module2 === lastRow) {
            sameCountRow++;
          } else {
            if (sameCountRow >= 5) points += PenaltyScores.N1 + (sameCountRow - 5);
            lastRow = module2;
            sameCountRow = 1;
          }
        }
        if (sameCountCol >= 5) points += PenaltyScores.N1 + (sameCountCol - 5);
        if (sameCountRow >= 5) points += PenaltyScores.N1 + (sameCountRow - 5);
      }
      return points;
    };
    exports.getPenaltyN2 = function getPenaltyN2(data) {
      const size = data.size;
      let points = 0;
      for (let row = 0; row < size - 1; row++) {
        for (let col = 0; col < size - 1; col++) {
          const last = data.get(row, col) + data.get(row, col + 1) + data.get(row + 1, col) + data.get(row + 1, col + 1);
          if (last === 4 || last === 0) points++;
        }
      }
      return points * PenaltyScores.N2;
    };
    exports.getPenaltyN3 = function getPenaltyN3(data) {
      const size = data.size;
      let points = 0;
      let bitsCol = 0;
      let bitsRow = 0;
      for (let row = 0; row < size; row++) {
        bitsCol = bitsRow = 0;
        for (let col = 0; col < size; col++) {
          bitsCol = bitsCol << 1 & 2047 | data.get(row, col);
          if (col >= 10 && (bitsCol === 1488 || bitsCol === 93)) points++;
          bitsRow = bitsRow << 1 & 2047 | data.get(col, row);
          if (col >= 10 && (bitsRow === 1488 || bitsRow === 93)) points++;
        }
      }
      return points * PenaltyScores.N3;
    };
    exports.getPenaltyN4 = function getPenaltyN4(data) {
      let darkCount = 0;
      const modulesCount = data.data.length;
      for (let i = 0; i < modulesCount; i++) darkCount += data.data[i];
      const k = Math.abs(Math.ceil(darkCount * 100 / modulesCount / 5) - 10);
      return k * PenaltyScores.N4;
    };
    function getMaskAt(maskPattern, i, j) {
      switch (maskPattern) {
        case exports.Patterns.PATTERN000:
          return (i + j) % 2 === 0;
        case exports.Patterns.PATTERN001:
          return i % 2 === 0;
        case exports.Patterns.PATTERN010:
          return j % 3 === 0;
        case exports.Patterns.PATTERN011:
          return (i + j) % 3 === 0;
        case exports.Patterns.PATTERN100:
          return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
        case exports.Patterns.PATTERN101:
          return i * j % 2 + i * j % 3 === 0;
        case exports.Patterns.PATTERN110:
          return (i * j % 2 + i * j % 3) % 2 === 0;
        case exports.Patterns.PATTERN111:
          return (i * j % 3 + (i + j) % 2) % 2 === 0;
        default:
          throw new Error("bad maskPattern:" + maskPattern);
      }
    }
    exports.applyMask = function applyMask(pattern, data) {
      const size = data.size;
      for (let col = 0; col < size; col++) {
        for (let row = 0; row < size; row++) {
          if (data.isReserved(row, col)) continue;
          data.xor(row, col, getMaskAt(pattern, row, col));
        }
      }
    };
    exports.getBestMask = function getBestMask(data, setupFormatFunc) {
      const numPatterns = Object.keys(exports.Patterns).length;
      let bestPattern = 0;
      let lowerPenalty = Infinity;
      for (let p = 0; p < numPatterns; p++) {
        setupFormatFunc(p);
        exports.applyMask(p, data);
        const penalty = exports.getPenaltyN1(data) + exports.getPenaltyN2(data) + exports.getPenaltyN3(data) + exports.getPenaltyN4(data);
        exports.applyMask(p, data);
        if (penalty < lowerPenalty) {
          lowerPenalty = penalty;
          bestPattern = p;
        }
      }
      return bestPattern;
    };
  }
});

// node_modules/qrcode/lib/core/error-correction-code.js
var require_error_correction_code = __commonJS({
  "node_modules/qrcode/lib/core/error-correction-code.js"(exports) {
    var ECLevel = require_error_correction_level();
    var EC_BLOCKS_TABLE = [
      // L  M  Q  H
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      2,
      2,
      1,
      2,
      2,
      4,
      1,
      2,
      4,
      4,
      2,
      4,
      4,
      4,
      2,
      4,
      6,
      5,
      2,
      4,
      6,
      6,
      2,
      5,
      8,
      8,
      4,
      5,
      8,
      8,
      4,
      5,
      8,
      11,
      4,
      8,
      10,
      11,
      4,
      9,
      12,
      16,
      4,
      9,
      16,
      16,
      6,
      10,
      12,
      18,
      6,
      10,
      17,
      16,
      6,
      11,
      16,
      19,
      6,
      13,
      18,
      21,
      7,
      14,
      21,
      25,
      8,
      16,
      20,
      25,
      8,
      17,
      23,
      25,
      9,
      17,
      23,
      34,
      9,
      18,
      25,
      30,
      10,
      20,
      27,
      32,
      12,
      21,
      29,
      35,
      12,
      23,
      34,
      37,
      12,
      25,
      34,
      40,
      13,
      26,
      35,
      42,
      14,
      28,
      38,
      45,
      15,
      29,
      40,
      48,
      16,
      31,
      43,
      51,
      17,
      33,
      45,
      54,
      18,
      35,
      48,
      57,
      19,
      37,
      51,
      60,
      19,
      38,
      53,
      63,
      20,
      40,
      56,
      66,
      21,
      43,
      59,
      70,
      22,
      45,
      62,
      74,
      24,
      47,
      65,
      77,
      25,
      49,
      68,
      81
    ];
    var EC_CODEWORDS_TABLE = [
      // L  M  Q  H
      7,
      10,
      13,
      17,
      10,
      16,
      22,
      28,
      15,
      26,
      36,
      44,
      20,
      36,
      52,
      64,
      26,
      48,
      72,
      88,
      36,
      64,
      96,
      112,
      40,
      72,
      108,
      130,
      48,
      88,
      132,
      156,
      60,
      110,
      160,
      192,
      72,
      130,
      192,
      224,
      80,
      150,
      224,
      264,
      96,
      176,
      260,
      308,
      104,
      198,
      288,
      352,
      120,
      216,
      320,
      384,
      132,
      240,
      360,
      432,
      144,
      280,
      408,
      480,
      168,
      308,
      448,
      532,
      180,
      338,
      504,
      588,
      196,
      364,
      546,
      650,
      224,
      416,
      600,
      700,
      224,
      442,
      644,
      750,
      252,
      476,
      690,
      816,
      270,
      504,
      750,
      900,
      300,
      560,
      810,
      960,
      312,
      588,
      870,
      1050,
      336,
      644,
      952,
      1110,
      360,
      700,
      1020,
      1200,
      390,
      728,
      1050,
      1260,
      420,
      784,
      1140,
      1350,
      450,
      812,
      1200,
      1440,
      480,
      868,
      1290,
      1530,
      510,
      924,
      1350,
      1620,
      540,
      980,
      1440,
      1710,
      570,
      1036,
      1530,
      1800,
      570,
      1064,
      1590,
      1890,
      600,
      1120,
      1680,
      1980,
      630,
      1204,
      1770,
      2100,
      660,
      1260,
      1860,
      2220,
      720,
      1316,
      1950,
      2310,
      750,
      1372,
      2040,
      2430
    ];
    exports.getBlocksCount = function getBlocksCount(version, errorCorrectionLevel) {
      switch (errorCorrectionLevel) {
        case ECLevel.L:
          return EC_BLOCKS_TABLE[(version - 1) * 4 + 0];
        case ECLevel.M:
          return EC_BLOCKS_TABLE[(version - 1) * 4 + 1];
        case ECLevel.Q:
          return EC_BLOCKS_TABLE[(version - 1) * 4 + 2];
        case ECLevel.H:
          return EC_BLOCKS_TABLE[(version - 1) * 4 + 3];
        default:
          return void 0;
      }
    };
    exports.getTotalCodewordsCount = function getTotalCodewordsCount(version, errorCorrectionLevel) {
      switch (errorCorrectionLevel) {
        case ECLevel.L:
          return EC_CODEWORDS_TABLE[(version - 1) * 4 + 0];
        case ECLevel.M:
          return EC_CODEWORDS_TABLE[(version - 1) * 4 + 1];
        case ECLevel.Q:
          return EC_CODEWORDS_TABLE[(version - 1) * 4 + 2];
        case ECLevel.H:
          return EC_CODEWORDS_TABLE[(version - 1) * 4 + 3];
        default:
          return void 0;
      }
    };
  }
});

// node_modules/qrcode/lib/core/galois-field.js
var require_galois_field = __commonJS({
  "node_modules/qrcode/lib/core/galois-field.js"(exports) {
    var EXP_TABLE = new Uint8Array(512);
    var LOG_TABLE = new Uint8Array(256);
    (function initTables() {
      let x = 1;
      for (let i = 0; i < 255; i++) {
        EXP_TABLE[i] = x;
        LOG_TABLE[x] = i;
        x <<= 1;
        if (x & 256) {
          x ^= 285;
        }
      }
      for (let i = 255; i < 512; i++) {
        EXP_TABLE[i] = EXP_TABLE[i - 255];
      }
    })();
    exports.log = function log(n) {
      if (n < 1) throw new Error("log(" + n + ")");
      return LOG_TABLE[n];
    };
    exports.exp = function exp(n) {
      return EXP_TABLE[n];
    };
    exports.mul = function mul(x, y) {
      if (x === 0 || y === 0) return 0;
      return EXP_TABLE[LOG_TABLE[x] + LOG_TABLE[y]];
    };
  }
});

// node_modules/qrcode/lib/core/polynomial.js
var require_polynomial = __commonJS({
  "node_modules/qrcode/lib/core/polynomial.js"(exports) {
    var GF = require_galois_field();
    exports.mul = function mul(p1, p2) {
      const coeff = new Uint8Array(p1.length + p2.length - 1);
      for (let i = 0; i < p1.length; i++) {
        for (let j = 0; j < p2.length; j++) {
          coeff[i + j] ^= GF.mul(p1[i], p2[j]);
        }
      }
      return coeff;
    };
    exports.mod = function mod(divident, divisor) {
      let result = new Uint8Array(divident);
      while (result.length - divisor.length >= 0) {
        const coeff = result[0];
        for (let i = 0; i < divisor.length; i++) {
          result[i] ^= GF.mul(divisor[i], coeff);
        }
        let offset = 0;
        while (offset < result.length && result[offset] === 0) offset++;
        result = result.slice(offset);
      }
      return result;
    };
    exports.generateECPolynomial = function generateECPolynomial(degree) {
      let poly = new Uint8Array([1]);
      for (let i = 0; i < degree; i++) {
        poly = exports.mul(poly, new Uint8Array([1, GF.exp(i)]));
      }
      return poly;
    };
  }
});

// node_modules/qrcode/lib/core/reed-solomon-encoder.js
var require_reed_solomon_encoder = __commonJS({
  "node_modules/qrcode/lib/core/reed-solomon-encoder.js"(exports, module) {
    var Polynomial = require_polynomial();
    function ReedSolomonEncoder(degree) {
      this.genPoly = void 0;
      this.degree = degree;
      if (this.degree) this.initialize(this.degree);
    }
    ReedSolomonEncoder.prototype.initialize = function initialize(degree) {
      this.degree = degree;
      this.genPoly = Polynomial.generateECPolynomial(this.degree);
    };
    ReedSolomonEncoder.prototype.encode = function encode(data) {
      if (!this.genPoly) {
        throw new Error("Encoder not initialized");
      }
      const paddedData = new Uint8Array(data.length + this.degree);
      paddedData.set(data);
      const remainder = Polynomial.mod(paddedData, this.genPoly);
      const start = this.degree - remainder.length;
      if (start > 0) {
        const buff = new Uint8Array(this.degree);
        buff.set(remainder, start);
        return buff;
      }
      return remainder;
    };
    module.exports = ReedSolomonEncoder;
  }
});

// node_modules/qrcode/lib/core/version-check.js
var require_version_check = __commonJS({
  "node_modules/qrcode/lib/core/version-check.js"(exports) {
    exports.isValid = function isValid(version) {
      return !isNaN(version) && version >= 1 && version <= 40;
    };
  }
});

// node_modules/qrcode/lib/core/regex.js
var require_regex = __commonJS({
  "node_modules/qrcode/lib/core/regex.js"(exports) {
    var numeric = "[0-9]+";
    var alphanumeric = "[A-Z $%*+\\-./:]+";
    var kanji = "(?:[u3000-u303F]|[u3040-u309F]|[u30A0-u30FF]|[uFF00-uFFEF]|[u4E00-u9FAF]|[u2605-u2606]|[u2190-u2195]|u203B|[u2010u2015u2018u2019u2025u2026u201Cu201Du2225u2260]|[u0391-u0451]|[u00A7u00A8u00B1u00B4u00D7u00F7])+";
    kanji = kanji.replace(/u/g, "\\u");
    var byte = "(?:(?![A-Z0-9 $%*+\\-./:]|" + kanji + ")(?:.|[\r\n]))+";
    exports.KANJI = new RegExp(kanji, "g");
    exports.BYTE_KANJI = new RegExp("[^A-Z0-9 $%*+\\-./:]+", "g");
    exports.BYTE = new RegExp(byte, "g");
    exports.NUMERIC = new RegExp(numeric, "g");
    exports.ALPHANUMERIC = new RegExp(alphanumeric, "g");
    var TEST_KANJI = new RegExp("^" + kanji + "$");
    var TEST_NUMERIC = new RegExp("^" + numeric + "$");
    var TEST_ALPHANUMERIC = new RegExp("^[A-Z0-9 $%*+\\-./:]+$");
    exports.testKanji = function testKanji(str) {
      return TEST_KANJI.test(str);
    };
    exports.testNumeric = function testNumeric(str) {
      return TEST_NUMERIC.test(str);
    };
    exports.testAlphanumeric = function testAlphanumeric(str) {
      return TEST_ALPHANUMERIC.test(str);
    };
  }
});

// node_modules/qrcode/lib/core/mode.js
var require_mode = __commonJS({
  "node_modules/qrcode/lib/core/mode.js"(exports) {
    var VersionCheck = require_version_check();
    var Regex = require_regex();
    exports.NUMERIC = {
      id: "Numeric",
      bit: 1 << 0,
      ccBits: [10, 12, 14]
    };
    exports.ALPHANUMERIC = {
      id: "Alphanumeric",
      bit: 1 << 1,
      ccBits: [9, 11, 13]
    };
    exports.BYTE = {
      id: "Byte",
      bit: 1 << 2,
      ccBits: [8, 16, 16]
    };
    exports.KANJI = {
      id: "Kanji",
      bit: 1 << 3,
      ccBits: [8, 10, 12]
    };
    exports.MIXED = {
      bit: -1
    };
    exports.getCharCountIndicator = function getCharCountIndicator(mode, version) {
      if (!mode.ccBits) throw new Error("Invalid mode: " + mode);
      if (!VersionCheck.isValid(version)) {
        throw new Error("Invalid version: " + version);
      }
      if (version >= 1 && version < 10) return mode.ccBits[0];
      else if (version < 27) return mode.ccBits[1];
      return mode.ccBits[2];
    };
    exports.getBestModeForData = function getBestModeForData(dataStr) {
      if (Regex.testNumeric(dataStr)) return exports.NUMERIC;
      else if (Regex.testAlphanumeric(dataStr)) return exports.ALPHANUMERIC;
      else if (Regex.testKanji(dataStr)) return exports.KANJI;
      else return exports.BYTE;
    };
    exports.toString = function toString(mode) {
      if (mode && mode.id) return mode.id;
      throw new Error("Invalid mode");
    };
    exports.isValid = function isValid(mode) {
      return mode && mode.bit && mode.ccBits;
    };
    function fromString(string) {
      if (typeof string !== "string") {
        throw new Error("Param is not a string");
      }
      const lcStr = string.toLowerCase();
      switch (lcStr) {
        case "numeric":
          return exports.NUMERIC;
        case "alphanumeric":
          return exports.ALPHANUMERIC;
        case "kanji":
          return exports.KANJI;
        case "byte":
          return exports.BYTE;
        default:
          throw new Error("Unknown mode: " + string);
      }
    }
    exports.from = function from(value, defaultValue) {
      if (exports.isValid(value)) {
        return value;
      }
      try {
        return fromString(value);
      } catch (e) {
        return defaultValue;
      }
    };
  }
});

// node_modules/qrcode/lib/core/version.js
var require_version = __commonJS({
  "node_modules/qrcode/lib/core/version.js"(exports) {
    var Utils = require_utils();
    var ECCode = require_error_correction_code();
    var ECLevel = require_error_correction_level();
    var Mode = require_mode();
    var VersionCheck = require_version_check();
    var G18 = 1 << 12 | 1 << 11 | 1 << 10 | 1 << 9 | 1 << 8 | 1 << 5 | 1 << 2 | 1 << 0;
    var G18_BCH = Utils.getBCHDigit(G18);
    function getBestVersionForDataLength(mode, length, errorCorrectionLevel) {
      for (let currentVersion = 1; currentVersion <= 40; currentVersion++) {
        if (length <= exports.getCapacity(currentVersion, errorCorrectionLevel, mode)) {
          return currentVersion;
        }
      }
      return void 0;
    }
    function getReservedBitsCount(mode, version) {
      return Mode.getCharCountIndicator(mode, version) + 4;
    }
    function getTotalBitsFromDataArray(segments, version) {
      let totalBits = 0;
      segments.forEach(function(data) {
        const reservedBits = getReservedBitsCount(data.mode, version);
        totalBits += reservedBits + data.getBitsLength();
      });
      return totalBits;
    }
    function getBestVersionForMixedData(segments, errorCorrectionLevel) {
      for (let currentVersion = 1; currentVersion <= 40; currentVersion++) {
        const length = getTotalBitsFromDataArray(segments, currentVersion);
        if (length <= exports.getCapacity(currentVersion, errorCorrectionLevel, Mode.MIXED)) {
          return currentVersion;
        }
      }
      return void 0;
    }
    exports.from = function from(value, defaultValue) {
      if (VersionCheck.isValid(value)) {
        return parseInt(value, 10);
      }
      return defaultValue;
    };
    exports.getCapacity = function getCapacity(version, errorCorrectionLevel, mode) {
      if (!VersionCheck.isValid(version)) {
        throw new Error("Invalid QR Code version");
      }
      if (typeof mode === "undefined") mode = Mode.BYTE;
      const totalCodewords = Utils.getSymbolTotalCodewords(version);
      const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
      const dataTotalCodewordsBits = (totalCodewords - ecTotalCodewords) * 8;
      if (mode === Mode.MIXED) return dataTotalCodewordsBits;
      const usableBits = dataTotalCodewordsBits - getReservedBitsCount(mode, version);
      switch (mode) {
        case Mode.NUMERIC:
          return Math.floor(usableBits / 10 * 3);
        case Mode.ALPHANUMERIC:
          return Math.floor(usableBits / 11 * 2);
        case Mode.KANJI:
          return Math.floor(usableBits / 13);
        case Mode.BYTE:
        default:
          return Math.floor(usableBits / 8);
      }
    };
    exports.getBestVersionForData = function getBestVersionForData(data, errorCorrectionLevel) {
      let seg;
      const ecl = ECLevel.from(errorCorrectionLevel, ECLevel.M);
      if (Array.isArray(data)) {
        if (data.length > 1) {
          return getBestVersionForMixedData(data, ecl);
        }
        if (data.length === 0) {
          return 1;
        }
        seg = data[0];
      } else {
        seg = data;
      }
      return getBestVersionForDataLength(seg.mode, seg.getLength(), ecl);
    };
    exports.getEncodedBits = function getEncodedBits(version) {
      if (!VersionCheck.isValid(version) || version < 7) {
        throw new Error("Invalid QR Code version");
      }
      let d = version << 12;
      while (Utils.getBCHDigit(d) - G18_BCH >= 0) {
        d ^= G18 << Utils.getBCHDigit(d) - G18_BCH;
      }
      return version << 12 | d;
    };
  }
});

// node_modules/qrcode/lib/core/format-info.js
var require_format_info = __commonJS({
  "node_modules/qrcode/lib/core/format-info.js"(exports) {
    var Utils = require_utils();
    var G15 = 1 << 10 | 1 << 8 | 1 << 5 | 1 << 4 | 1 << 2 | 1 << 1 | 1 << 0;
    var G15_MASK = 1 << 14 | 1 << 12 | 1 << 10 | 1 << 4 | 1 << 1;
    var G15_BCH = Utils.getBCHDigit(G15);
    exports.getEncodedBits = function getEncodedBits(errorCorrectionLevel, mask) {
      const data = errorCorrectionLevel.bit << 3 | mask;
      let d = data << 10;
      while (Utils.getBCHDigit(d) - G15_BCH >= 0) {
        d ^= G15 << Utils.getBCHDigit(d) - G15_BCH;
      }
      return (data << 10 | d) ^ G15_MASK;
    };
  }
});

// node_modules/qrcode/lib/core/numeric-data.js
var require_numeric_data = __commonJS({
  "node_modules/qrcode/lib/core/numeric-data.js"(exports, module) {
    var Mode = require_mode();
    function NumericData(data) {
      this.mode = Mode.NUMERIC;
      this.data = data.toString();
    }
    NumericData.getBitsLength = function getBitsLength(length) {
      return 10 * Math.floor(length / 3) + (length % 3 ? length % 3 * 3 + 1 : 0);
    };
    NumericData.prototype.getLength = function getLength() {
      return this.data.length;
    };
    NumericData.prototype.getBitsLength = function getBitsLength() {
      return NumericData.getBitsLength(this.data.length);
    };
    NumericData.prototype.write = function write(bitBuffer) {
      let i, group, value;
      for (i = 0; i + 3 <= this.data.length; i += 3) {
        group = this.data.substr(i, 3);
        value = parseInt(group, 10);
        bitBuffer.put(value, 10);
      }
      const remainingNum = this.data.length - i;
      if (remainingNum > 0) {
        group = this.data.substr(i);
        value = parseInt(group, 10);
        bitBuffer.put(value, remainingNum * 3 + 1);
      }
    };
    module.exports = NumericData;
  }
});

// node_modules/qrcode/lib/core/alphanumeric-data.js
var require_alphanumeric_data = __commonJS({
  "node_modules/qrcode/lib/core/alphanumeric-data.js"(exports, module) {
    var Mode = require_mode();
    var ALPHA_NUM_CHARS = [
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "A",
      "B",
      "C",
      "D",
      "E",
      "F",
      "G",
      "H",
      "I",
      "J",
      "K",
      "L",
      "M",
      "N",
      "O",
      "P",
      "Q",
      "R",
      "S",
      "T",
      "U",
      "V",
      "W",
      "X",
      "Y",
      "Z",
      " ",
      "$",
      "%",
      "*",
      "+",
      "-",
      ".",
      "/",
      ":"
    ];
    function AlphanumericData(data) {
      this.mode = Mode.ALPHANUMERIC;
      this.data = data;
    }
    AlphanumericData.getBitsLength = function getBitsLength(length) {
      return 11 * Math.floor(length / 2) + 6 * (length % 2);
    };
    AlphanumericData.prototype.getLength = function getLength() {
      return this.data.length;
    };
    AlphanumericData.prototype.getBitsLength = function getBitsLength() {
      return AlphanumericData.getBitsLength(this.data.length);
    };
    AlphanumericData.prototype.write = function write(bitBuffer) {
      let i;
      for (i = 0; i + 2 <= this.data.length; i += 2) {
        let value = ALPHA_NUM_CHARS.indexOf(this.data[i]) * 45;
        value += ALPHA_NUM_CHARS.indexOf(this.data[i + 1]);
        bitBuffer.put(value, 11);
      }
      if (this.data.length % 2) {
        bitBuffer.put(ALPHA_NUM_CHARS.indexOf(this.data[i]), 6);
      }
    };
    module.exports = AlphanumericData;
  }
});

// node_modules/qrcode/lib/core/byte-data.js
var require_byte_data = __commonJS({
  "node_modules/qrcode/lib/core/byte-data.js"(exports, module) {
    var Mode = require_mode();
    function ByteData(data) {
      this.mode = Mode.BYTE;
      if (typeof data === "string") {
        this.data = new TextEncoder().encode(data);
      } else {
        this.data = new Uint8Array(data);
      }
    }
    ByteData.getBitsLength = function getBitsLength(length) {
      return length * 8;
    };
    ByteData.prototype.getLength = function getLength() {
      return this.data.length;
    };
    ByteData.prototype.getBitsLength = function getBitsLength() {
      return ByteData.getBitsLength(this.data.length);
    };
    ByteData.prototype.write = function(bitBuffer) {
      for (let i = 0, l = this.data.length; i < l; i++) {
        bitBuffer.put(this.data[i], 8);
      }
    };
    module.exports = ByteData;
  }
});

// node_modules/qrcode/lib/core/kanji-data.js
var require_kanji_data = __commonJS({
  "node_modules/qrcode/lib/core/kanji-data.js"(exports, module) {
    var Mode = require_mode();
    var Utils = require_utils();
    function KanjiData(data) {
      this.mode = Mode.KANJI;
      this.data = data;
    }
    KanjiData.getBitsLength = function getBitsLength(length) {
      return length * 13;
    };
    KanjiData.prototype.getLength = function getLength() {
      return this.data.length;
    };
    KanjiData.prototype.getBitsLength = function getBitsLength() {
      return KanjiData.getBitsLength(this.data.length);
    };
    KanjiData.prototype.write = function(bitBuffer) {
      let i;
      for (i = 0; i < this.data.length; i++) {
        let value = Utils.toSJIS(this.data[i]);
        if (value >= 33088 && value <= 40956) {
          value -= 33088;
        } else if (value >= 57408 && value <= 60351) {
          value -= 49472;
        } else {
          throw new Error(
            "Invalid SJIS character: " + this.data[i] + "\nMake sure your charset is UTF-8"
          );
        }
        value = (value >>> 8 & 255) * 192 + (value & 255);
        bitBuffer.put(value, 13);
      }
    };
    module.exports = KanjiData;
  }
});

// node_modules/dijkstrajs/dijkstra.js
var require_dijkstra = __commonJS({
  "node_modules/dijkstrajs/dijkstra.js"(exports, module) {
    "use strict";
    var dijkstra = {
      single_source_shortest_paths: function(graph, s, d) {
        var predecessors = {};
        var costs = {};
        costs[s] = 0;
        var open = dijkstra.PriorityQueue.make();
        open.push(s, 0);
        var closest, u, v, cost_of_s_to_u, adjacent_nodes, cost_of_e, cost_of_s_to_u_plus_cost_of_e, cost_of_s_to_v, first_visit;
        while (!open.empty()) {
          closest = open.pop();
          u = closest.value;
          cost_of_s_to_u = closest.cost;
          adjacent_nodes = graph[u] || {};
          for (v in adjacent_nodes) {
            if (adjacent_nodes.hasOwnProperty(v)) {
              cost_of_e = adjacent_nodes[v];
              cost_of_s_to_u_plus_cost_of_e = cost_of_s_to_u + cost_of_e;
              cost_of_s_to_v = costs[v];
              first_visit = typeof costs[v] === "undefined";
              if (first_visit || cost_of_s_to_v > cost_of_s_to_u_plus_cost_of_e) {
                costs[v] = cost_of_s_to_u_plus_cost_of_e;
                open.push(v, cost_of_s_to_u_plus_cost_of_e);
                predecessors[v] = u;
              }
            }
          }
        }
        if (typeof d !== "undefined" && typeof costs[d] === "undefined") {
          var msg = ["Could not find a path from ", s, " to ", d, "."].join("");
          throw new Error(msg);
        }
        return predecessors;
      },
      extract_shortest_path_from_predecessor_list: function(predecessors, d) {
        var nodes = [];
        var u = d;
        var predecessor;
        while (u) {
          nodes.push(u);
          predecessor = predecessors[u];
          u = predecessors[u];
        }
        nodes.reverse();
        return nodes;
      },
      find_path: function(graph, s, d) {
        var predecessors = dijkstra.single_source_shortest_paths(graph, s, d);
        return dijkstra.extract_shortest_path_from_predecessor_list(
          predecessors,
          d
        );
      },
      /**
       * A very naive priority queue implementation.
       */
      PriorityQueue: {
        make: function(opts) {
          var T = dijkstra.PriorityQueue, t = {}, key2;
          opts = opts || {};
          for (key2 in T) {
            if (T.hasOwnProperty(key2)) {
              t[key2] = T[key2];
            }
          }
          t.queue = [];
          t.sorter = opts.sorter || T.default_sorter;
          return t;
        },
        default_sorter: function(a, b) {
          return a.cost - b.cost;
        },
        /**
         * Add a new item to the queue and ensure the highest priority element
         * is at the front of the queue.
         */
        push: function(value, cost) {
          var item = { value, cost };
          this.queue.push(item);
          this.queue.sort(this.sorter);
        },
        /**
         * Return the highest priority element in the queue.
         */
        pop: function() {
          return this.queue.shift();
        },
        empty: function() {
          return this.queue.length === 0;
        }
      }
    };
    if (typeof module !== "undefined") {
      module.exports = dijkstra;
    }
  }
});

// node_modules/qrcode/lib/core/segments.js
var require_segments = __commonJS({
  "node_modules/qrcode/lib/core/segments.js"(exports) {
    var Mode = require_mode();
    var NumericData = require_numeric_data();
    var AlphanumericData = require_alphanumeric_data();
    var ByteData = require_byte_data();
    var KanjiData = require_kanji_data();
    var Regex = require_regex();
    var Utils = require_utils();
    var dijkstra = require_dijkstra();
    function getStringByteLength(str) {
      return unescape(encodeURIComponent(str)).length;
    }
    function getSegments(regex, mode, str) {
      const segments = [];
      let result;
      while ((result = regex.exec(str)) !== null) {
        segments.push({
          data: result[0],
          index: result.index,
          mode,
          length: result[0].length
        });
      }
      return segments;
    }
    function getSegmentsFromString(dataStr) {
      const numSegs = getSegments(Regex.NUMERIC, Mode.NUMERIC, dataStr);
      const alphaNumSegs = getSegments(Regex.ALPHANUMERIC, Mode.ALPHANUMERIC, dataStr);
      let byteSegs;
      let kanjiSegs;
      if (Utils.isKanjiModeEnabled()) {
        byteSegs = getSegments(Regex.BYTE, Mode.BYTE, dataStr);
        kanjiSegs = getSegments(Regex.KANJI, Mode.KANJI, dataStr);
      } else {
        byteSegs = getSegments(Regex.BYTE_KANJI, Mode.BYTE, dataStr);
        kanjiSegs = [];
      }
      const segs = numSegs.concat(alphaNumSegs, byteSegs, kanjiSegs);
      return segs.sort(function(s1, s2) {
        return s1.index - s2.index;
      }).map(function(obj) {
        return {
          data: obj.data,
          mode: obj.mode,
          length: obj.length
        };
      });
    }
    function getSegmentBitsLength(length, mode) {
      switch (mode) {
        case Mode.NUMERIC:
          return NumericData.getBitsLength(length);
        case Mode.ALPHANUMERIC:
          return AlphanumericData.getBitsLength(length);
        case Mode.KANJI:
          return KanjiData.getBitsLength(length);
        case Mode.BYTE:
          return ByteData.getBitsLength(length);
      }
    }
    function mergeSegments(segs) {
      return segs.reduce(function(acc, curr) {
        const prevSeg = acc.length - 1 >= 0 ? acc[acc.length - 1] : null;
        if (prevSeg && prevSeg.mode === curr.mode) {
          acc[acc.length - 1].data += curr.data;
          return acc;
        }
        acc.push(curr);
        return acc;
      }, []);
    }
    function buildNodes(segs) {
      const nodes = [];
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        switch (seg.mode) {
          case Mode.NUMERIC:
            nodes.push([
              seg,
              { data: seg.data, mode: Mode.ALPHANUMERIC, length: seg.length },
              { data: seg.data, mode: Mode.BYTE, length: seg.length }
            ]);
            break;
          case Mode.ALPHANUMERIC:
            nodes.push([
              seg,
              { data: seg.data, mode: Mode.BYTE, length: seg.length }
            ]);
            break;
          case Mode.KANJI:
            nodes.push([
              seg,
              { data: seg.data, mode: Mode.BYTE, length: getStringByteLength(seg.data) }
            ]);
            break;
          case Mode.BYTE:
            nodes.push([
              { data: seg.data, mode: Mode.BYTE, length: getStringByteLength(seg.data) }
            ]);
        }
      }
      return nodes;
    }
    function buildGraph(nodes, version) {
      const table = {};
      const graph = { start: {} };
      let prevNodeIds = ["start"];
      for (let i = 0; i < nodes.length; i++) {
        const nodeGroup = nodes[i];
        const currentNodeIds = [];
        for (let j = 0; j < nodeGroup.length; j++) {
          const node = nodeGroup[j];
          const key2 = "" + i + j;
          currentNodeIds.push(key2);
          table[key2] = { node, lastCount: 0 };
          graph[key2] = {};
          for (let n = 0; n < prevNodeIds.length; n++) {
            const prevNodeId = prevNodeIds[n];
            if (table[prevNodeId] && table[prevNodeId].node.mode === node.mode) {
              graph[prevNodeId][key2] = getSegmentBitsLength(table[prevNodeId].lastCount + node.length, node.mode) - getSegmentBitsLength(table[prevNodeId].lastCount, node.mode);
              table[prevNodeId].lastCount += node.length;
            } else {
              if (table[prevNodeId]) table[prevNodeId].lastCount = node.length;
              graph[prevNodeId][key2] = getSegmentBitsLength(node.length, node.mode) + 4 + Mode.getCharCountIndicator(node.mode, version);
            }
          }
        }
        prevNodeIds = currentNodeIds;
      }
      for (let n = 0; n < prevNodeIds.length; n++) {
        graph[prevNodeIds[n]].end = 0;
      }
      return { map: graph, table };
    }
    function buildSingleSegment(data, modesHint) {
      let mode;
      const bestMode = Mode.getBestModeForData(data);
      mode = Mode.from(modesHint, bestMode);
      if (mode !== Mode.BYTE && mode.bit < bestMode.bit) {
        throw new Error('"' + data + '" cannot be encoded with mode ' + Mode.toString(mode) + ".\n Suggested mode is: " + Mode.toString(bestMode));
      }
      if (mode === Mode.KANJI && !Utils.isKanjiModeEnabled()) {
        mode = Mode.BYTE;
      }
      switch (mode) {
        case Mode.NUMERIC:
          return new NumericData(data);
        case Mode.ALPHANUMERIC:
          return new AlphanumericData(data);
        case Mode.KANJI:
          return new KanjiData(data);
        case Mode.BYTE:
          return new ByteData(data);
      }
    }
    exports.fromArray = function fromArray(array) {
      return array.reduce(function(acc, seg) {
        if (typeof seg === "string") {
          acc.push(buildSingleSegment(seg, null));
        } else if (seg.data) {
          acc.push(buildSingleSegment(seg.data, seg.mode));
        }
        return acc;
      }, []);
    };
    exports.fromString = function fromString(data, version) {
      const segs = getSegmentsFromString(data, Utils.isKanjiModeEnabled());
      const nodes = buildNodes(segs);
      const graph = buildGraph(nodes, version);
      const path = dijkstra.find_path(graph.map, "start", "end");
      const optimizedSegs = [];
      for (let i = 1; i < path.length - 1; i++) {
        optimizedSegs.push(graph.table[path[i]].node);
      }
      return exports.fromArray(mergeSegments(optimizedSegs));
    };
    exports.rawSplit = function rawSplit(data) {
      return exports.fromArray(
        getSegmentsFromString(data, Utils.isKanjiModeEnabled())
      );
    };
  }
});

// node_modules/qrcode/lib/core/qrcode.js
var require_qrcode = __commonJS({
  "node_modules/qrcode/lib/core/qrcode.js"(exports) {
    var Utils = require_utils();
    var ECLevel = require_error_correction_level();
    var BitBuffer = require_bit_buffer();
    var BitMatrix = require_bit_matrix();
    var AlignmentPattern = require_alignment_pattern();
    var FinderPattern = require_finder_pattern();
    var MaskPattern = require_mask_pattern();
    var ECCode = require_error_correction_code();
    var ReedSolomonEncoder = require_reed_solomon_encoder();
    var Version = require_version();
    var FormatInfo = require_format_info();
    var Mode = require_mode();
    var Segments = require_segments();
    function setupFinderPattern(matrix, version) {
      const size = matrix.size;
      const pos = FinderPattern.getPositions(version);
      for (let i = 0; i < pos.length; i++) {
        const row = pos[i][0];
        const col = pos[i][1];
        for (let r = -1; r <= 7; r++) {
          if (row + r <= -1 || size <= row + r) continue;
          for (let c = -1; c <= 7; c++) {
            if (col + c <= -1 || size <= col + c) continue;
            if (r >= 0 && r <= 6 && (c === 0 || c === 6) || c >= 0 && c <= 6 && (r === 0 || r === 6) || r >= 2 && r <= 4 && c >= 2 && c <= 4) {
              matrix.set(row + r, col + c, true, true);
            } else {
              matrix.set(row + r, col + c, false, true);
            }
          }
        }
      }
    }
    function setupTimingPattern(matrix) {
      const size = matrix.size;
      for (let r = 8; r < size - 8; r++) {
        const value = r % 2 === 0;
        matrix.set(r, 6, value, true);
        matrix.set(6, r, value, true);
      }
    }
    function setupAlignmentPattern(matrix, version) {
      const pos = AlignmentPattern.getPositions(version);
      for (let i = 0; i < pos.length; i++) {
        const row = pos[i][0];
        const col = pos[i][1];
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            if (r === -2 || r === 2 || c === -2 || c === 2 || r === 0 && c === 0) {
              matrix.set(row + r, col + c, true, true);
            } else {
              matrix.set(row + r, col + c, false, true);
            }
          }
        }
      }
    }
    function setupVersionInfo(matrix, version) {
      const size = matrix.size;
      const bits = Version.getEncodedBits(version);
      let row, col, mod;
      for (let i = 0; i < 18; i++) {
        row = Math.floor(i / 3);
        col = i % 3 + size - 8 - 3;
        mod = (bits >> i & 1) === 1;
        matrix.set(row, col, mod, true);
        matrix.set(col, row, mod, true);
      }
    }
    function setupFormatInfo(matrix, errorCorrectionLevel, maskPattern) {
      const size = matrix.size;
      const bits = FormatInfo.getEncodedBits(errorCorrectionLevel, maskPattern);
      let i, mod;
      for (i = 0; i < 15; i++) {
        mod = (bits >> i & 1) === 1;
        if (i < 6) {
          matrix.set(i, 8, mod, true);
        } else if (i < 8) {
          matrix.set(i + 1, 8, mod, true);
        } else {
          matrix.set(size - 15 + i, 8, mod, true);
        }
        if (i < 8) {
          matrix.set(8, size - i - 1, mod, true);
        } else if (i < 9) {
          matrix.set(8, 15 - i - 1 + 1, mod, true);
        } else {
          matrix.set(8, 15 - i - 1, mod, true);
        }
      }
      matrix.set(size - 8, 8, 1, true);
    }
    function setupData(matrix, data) {
      const size = matrix.size;
      let inc = -1;
      let row = size - 1;
      let bitIndex = 7;
      let byteIndex = 0;
      for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        while (true) {
          for (let c = 0; c < 2; c++) {
            if (!matrix.isReserved(row, col - c)) {
              let dark = false;
              if (byteIndex < data.length) {
                dark = (data[byteIndex] >>> bitIndex & 1) === 1;
              }
              matrix.set(row, col - c, dark);
              bitIndex--;
              if (bitIndex === -1) {
                byteIndex++;
                bitIndex = 7;
              }
            }
          }
          row += inc;
          if (row < 0 || size <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    }
    function createData(version, errorCorrectionLevel, segments) {
      const buffer = new BitBuffer();
      segments.forEach(function(data) {
        buffer.put(data.mode.bit, 4);
        buffer.put(data.getLength(), Mode.getCharCountIndicator(data.mode, version));
        data.write(buffer);
      });
      const totalCodewords = Utils.getSymbolTotalCodewords(version);
      const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
      const dataTotalCodewordsBits = (totalCodewords - ecTotalCodewords) * 8;
      if (buffer.getLengthInBits() + 4 <= dataTotalCodewordsBits) {
        buffer.put(0, 4);
      }
      while (buffer.getLengthInBits() % 8 !== 0) {
        buffer.putBit(0);
      }
      const remainingByte = (dataTotalCodewordsBits - buffer.getLengthInBits()) / 8;
      for (let i = 0; i < remainingByte; i++) {
        buffer.put(i % 2 ? 17 : 236, 8);
      }
      return createCodewords(buffer, version, errorCorrectionLevel);
    }
    function createCodewords(bitBuffer, version, errorCorrectionLevel) {
      const totalCodewords = Utils.getSymbolTotalCodewords(version);
      const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
      const dataTotalCodewords = totalCodewords - ecTotalCodewords;
      const ecTotalBlocks = ECCode.getBlocksCount(version, errorCorrectionLevel);
      const blocksInGroup2 = totalCodewords % ecTotalBlocks;
      const blocksInGroup1 = ecTotalBlocks - blocksInGroup2;
      const totalCodewordsInGroup1 = Math.floor(totalCodewords / ecTotalBlocks);
      const dataCodewordsInGroup1 = Math.floor(dataTotalCodewords / ecTotalBlocks);
      const dataCodewordsInGroup2 = dataCodewordsInGroup1 + 1;
      const ecCount = totalCodewordsInGroup1 - dataCodewordsInGroup1;
      const rs = new ReedSolomonEncoder(ecCount);
      let offset = 0;
      const dcData = new Array(ecTotalBlocks);
      const ecData = new Array(ecTotalBlocks);
      let maxDataSize = 0;
      const buffer = new Uint8Array(bitBuffer.buffer);
      for (let b = 0; b < ecTotalBlocks; b++) {
        const dataSize = b < blocksInGroup1 ? dataCodewordsInGroup1 : dataCodewordsInGroup2;
        dcData[b] = buffer.slice(offset, offset + dataSize);
        ecData[b] = rs.encode(dcData[b]);
        offset += dataSize;
        maxDataSize = Math.max(maxDataSize, dataSize);
      }
      const data = new Uint8Array(totalCodewords);
      let index = 0;
      let i, r;
      for (i = 0; i < maxDataSize; i++) {
        for (r = 0; r < ecTotalBlocks; r++) {
          if (i < dcData[r].length) {
            data[index++] = dcData[r][i];
          }
        }
      }
      for (i = 0; i < ecCount; i++) {
        for (r = 0; r < ecTotalBlocks; r++) {
          data[index++] = ecData[r][i];
        }
      }
      return data;
    }
    function createSymbol(data, version, errorCorrectionLevel, maskPattern) {
      let segments;
      if (Array.isArray(data)) {
        segments = Segments.fromArray(data);
      } else if (typeof data === "string") {
        let estimatedVersion = version;
        if (!estimatedVersion) {
          const rawSegments = Segments.rawSplit(data);
          estimatedVersion = Version.getBestVersionForData(rawSegments, errorCorrectionLevel);
        }
        segments = Segments.fromString(data, estimatedVersion || 40);
      } else {
        throw new Error("Invalid data");
      }
      const bestVersion = Version.getBestVersionForData(segments, errorCorrectionLevel);
      if (!bestVersion) {
        throw new Error("The amount of data is too big to be stored in a QR Code");
      }
      if (!version) {
        version = bestVersion;
      } else if (version < bestVersion) {
        throw new Error(
          "\nThe chosen QR Code version cannot contain this amount of data.\nMinimum version required to store current data is: " + bestVersion + ".\n"
        );
      }
      const dataBits = createData(version, errorCorrectionLevel, segments);
      const moduleCount = Utils.getSymbolSize(version);
      const modules = new BitMatrix(moduleCount);
      setupFinderPattern(modules, version);
      setupTimingPattern(modules);
      setupAlignmentPattern(modules, version);
      setupFormatInfo(modules, errorCorrectionLevel, 0);
      if (version >= 7) {
        setupVersionInfo(modules, version);
      }
      setupData(modules, dataBits);
      if (isNaN(maskPattern)) {
        maskPattern = MaskPattern.getBestMask(
          modules,
          setupFormatInfo.bind(null, modules, errorCorrectionLevel)
        );
      }
      MaskPattern.applyMask(maskPattern, modules);
      setupFormatInfo(modules, errorCorrectionLevel, maskPattern);
      return {
        modules,
        version,
        errorCorrectionLevel,
        maskPattern,
        segments
      };
    }
    exports.create = function create(data, options) {
      if (typeof data === "undefined" || data === "") {
        throw new Error("No input text");
      }
      let errorCorrectionLevel = ECLevel.M;
      let version;
      let mask;
      if (typeof options !== "undefined") {
        errorCorrectionLevel = ECLevel.from(options.errorCorrectionLevel, ECLevel.M);
        version = Version.from(options.version);
        mask = MaskPattern.from(options.maskPattern);
        if (options.toSJISFunc) {
          Utils.setToSJISFunction(options.toSJISFunc);
        }
      }
      return createSymbol(data, version, errorCorrectionLevel, mask);
    };
  }
});

// node_modules/qrcode/lib/renderer/utils.js
var require_utils2 = __commonJS({
  "node_modules/qrcode/lib/renderer/utils.js"(exports) {
    function hex2rgba(hex) {
      if (typeof hex === "number") {
        hex = hex.toString();
      }
      if (typeof hex !== "string") {
        throw new Error("Color should be defined as hex string");
      }
      let hexCode = hex.slice().replace("#", "").split("");
      if (hexCode.length < 3 || hexCode.length === 5 || hexCode.length > 8) {
        throw new Error("Invalid hex color: " + hex);
      }
      if (hexCode.length === 3 || hexCode.length === 4) {
        hexCode = Array.prototype.concat.apply([], hexCode.map(function(c) {
          return [c, c];
        }));
      }
      if (hexCode.length === 6) hexCode.push("F", "F");
      const hexValue = parseInt(hexCode.join(""), 16);
      return {
        r: hexValue >> 24 & 255,
        g: hexValue >> 16 & 255,
        b: hexValue >> 8 & 255,
        a: hexValue & 255,
        hex: "#" + hexCode.slice(0, 6).join("")
      };
    }
    exports.getOptions = function getOptions(options) {
      if (!options) options = {};
      if (!options.color) options.color = {};
      const margin = typeof options.margin === "undefined" || options.margin === null || options.margin < 0 ? 4 : options.margin;
      const width = options.width && options.width >= 21 ? options.width : void 0;
      const scale = options.scale || 4;
      return {
        width,
        scale: width ? 4 : scale,
        margin,
        color: {
          dark: hex2rgba(options.color.dark || "#000000ff"),
          light: hex2rgba(options.color.light || "#ffffffff")
        },
        type: options.type,
        rendererOpts: options.rendererOpts || {}
      };
    };
    exports.getScale = function getScale(qrSize, opts) {
      return opts.width && opts.width >= qrSize + opts.margin * 2 ? opts.width / (qrSize + opts.margin * 2) : opts.scale;
    };
    exports.getImageWidth = function getImageWidth(qrSize, opts) {
      const scale = exports.getScale(qrSize, opts);
      return Math.floor((qrSize + opts.margin * 2) * scale);
    };
    exports.qrToImageData = function qrToImageData(imgData, qr, opts) {
      const size = qr.modules.size;
      const data = qr.modules.data;
      const scale = exports.getScale(size, opts);
      const symbolSize = Math.floor((size + opts.margin * 2) * scale);
      const scaledMargin = opts.margin * scale;
      const palette = [opts.color.light, opts.color.dark];
      for (let i = 0; i < symbolSize; i++) {
        for (let j = 0; j < symbolSize; j++) {
          let posDst = (i * symbolSize + j) * 4;
          let pxColor = opts.color.light;
          if (i >= scaledMargin && j >= scaledMargin && i < symbolSize - scaledMargin && j < symbolSize - scaledMargin) {
            const iSrc = Math.floor((i - scaledMargin) / scale);
            const jSrc = Math.floor((j - scaledMargin) / scale);
            pxColor = palette[data[iSrc * size + jSrc] ? 1 : 0];
          }
          imgData[posDst++] = pxColor.r;
          imgData[posDst++] = pxColor.g;
          imgData[posDst++] = pxColor.b;
          imgData[posDst] = pxColor.a;
        }
      }
    };
  }
});

// node_modules/qrcode/lib/renderer/canvas.js
var require_canvas = __commonJS({
  "node_modules/qrcode/lib/renderer/canvas.js"(exports) {
    var Utils = require_utils2();
    function clearCanvas(ctx, canvas, size) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!canvas.style) canvas.style = {};
      canvas.height = size;
      canvas.width = size;
      canvas.style.height = size + "px";
      canvas.style.width = size + "px";
    }
    function getCanvasElement() {
      try {
        return document.createElement("canvas");
      } catch (e) {
        throw new Error("You need to specify a canvas element");
      }
    }
    exports.render = function render(qrData, canvas, options) {
      let opts = options;
      let canvasEl = canvas;
      if (typeof opts === "undefined" && (!canvas || !canvas.getContext)) {
        opts = canvas;
        canvas = void 0;
      }
      if (!canvas) {
        canvasEl = getCanvasElement();
      }
      opts = Utils.getOptions(opts);
      const size = Utils.getImageWidth(qrData.modules.size, opts);
      const ctx = canvasEl.getContext("2d");
      const image = ctx.createImageData(size, size);
      Utils.qrToImageData(image.data, qrData, opts);
      clearCanvas(ctx, canvasEl, size);
      ctx.putImageData(image, 0, 0);
      return canvasEl;
    };
    exports.renderToDataURL = function renderToDataURL(qrData, canvas, options) {
      let opts = options;
      if (typeof opts === "undefined" && (!canvas || !canvas.getContext)) {
        opts = canvas;
        canvas = void 0;
      }
      if (!opts) opts = {};
      const canvasEl = exports.render(qrData, canvas, opts);
      const type = opts.type || "image/png";
      const rendererOpts = opts.rendererOpts || {};
      return canvasEl.toDataURL(type, rendererOpts.quality);
    };
  }
});

// node_modules/qrcode/lib/renderer/svg-tag.js
var require_svg_tag = __commonJS({
  "node_modules/qrcode/lib/renderer/svg-tag.js"(exports) {
    var Utils = require_utils2();
    function getColorAttrib(color, attrib) {
      const alpha = color.a / 255;
      const str = attrib + '="' + color.hex + '"';
      return alpha < 1 ? str + " " + attrib + '-opacity="' + alpha.toFixed(2).slice(1) + '"' : str;
    }
    function svgCmd(cmd, x, y) {
      let str = cmd + x;
      if (typeof y !== "undefined") str += " " + y;
      return str;
    }
    function qrToPath(data, size, margin) {
      let path = "";
      let moveBy = 0;
      let newRow = false;
      let lineLength = 0;
      for (let i = 0; i < data.length; i++) {
        const col = Math.floor(i % size);
        const row = Math.floor(i / size);
        if (!col && !newRow) newRow = true;
        if (data[i]) {
          lineLength++;
          if (!(i > 0 && col > 0 && data[i - 1])) {
            path += newRow ? svgCmd("M", col + margin, 0.5 + row + margin) : svgCmd("m", moveBy, 0);
            moveBy = 0;
            newRow = false;
          }
          if (!(col + 1 < size && data[i + 1])) {
            path += svgCmd("h", lineLength);
            lineLength = 0;
          }
        } else {
          moveBy++;
        }
      }
      return path;
    }
    exports.render = function render(qrData, options, cb) {
      const opts = Utils.getOptions(options);
      const size = qrData.modules.size;
      const data = qrData.modules.data;
      const qrcodesize = size + opts.margin * 2;
      const bg = !opts.color.light.a ? "" : "<path " + getColorAttrib(opts.color.light, "fill") + ' d="M0 0h' + qrcodesize + "v" + qrcodesize + 'H0z"/>';
      const path = "<path " + getColorAttrib(opts.color.dark, "stroke") + ' d="' + qrToPath(data, size, opts.margin) + '"/>';
      const viewBox = 'viewBox="0 0 ' + qrcodesize + " " + qrcodesize + '"';
      const width = !opts.width ? "" : 'width="' + opts.width + '" height="' + opts.width + '" ';
      const svgTag = '<svg xmlns="http://www.w3.org/2000/svg" ' + width + viewBox + ' shape-rendering="crispEdges">' + bg + path + "</svg>\n";
      if (typeof cb === "function") {
        cb(null, svgTag);
      }
      return svgTag;
    };
  }
});

// node_modules/qrcode/lib/browser.js
var require_browser = __commonJS({
  "node_modules/qrcode/lib/browser.js"(exports) {
    var canPromise = require_can_promise();
    var QRCode2 = require_qrcode();
    var CanvasRenderer = require_canvas();
    var SvgRenderer = require_svg_tag();
    function renderCanvas(renderFunc, canvas, text, opts, cb) {
      const args = [].slice.call(arguments, 1);
      const argsNum = args.length;
      const isLastArgCb = typeof args[argsNum - 1] === "function";
      if (!isLastArgCb && !canPromise()) {
        throw new Error("Callback required as last argument");
      }
      if (isLastArgCb) {
        if (argsNum < 2) {
          throw new Error("Too few arguments provided");
        }
        if (argsNum === 2) {
          cb = text;
          text = canvas;
          canvas = opts = void 0;
        } else if (argsNum === 3) {
          if (canvas.getContext && typeof cb === "undefined") {
            cb = opts;
            opts = void 0;
          } else {
            cb = opts;
            opts = text;
            text = canvas;
            canvas = void 0;
          }
        }
      } else {
        if (argsNum < 1) {
          throw new Error("Too few arguments provided");
        }
        if (argsNum === 1) {
          text = canvas;
          canvas = opts = void 0;
        } else if (argsNum === 2 && !canvas.getContext) {
          opts = text;
          text = canvas;
          canvas = void 0;
        }
        return new Promise(function(resolve, reject) {
          try {
            const data = QRCode2.create(text, opts);
            resolve(renderFunc(data, canvas, opts));
          } catch (e) {
            reject(e);
          }
        });
      }
      try {
        const data = QRCode2.create(text, opts);
        cb(null, renderFunc(data, canvas, opts));
      } catch (e) {
        cb(e);
      }
    }
    exports.create = QRCode2.create;
    exports.toCanvas = renderCanvas.bind(null, CanvasRenderer.render);
    exports.toDataURL = renderCanvas.bind(null, CanvasRenderer.renderToDataURL);
    exports.toString = renderCanvas.bind(null, function(data, _, opts) {
      return SvgRenderer.render(data, opts);
    });
  }
});

// src/ui/patch.js
function key(node) {
  if (node.nodeType !== 1) return node.nodeName;
  for (const name of ["data-key", "data-workflow", "data-notice", "data-pick", "data-group", "data-open", "data-job", "data-tab", "data-command", "name", "id"]) {
    if (node.hasAttribute(name)) return node.tagName + ":" + name + ":" + node.getAttribute(name);
  }
  return node.tagName + ":" + (node.classList[0] || "");
}
function update(current, fresh) {
  if (current.nodeType !== 1) {
    if (current.nodeValue !== fresh.nodeValue) current.nodeValue = fresh.nodeValue;
    return;
  }
  if (current.matches("dialog[open]") || current === document.activeElement && current.matches("input,textarea,select")) return;
  const expanded = current.matches("details[open]");
  for (const attr of [...current.attributes]) if (!fresh.hasAttribute(attr.name) && !(attr.name === "open" && expanded)) current.removeAttribute(attr.name);
  for (const attr of fresh.attributes) if (current.getAttribute(attr.name) !== attr.value) current.setAttribute(attr.name, attr.value);
  if (current.matches("input,textarea") && current.type !== "file" && current.value !== fresh.value) current.value = fresh.value;
  if (current.matches("input")) current.checked = fresh.checked;
  const selection = current.matches("select") ? fresh.value : void 0;
  reconcile(current, fresh);
  if (selection !== void 0 && current.value !== selection) current.value = selection;
}
function reconcile(parent, fresh) {
  const remaining = /* @__PURE__ */ new Map();
  for (const child of parent.childNodes) {
    const id = key(child);
    if (!remaining.has(id)) remaining.set(id, []);
    remaining.get(id).push(child);
  }
  let cursor = parent.firstChild;
  for (const candidate of [...fresh.childNodes]) {
    const current = remaining.get(key(candidate))?.shift();
    if (!current) {
      parent.insertBefore(candidate, cursor);
      continue;
    }
    if (current !== cursor) parent.insertBefore(current, cursor);
    update(current, candidate);
    cursor = current.nextSibling;
  }
  while (cursor) {
    const old = cursor;
    cursor = old.nextSibling;
    old.remove();
  }
}
function patch(root, markup) {
  const template = document.createElement("template");
  template.innerHTML = markup;
  reconcile(root, template.content);
}

// src/ui/styles.js
function usePluginStyles(container, sdk, id, entry) {
  container.setAttribute?.("data-loom-plugin", id);
  if (sdk.stylesManaged) return;
  const url = new URL("./style.css", entry);
  url.search = new URL(entry).search;
  const links = document.head.querySelectorAll?.('link[rel="stylesheet"]') ?? [];
  if ([...links].some((link2) => link2.href === url.href)) return;
  for (const old of links) {
    if (old.dataset?.loomFallback === id && new URL(old.href).pathname === url.pathname) old.remove();
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url.href;
  link.setAttribute?.("data-loom-fallback", id);
  document.head.append(link);
}

// src/channels/ui.js
var import_qrcode = __toESM(require_browser(), 1);
var copy = {
  weixinTitle: ["\u5FAE\u4FE1\u6E20\u9053", "WeChat channel"],
  feishuTitle: ["\u98DE\u4E66\u5E94\u7528\u673A\u5668\u4EBA", "Feishu app bot"],
  feishuWebhook: ["\u98DE\u4E66\u7FA4 Webhook", "Feishu group webhook"],
  feishuHelp: ["\u6536\u53D1\u6D88\u606F \xB7 \u5728\u98DE\u4E66\u81EA\u5EFA\u5E94\u7528\u4E2D\u542F\u7528\u673A\u5668\u4EBA\uFF0C\u9009\u62E9\u957F\u8FDE\u63A5\uFF0C\u8BA2\u9605 im.message.receive_v1\u3002\u652F\u6301\u79C1\u804A\u548C\u7FA4\u5185 @\uFF0C\u63A5\u5165\u5BF9\u8BDD\u9700\u5728 Loom Bot \u5B89\u5168\u8BBE\u7F6E\u4E2D\u6388\u6743\u3002", "Two-way \xB7 Enable the bot in your Feishu app. Subscribe to im.message.receive_v1 via persistent connection for DMs and group mentions. Authorize senders in Loom Bot security."],
  feishuPush: ["\u4EC5\u63A8\u9001 \xB7 \u4F7F\u7528\u7FA4\u81EA\u5B9A\u4E49\u673A\u5668\u4EBA\u7684 Webhook \u5730\u5740\u3002\u5F00\u542F\u7B7E\u540D\u6821\u9A8C\u65F6\u586B\u5199\u7B7E\u540D\u5BC6\u94A5\u3002", "Send only \xB7 Use a group bot webhook URL and its signing secret if signing is enabled."],
  feishuTarget: ["\u9ED8\u8BA4\u63A5\u6536\u4EBA\u6216\u7FA4\uFF08ou_ \u6216 oc_ \u5F00\u5934\uFF09", "Default Open ID (ou_) or Chat ID (oc_)"],
  feishuHint: ["\u5F00\u542F\u5165\u7AD9\u540E\uFF0C\u9ED8\u8BA4\u63A5\u6536\u4EBA\u53EF\u7559\u7A7A\u3002\u4FDD\u5B58\u5E76\u8FDE\u901A\u540E\u70B9\u51FB\u300C\u79C1\u804A\u914D\u5BF9\u300D\uFF0C\u6216\u586B\u5165\u6B64\u5E94\u7528\u7684 Open ID \u6216\u7FA4 Chat ID\u3002", "Leave the recipient empty for DM pairing after connecting, or enter this app\u2019s Open ID or a group Chat ID."],
  feishuPair: ["\u79C1\u804A\u914D\u5BF9", "Pair via DM"],
  feishuPairHint: ["\u8BF7\u5728 90 \u79D2\u5185\u5C06\u4E0B\u65B9\u914D\u5BF9\u7801\u79C1\u53D1\u7ED9\u98DE\u4E66\u673A\u5668\u4EBA\uFF0C\u7ED1\u5B9A\u4E3A\u9ED8\u8BA4\u63A5\u6536\u4EBA\u3002\u8BF7\u52FF\u8F6C\u53D1\u6216\u53D1\u5230\u7FA4\u91CC\u3002", "DM this code to the bot within 90 seconds to bind the default recipient. Do not share it."],
  feishuExpired: ["\u914D\u5BF9\u7801\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u914D\u5BF9\u3002", "Code expired. Start pairing again."],
  invalid_feishu_app: ["\u8BF7\u68C0\u67E5\u98DE\u4E66 App ID\uFF08cli_ \u5F00\u5934\uFF09", "Check the Feishu App ID (cli_ prefix)"],
  feishu_new_app_required: ["\u66F4\u6362\u5E94\u7528\u8BF7\u65B0\u5EFA\u6E20\u9053\uFF0C\u907F\u514D\u6CBF\u7528\u539F\u6709\u6388\u6743", "Create a new channel when changing apps to keep authorizations separate."],
  duplicate_feishu_listener: ["\u8FD9\u4E2A\u5E94\u7528\u5DF2\u6709\u5165\u7AD9\u8FDE\u63A5", "This app already has a listener."],
  feishu_auth_failed: ["\u8BF7\u68C0\u67E5\u98DE\u4E66 App ID \u548C App Secret", "Check Feishu App ID and App Secret."],
  feishu_bot_unavailable: ["\u8BF7\u5728\u98DE\u4E66\u5E94\u7528\u4E2D\u542F\u7528\u673A\u5668\u4EBA", "Enable the bot in Feishu."],
  feishu_not_ready: ["\u8BF7\u5148\u5F00\u542F\u5165\u7AD9\u63A5\u6536\uFF0C\u7B49\u5F85\u8FDE\u63A5\u5C31\u7EEA", "Enable inbound messages and wait for the connection."],
  feishu_target_required: ["\u5173\u95ED\u5165\u7AD9\u65F6\u8BF7\u586B\u5199\u9ED8\u8BA4\u63A5\u6536\u4EBA\u6216\u7FA4", "Enter a default recipient for send-only channels."],
  feishu_connection_failed: ["\u98DE\u4E66\u957F\u8FDE\u63A5\u5931\u8D25\uFF0C\u6B63\u5728\u91CD\u8BD5", "Retrying Feishu connection."],
  feishu_rejected: ["\u98DE\u4E66\u672A\u786E\u8BA4\u53D1\u9001\uFF0C\u8BF7\u68C0\u67E5\u6743\u9650\u548C\u63A5\u6536\u8303\u56F4", "Feishu did not confirm delivery. Check permissions and recipient scope."],
  invalid_target: ["\u63A5\u6536\u4EBA\u6216\u7FA4 ID \u683C\u5F0F\u6709\u8BEF", "Invalid recipient or group ID."],
  missing_appid: ["\u8BF7\u586B\u5199 App ID", "App ID required"],
  missing_appsecret: ["\u8BF7\u586B\u5199 App Secret", "App Secret required"],
  qqTitle: ["QQ \u6E20\u9053", "QQ channel"],
  webhookTitle: ["Webhook \u6E20\u9053", "Webhook channels"],
  receive: ["\u5165\u7AD9\u63A5\u6536", "Receive messages"],
  listening: ["\u6B63\u5728\u76D1\u542C\u5165\u7AD9", "Listening for messages"],
  receiveOff: ["\u672A\u5F00\u542F\u5165\u7AD9", "Receiving is off"],
  waitingReceive: ["\u6B63\u5728\u8FDE\u63A5", "Connecting"],
  mainTitle: ["\u901A\u4FE1\u6E20\u9053", "Channels"],
  signingSecret: ["OneBot \u4E0A\u62A5\u7B7E\u540D\u5BC6\u94A5", "OneBot event signing secret"],
  onebotHint: ["\u5C06\u4E0B\u65B9\u4E0A\u62A5\u5730\u5740\u586B\u5165 OneBot\uFF0C\u914D\u7F6E\u76F8\u540C\u7684\u7B7E\u540D\u5BC6\u94A5\u3002", "Configure the reporting URL and the same signing secret in OneBot."],
  weak_signing_secret: ["\u7B7E\u540D\u5BC6\u94A5\u81F3\u5C11 16 \u4E2A\u5B57\u7B26", "Use a signing secret of at least 16 characters"],
  signing_secret_required: ["\u63A5\u6536 OneBot \u6D88\u606F\u9700\u8981\u7B7E\u540D\u5BC6\u94A5", "A signing secret is required for OneBot reports"],
  duplicate_qq_listener: ["\u8BE5 AppID \u5DF2\u542F\u7528 Gateway \u63A5\u6536", "This AppID already has an active Gateway listener"],
  unbind: ["\u89E3\u7ED1", "Unbind"],
  unbindConfirm: ["\u89E3\u9664\u8BE5\u5FAE\u4FE1\u6E20\u9053\u7ED1\u5B9A\uFF1F", "Unbind this WeChat channel?"],
  inbound: ["\u6700\u8FD1\u63A5\u6536", "Last received"],
  lastPoll: ["\u6700\u8FD1\u8F6E\u8BE2\u6210\u529F", "Last successful poll"],
  pollFailures: ["\u8FDE\u7EED\u5931\u8D25", "Consecutive failures"],
  outbound: ["\u6700\u8FD1\u53D1\u9001", "Last sent"],
  history: ["\u6700\u8FD1\u6295\u9012", "Recent deliveries"],
  reply: ["\u56DE\u590D", "Reply"],
  targeted: ["\u6307\u5B9A\u4F1A\u8BDD", "Targeted"],
  default: ["\u9ED8\u8BA4\u63A5\u6536\u4EBA", "Default recipient"],
  age: ["\u51ED\u636E\u5DF2\u4F7F\u7528", "Context age"],
  unknownAge: ["\u51ED\u636E\u65F6\u95F4\u672A\u77E5", "Context age unknown"],
  typingTicket: ["\u8F93\u5165\u6001\u51ED\u8BC1", "Typing ticket"],
  typingStart: ["\u5F00\u59CB\u8F93\u5165\u6001", "Typing started"],
  typingStop: ["\u505C\u6B62\u8F93\u5165\u6001", "Typing stopped"],
  connecting: ["\u8FDE\u63A5\u4E2D", "Connecting"],
  multiPurpose: ["\u53EF\u4F9B\u901A\u77E5\u4E2D\u5FC3\u6216\u5176\u4ED6\u63D2\u4EF6\u72EC\u7ACB\u4F7F\u7528\u3002", "Available to the notification center and other plugins."],
  channels: ["\u6E20\u9053", "Channels"],
  add: ["\u6DFB\u52A0\u6E20\u9053", "Add channel"],
  edit: ["\u7F16\u8F91", "Edit"],
  remove: ["\u5220\u9664", "Delete"],
  removeConfirm: ["\u5220\u9664\u6B64\u901A\u77E5\u6E20\u9053\uFF1F", "Delete this notification channel?"],
  test: ["\u53D1\u9001\u6D4B\u8BD5\u6D88\u606F", "Send test message"],
  enabled: ["\u5DF2\u542F\u7528", "Enabled"],
  disabled: ["\u5DF2\u505C\u7528", "Disabled"],
  name: ["\u540D\u79F0", "Name"],
  type: ["\u6E20\u9053\u7C7B\u578B", "Channel type"],
  save: ["\u4FDD\u5B58", "Save"],
  cancel: ["\u53D6\u6D88", "Cancel"],
  close: ["\u5173\u95ED", "Close"],
  noChannels: ["\u8FD8\u6CA1\u6709\u6E20\u9053", "No channels configured"],
  accepted: ["\u6E20\u9053\u5DF2\u63A5\u53D7", "Accepted by channel"],
  failed: ["\u6295\u9012\u5931\u8D25", "Delivery failed"],
  saved: ["\u5DF2\u4FDD\u5B58", "Saved"],
  appId: ["QQ AppID", "QQ AppID"],
  appSecret: ["QQ AppSecret", "QQ AppSecret"],
  openid: ["\u76EE\u6807 OpenID\uFF08\u53EF\u9009\uFF09", "Target OpenID (optional)"],
  targetType: ["\u76EE\u6807\u7C7B\u578B", "Recipient type"],
  user: ["\u79C1\u804A", "Direct message"],
  group: ["\u7FA4\u804A", "Group"],
  token: ["\u6E20\u9053\u4EE4\u724C\u6216\u7B7E\u540D\u5BC6\u94A5", "Channel token or signing secret"],
  target: ["\u63A5\u6536\u8005", "Recipient"],
  corpId: ["\u4F01\u4E1A ID", "Company ID"],
  agentId: ["\u5E94\u7528 ID", "Agent ID"],
  url: ["\u5730\u5740", "Endpoint URL"],
  unchanged: ["\u5DF2\u4FDD\u5B58\uFF0C\u7559\u7A7A\u6CBF\u7528", "Stored. Leave blank to keep it."],
  weixinBind: ["\u626B\u7801\u7ED1\u5B9A", "Scan to bind"],
  weixinRebind: ["\u91CD\u65B0\u7ED1\u5B9A", "Rebind"],
  weixinRetry: ["\u91CD\u65B0\u83B7\u53D6\u4E8C\u7EF4\u7801", "Get a new QR code"],
  weixinQr: ["\u5FAE\u4FE1\u7ED1\u5B9A\u4E8C\u7EF4\u7801", "WeChat pairing QR code"],
  weixinPollFailed: ["\u6682\u65F6\u65E0\u6CD5\u67E5\u770B\u626B\u7801\u72B6\u6001\uFF0C\u6B63\u5728\u91CD\u8BD5\u3002", "Could not check pairing status. Retrying."],
  weixinQrFailed: ["\u4E8C\u7EF4\u7801\u52A0\u8F7D\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u83B7\u53D6\u3002", "Could not load the QR code. Try again."],
  weixinScan: ["\u8BF7\u7528\u5FAE\u4FE1\u626B\u63CF\u4E8C\u7EF4\u7801\u5E76\u786E\u8BA4\u3002", "Scan the QR code in WeChat and confirm."],
  weixinScanned: ["\u5DF2\u626B\u7801\uFF0C\u8BF7\u5728\u5FAE\u4FE1\u4E2D\u786E\u8BA4\u3002", "Code scanned. Confirm in WeChat."],
  weixinCode: ["\u8F93\u5165\u5FAE\u4FE1\u663E\u793A\u7684\u9A8C\u8BC1\u7801", "Enter the verification code shown in WeChat"],
  weixinExpired: ["\u5F53\u524D\u4E8C\u7EF4\u7801\u5DF2\u5931\u6548\uFF0C\u8BF7\u5173\u95ED\u540E\u91CD\u65B0\u7ED1\u5B9A\u3002", "The QR code expired. Close and start binding again."],
  weixinActivate: ["\u8BFB\u53D6\u6FC0\u6D3B\u6D88\u606F", "Read activation message"],
  weixinActivateHint: ["\u8BF7\u5148\u4ECE\u7ED1\u5B9A\u7684\u5FAE\u4FE1\u8D26\u53F7\u7ED9\u673A\u5668\u4EBA\u53D1\u9001\u4E00\u6761\u6D88\u606F\uFF0C\u7136\u540E\u70B9\u51FB\u8BFB\u53D6\u6FC0\u6D3B\u6D88\u606F\u3002", "Send the bot a message from the bound WeChat account, then read the activation message."],
  weixinNoMessage: ["\u8FD8\u6CA1\u6709\u6536\u5230\u6FC0\u6D3B\u6D88\u606F\uFF0C\u53EF\u91CD\u8BD5\u3002", "No activation message yet. You can retry."],
  weixinReady: ["\u5FAE\u4FE1\u5DF2\u6FC0\u6D3B", "WeChat conversation is active"],
  qqBind: ["\u7ED1\u5B9A QQ \u76EE\u6807", "Pair QQ recipient"],
  qqHint: ["\u628A\u6B64\u914D\u5BF9\u7801\u79C1\u53D1\u7ED9\u673A\u5668\u4EBA\uFF0C\u6216\u5728\u7FA4\u91CC @ \u673A\u5668\u4EBA\u5E76\u53D1\u9001\u6B64\u914D\u5BF9\u7801\u3002", "DM this code to the bot, or mention the bot with the code in a group."],
  qqLimit: ["QQ \u53EF\u80FD\u62D2\u7EDD\u6CA1\u6709\u8FD1\u671F\u4E92\u52A8\u6216\u8D85\u989D\u7684\u4E3B\u52A8\u6D88\u606F\u3002", "QQ may reject proactive messages without recent interaction or when a limit is reached."],
  pairing: ["\u6B63\u5728\u7B49\u5F85\u914D\u5BF9\u6D88\u606F\u2026", "Waiting for the pairing message\u2026"],
  loading: ["\u8BF7\u6C42\u4E2D\u2026", "Working\u2026"],
  ready: ["\u53EF\u53D1\u9001", "Ready"],
  setup: ["\u5F85\u7ED1\u5B9A\u6216\u6FC0\u6D3B", "Pairing or activation required"],
  timeout: ["\u6E20\u9053\u8BF7\u6C42\u8D85\u65F6", "Channel request timed out"],
  network_error: ["\u65E0\u6CD5\u8FDE\u63A5\u6E20\u9053", "Could not connect to channel"],
  provider_rejected: ["\u6E20\u9053\u62D2\u7EDD\u4E86\u8BF7\u6C42\uFF0C\u8BF7\u68C0\u67E5\u914D\u7F6E\u6216\u63A5\u6536\u8303\u56F4", "Provider rejected the request. Check the configuration and recipient."],
  qq_proactive_denied: ["QQ \u62D2\u7EDD\u4E3B\u52A8\u6D88\u606F\uFF0C\u8BF7\u5148\u4E0E\u673A\u5668\u4EBA\u4E92\u52A8\u5E76\u68C0\u67E5\u6388\u6743", "QQ rejected the proactive message. Interact with the bot and check its permissions."],
  weixin_delivery_unconfirmed: ["\u5FAE\u4FE1\u672A\u8FD4\u56DE\u6D88\u606F\u7F16\u53F7\uFF0C\u624B\u673A\u7AEF\u6536\u4EF6\u672A\u786E\u8BA4", "WeChat returned no message ID. Receipt on the phone is unconfirmed."],
  qq_pairing_timeout: ["\u914D\u5BF9\u8D85\u65F6\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210\u914D\u5BF9\u7801", "Pairing timed out. Generate a new code."]
};
var typeNames = {
  "feishu-bot": "Feishu App",
  "weixin-ilink": "\u5FAE\u4FE1 iLink",
  "qq-bot": "QQ Bot",
  wxpusher: "WxPusher",
  pushplus: "PushPlus",
  serverchan: "Server\u9171\xB3",
  "wecom-app": "WeCom",
  "qq-onebot": "OneBot v11",
  "feishu-webhook": "Feishu",
  "generic-webhook": "Webhook"
};
var fields = {
  "feishu-bot": ["appId", "appSecret", "target"],
  "weixin-ilink": [],
  "qq-bot": ["appId", "appSecret", "openid", "targetType"],
  wxpusher: ["token", "target"],
  pushplus: ["token", "target"],
  serverchan: ["token"],
  "wecom-app": ["corpId", "agentId", "token", "target", "url"],
  "qq-onebot": ["url", "token", "target", "targetType", "signingSecret"],
  "feishu-webhook": ["url", "token"],
  "generic-webhook": ["url", "token"]
};
var secretFields = /* @__PURE__ */ new Set(["token", "appSecret", "url", "signingSecret"]);
var escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
var optionsByPlatform = {
  weixin: ["weixin-ilink"],
  feishu: ["feishu-bot"],
  qq: ["qq-bot", "qq-onebot"],
  webhook: ["wxpusher", "pushplus", "serverchan", "wecom-app", "feishu-webhook", "generic-webhook"]
};
function mountProvider(container, sdk, platform, feishuHook = false) {
  const app = platform === "feishu";
  const typeOptions = feishuHook ? ["feishu-webhook"] : optionsByPlatform[platform];
  let data, message = "", messageError = false;
  const t = (key2) => copy[key2]?.[sdk.locale === "en" ? 1 : 0] ?? key2;
  const typeTitle = (type) => type === "weixin-ilink" && sdk.locale === "en" ? "WeChat iLink" : typeNames[type];
  const call = (path, method = "GET", body, signal) => sdk.apiResponse(platform + "/" + path, { method, body }, signal).then((response) => response.json());
  const notice = (key2, error = false) => {
    message = key2;
    messageError = error;
  };
  const button = (text, attributes = "", variant = "lm-btn-sm") => `<button type="button" class="lm-btn ${variant}" ${attributes}>${escape(t(text))}</button>`;
  const fieldName = (key2) => app ? { appId: "App ID", appSecret: "App Secret", target: t("feishuTarget") }[key2] ?? t(key2) : t(key2);
  const labelInput = (key2, html) => `<label class="lm-field"><span class="lm-label">${escape(fieldName(key2))}</span>${html}</label>`;
  function history(item) {
    if (!item.recentOutbound?.length) return "";
    return `<details class="lm-help"><summary>${escape(t("history"))} (${item.recentOutbound.length})</summary>
      ${item.recentOutbound.map((row) => {
      const age = row.contextAgeSeconds;
      const context = item.type !== "weixin-ilink" ? "" : Number.isSafeInteger(age) ? t("age") + " " + Math.floor(age / 3600) + "h " + Math.floor(age % 3600 / 60) + "m" : t("unknownAge");
      const fields2 = [
        new Date(row.at).toLocaleString(sdk.locale),
        t(row.kind),
        t(row.ok ? "accepted" : "failed"),
        row.error,
        row.latencyMs + " ms",
        context,
        "#" + row.deliveryId.slice(0, 8)
      ];
      return `<p>${escape(fields2.filter(Boolean).join(" \xB7 "))}</p>`;
    }).join("")}</details>`;
  }
  function refresh() {
    return call("settings").then((result) => {
      data = result;
      if (feishuHook) data.channels = result.channels.filter((item) => item.type === "feishu-webhook");
      render();
    });
  }
  function report(error) {
    if (sdk.signal.aborted) return;
    notice(error?.message ?? "failed", true);
    render();
  }
  function setDialog(title, body, footer = "") {
    const current = container.querySelector("dialog");
    current?.close();
    current?.remove();
    const dialog = document.createElement("dialog");
    dialog.className = "lm-dialog";
    dialog.setAttribute("aria-label", t(title));
    dialog.innerHTML = `<header class="lm-dialog-head"><h2>${escape(t(title))}</h2>
      <button type="button" class="lm-btn lm-btn-sm lm-btn-ghost lm-dialog-close" data-close aria-label="${escape(t("close"))}">\xD7</button>
      </header><div class="lm-dialog-body">${body}<p role="status" data-feedback hidden></p></div>
      ${footer ? `<footer class="lm-dialog-foot">${footer}</footer>` : ""}`;
    container.append(dialog);
    const controller = new AbortController();
    dialog.addEventListener("close", () => {
      controller.abort();
      dialog.remove();
    }, { once: true });
    dialog.querySelector("[data-close]").onclick = () => dialog.close();
    dialog.showModal();
    const feedback = (value, error = false) => {
      if (controller.signal.aborted) return;
      const node = dialog.querySelector("[data-feedback]");
      node.textContent = value ? t(value) : "";
      node.hidden = !value;
      node.className = error ? "lm-banner is-error" : "lm-help";
    };
    return { dialog, signal: controller.signal, feedback };
  }
  function editChannel(existing) {
    const { dialog, signal, feedback } = setDialog(existing ? "edit" : "add", `<form id="ntf-editor" class="ntf-fields">
      ${labelInput("name", `<input class="lm-input" name="name" maxlength="80" required value="${escape(existing?.name)}">`)}
      ${labelInput("type", `<select class="lm-select" aria-label="${escape(t("type"))}" name="type" ${existing ? "disabled" : ""}>${typeOptions.map((type) => `<option value="${type}" ${type === existing?.type ? "selected" : ""}>${escape(typeTitle(type))}</option>`).join("")}</select>`)}
      <div data-fields class="ntf-fields"></div>
      <div class="lm-check-row">
      <label class="lm-switch"><input type="checkbox" role="switch" class="lm-toggle" name="enabled" ${existing?.enabled !== false ? "checked" : ""}> ${escape(t("enabled"))}</label>${platform !== "webhook" ? `<label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="receive" ${existing?.receive ?? (app || platform === "weixin") ? "checked" : ""}> ${escape(t("receive"))}</label>` : ""}
      </div>
      </form>`, `<button class="lm-btn lm-btn-primary" form="ntf-editor">${escape(t("save"))}</button>`);
    const form = dialog.querySelector("form"), select = form.elements.type;
    const renderFields = () => {
      dialog.querySelector("[data-fields]").innerHTML = fields[select.value].map((key2) => {
        if (key2 === "targetType") return labelInput(key2, `<select class="lm-select" name="${key2}"><option value="user">${escape(t("user"))}</option><option value="group" ${existing?.config[key2] === "group" ? "selected" : ""}>${escape(t("group"))}</option></select>`);
        const secret = secretFields.has(key2);
        return labelInput(key2, `<input class="lm-input" autocomplete="off" name="${key2}" ${app && (key2 === "appId" || key2 === "appSecret" && !existing) ? "required" : ""} ${app && key2 === "appId" && existing ? "readonly" : ""} type="${secret ? "password" : "text"}" placeholder="${secret && existing?.stored.includes(key2) ? escape(t("unchanged")) : ""}" value="${secret ? "" : escape(existing?.config[key2])}">`);
      }).join("") + (app ? `<p class="lm-help">${escape(t("feishuHint"))}</p>` : "") + (select.value === "qq-bot" ? `<p class="lm-help">${escape(t("qqLimit"))}</p>` : "");
    };
    select.onchange = renderFields;
    renderFields();
    form.onsubmit = async (event) => {
      event.preventDefault();
      const submit = dialog.querySelector("[form=ntf-editor]");
      submit.disabled = true;
      try {
        const type = select.value;
        const config = Object.fromEntries(fields[type].flatMap((key2) => {
          const value = form.elements[key2].value.trim();
          return secretFields.has(key2) && !value ? [] : [[key2, value]];
        }));
        await call(
          existing ? "channels/" + existing.id : "channels",
          existing ? "PUT" : "POST",
          { name: form.elements.name.value, enabled: form.elements.enabled.checked, receive: form.elements.receive?.checked, type, config },
          signal
        );
        dialog.close();
        notice("saved");
        await refresh();
      } catch (error) {
        feedback(error.message, true);
      } finally {
        submit.disabled = false;
      }
    };
  }
  function bindWeixin(id) {
    const { dialog, signal, feedback } = setDialog(
      "weixinBind",
      `<p>${escape(t("weixinScan"))}</p>
      <div data-qr class="ntf-qr"></div><form hidden data-code>
      ${labelInput("weixinCode", '<input class="lm-input" name="code" inputmode="numeric" maxlength="8" required>')}
      <button class="lm-btn lm-btn-primary">${escape(t("save"))}</button></form>`,
      button("weixinRetry", "data-retry")
    );
    const retry = dialog.querySelector("[data-retry]");
    const qr = dialog.querySelector("[data-qr]");
    const form = dialog.querySelector("[data-code]");
    let attempt;
    async function loadQr() {
      attempt?.abort();
      const controller = new AbortController();
      attempt = controller;
      const pairingSignal = AbortSignal.any([signal, controller.signal]);
      form.hidden = true;
      retry.disabled = true;
      qr.replaceChildren();
      feedback("loading");
      try {
        const response = await call(`weixin/${id}/qr`, "POST", {}, pairingSignal);
        if (typeof response.qr !== "string" || !response.qr.trim()) throw new Error("weixinQrFailed");
        const canvas = document.createElement("canvas");
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", t("weixinQr"));
        const modules = import_qrcode.default.create(response.qr, { errorCorrectionLevel: "M" }).modules.size;
        const scale = Math.max(1, Math.floor(264 / (modules + 8)));
        await import_qrcode.default.toCanvas(canvas, response.qr, {
          scale,
          margin: 4,
          errorCorrectionLevel: "M",
          color: { dark: "#000000", light: "#ffffff" }
        });
        if (pairingSignal.aborted) return;
        qr.replaceChildren(canvas);
        feedback("");
        retry.disabled = false;
        let code;
        while (!pairingSignal.aborted) {
          let result;
          try {
            result = await call(`weixin/${id}/status`, "POST", code ? { code } : {}, pairingSignal);
          } catch (error) {
            if (pairingSignal.aborted) return;
            if (!["network_error", "timeout", "Failed to fetch"].includes(error.message)) throw error;
            feedback("weixinPollFailed", true);
            await new Promise((resolve) => setTimeout(resolve, 1400));
            continue;
          }
          feedback("");
          code = void 0;
          if (result.status === "confirmed") {
            dialog.close();
            await refresh();
            if (!sdk.signal.aborted) activateWeixin(id);
            return;
          }
          if (["expired", "verify_code_blocked", "binded_redirect"].includes(result.status)) {
            throw new Error("weixinExpired");
          }
          if (["need_verifycode", "confirmed_but_need_verifycode"].includes(result.status)) {
            form.hidden = false;
            code = await new Promise((resolve) => {
              const abort = () => resolve(void 0);
              form.onsubmit = (event) => {
                event.preventDefault();
                pairingSignal.removeEventListener("abort", abort);
                resolve(form.elements.code.value);
              };
              pairingSignal.addEventListener("abort", abort, { once: true });
            });
            if (pairingSignal.aborted) return;
            form.hidden = true;
          }
          if (result.status === "scaned") feedback("weixinScanned");
          if (!pairingSignal.aborted) await new Promise((resolve) => setTimeout(resolve, 800));
        }
      } catch (error) {
        if (pairingSignal.aborted) return;
        qr.replaceChildren();
        const problem = error?.message;
        feedback(copy[problem] ? problem : "weixinQrFailed", true);
      } finally {
        if (attempt === controller) retry.disabled = false;
      }
    }
    retry.onclick = () => void loadQr();
    void loadQr();
  }
  function activateWeixin(id) {
    const { dialog, signal, feedback } = setDialog("weixinActivate", `<p>${escape(t("weixinActivateHint"))}</p>`, button("weixinActivate", "data-activate", "lm-btn-primary"));
    const retry = dialog.querySelector("[data-activate]");
    retry.onclick = async () => {
      retry.disabled = true;
      feedback("loading");
      try {
        const response = await call(`weixin/${id}/activate`, "POST", {}, signal);
        if (response.ready) {
          dialog.close();
          notice("weixinReady");
          await refresh();
        } else feedback("weixinNoMessage");
      } catch (error) {
        feedback(error.message, true);
      } finally {
        retry.disabled = false;
      }
    };
  }
  async function pairFeishu(id) {
    const { dialog, signal, feedback } = setDialog(
      "feishuPair",
      `<p>${escape(t("feishuPairHint"))}</p><strong class="ntf-pair-code" data-code></strong>`
    );
    try {
      const result = await call("channels/" + id + "/pair", "POST", {}, signal);
      dialog.addEventListener("close", () => {
        void call("channels/" + id + "/pair/" + result.challengeId, "DELETE").catch(() => {
        });
      }, { once: true });
      dialog.querySelector("[data-code]").textContent = result.code;
      const until = Date.now() + 9e4;
      while (!signal.aborted && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 2e3));
        if (signal.aborted) return;
        const current = await call("settings", "GET", void 0, signal);
        if (current.channels.some((item) => item.id === id && item.ready)) {
          dialog.close();
          notice("saved");
          await refresh();
          return;
        }
      }
      dialog.querySelector("[data-code]").textContent = "";
      feedback("feishuExpired", true);
    } catch (error) {
      feedback(error.message, true);
    }
  }
  async function bindQq(id) {
    const { dialog, signal, feedback } = setDialog(
      "qqBind",
      `<p>${escape(t("qqHint"))}</p><strong data-code class="ntf-pair-code"></strong><p>${escape(t("qqLimit"))}</p>`
    );
    try {
      const result = await call(`qq/${id}/challenge`, "POST", {}, signal);
      dialog.querySelector("[data-code]").textContent = result.code;
      feedback("pairing");
      await call(`qq/${id}/bind`, "POST", {}, signal);
      dialog.close();
      notice("saved");
      await refresh();
    } catch (error) {
      feedback(error.message, true);
    }
  }
  function confirmChannel(action, prompt, name, submit) {
    const { dialog, signal, feedback } = setDialog(
      action,
      `<p>${escape(t(prompt))}</p><strong>${escape(name)}</strong>`,
      button("cancel", "data-cancel autofocus") + button(action, "data-confirm", "lm-btn-destructive")
    );
    dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
    const confirm = dialog.querySelector("[data-confirm]");
    confirm.onclick = async () => {
      confirm.disabled = true;
      try {
        await submit(signal);
        dialog.close();
        notice("saved");
        await refresh();
      } catch (error) {
        feedback(error.message, true);
      } finally {
        confirm.disabled = false;
      }
    };
  }
  function render() {
    if (sdk.signal.aborted) return;
    const section = container.querySelector(".loom-notify") ?? container.appendChild(document.createElement("section"));
    section.className = "loom-notify lm-page";
    const state = message ? `<p role="status" class="lm-banner ${messageError ? "is-error" : "is-info"}">${escape(t(message))}</p>` : "";
    if (!data) {
      section.innerHTML = `${state || `<p>${escape(t("loading"))}</p>`}`;
      return;
    }
    patch(section, `${state}<section class="lm-card"><header class="lm-card-head"><h2>${escape(t(feishuHook ? "feishuWebhook" : platform + "Title"))}</h2>${button("add", "data-add", "lm-btn-primary")}</header>
      ${app || feishuHook ? `<p class="lm-help">${escape(t(app ? "feishuHelp" : "feishuPush"))}</p>` : ""}
      ${data.channels.map((item) => `<article class="lm-row lm-setting-row" data-key="${escape(item.id)}" data-id="${escape(item.id)}">
        <div class="lm-row-main"><strong>${escape(item.name)}</strong>
          <p class="lm-help">${escape(typeTitle(item.type))}
          <span class="lm-badge ${item.enabled && item.ready ? "is-ok" : ""}">${escape(t(item.enabled ? item.ready ? "ready" : "setup" : "disabled"))}</span>
          ${platform !== "webhook" ? " \xB7 " + escape(t(!item.receive ? "receiveOff" : item.connection === "ready" || item.type === "qq-onebot" ? "listening" : "waitingReceive")) : ""}</p>
          ${item.receiveError ? `<p class="lm-help">${escape(t(item.receiveError))}</p>` : ""}
          <details class="ntf-diagnostics"><summary>${sdk.locale === "en" ? "Connection diagnostics" : "\u8FDE\u63A5\u8BCA\u65AD"}</summary>
          ${item.polling?.lastSuccess ? `<p class="lm-help">${escape(t("lastPoll"))} \xB7 ${escape(new Date(item.polling.lastSuccess).toLocaleString(sdk.locale))}</p>` : ""}
          ${item.polling?.failures ? `<p class="lm-help">${escape(t("pollFailures"))} \xB7 ${escape(item.polling.failures)}${item.polling.lastFailure?.providerCode !== void 0 ? " \xB7 " + escape(item.polling.lastFailure.providerCode) : ""}</p>` : ""}
          ${item.endpoint ? `<p class="lm-help">${escape(t("onebotHint"))}</p><code>${escape(location.origin + item.endpoint)}</code>` : ""}
          ${item.lastInbound?.at ? `<p class="lm-help">${escape(t("inbound"))} \xB7 ${escape(new Date(item.lastInbound.at).toLocaleString(sdk.locale))}</p>` : ""}
          ${item.lastOutbound?.at ? `<p class="lm-help">${escape(t("outbound"))} \xB7 ${escape(new Date(item.lastOutbound.at).toLocaleString(sdk.locale))} \xB7 ${escape(t(item.lastOutbound.ok ? "accepted" : item.lastOutbound.error || "failed"))}</p>` : ""}
          ${history(item)}
          ${[["ticket", "typingTicket"], ["start", "typingStart"], ["stop", "typingStop"]].map(([phase, caption]) => {
      const info = item.lastTyping?.[phase];
      return info?.at ? `<p class="lm-help">${escape(t(caption))} \xB7 ${escape(new Date(info.at).toLocaleString(sdk.locale))} \xB7 ${escape(t(info.ok ? "accepted" : info.error || "failed"))}</p>` : "";
    }).join("")}</details>
        </div>
        <div class="lm-actions">
          ${platform !== "webhook" ? `<label class="lm-switch"><input type="checkbox" role="switch" class="lm-toggle" data-receive ${item.receive ? "checked" : ""}> ${escape(t("receive"))}</label>` : ""}
          ${item.type === "weixin-ilink" ? button(item.bound ? "weixinRebind" : "weixinBind", "data-weixin") : ""}
          ${item.type === "weixin-ilink" && item.bound ? button("weixinActivate", "data-activate") + button("unbind", "data-unbind") : ""}
          ${app && !item.ready && item.receive && item.enabled ? button("feishuPair", "data-feishu") : ""}
          ${item.type === "qq-bot" ? button("qqBind", "data-qq") : ""}
          ${button("test", `data-test ${!item.enabled || !item.ready ? "disabled" : ""}`)}
          ${button("edit", "data-edit")}${button("remove", "data-remove")}
        </div>
      </article>`).join("") || `<p class="lm-empty">${escape(t("noChannels"))}</p>`}</section>`);
    section.querySelector("[data-add]").onclick = () => editChannel();
    for (const row of section.querySelectorAll("[data-id]")) {
      const item = data.channels.find((channel) => channel.id === row.dataset.id);
      const receive = row.querySelector("[data-receive]");
      if (receive) receive.onchange = async () => {
        receive.disabled = true;
        try {
          await call("channels/" + item.id + "/receive", "PATCH", { receive: receive.checked });
          await refresh();
        } catch (failure) {
          receive.checked = item.receive;
          report(failure);
        } finally {
          receive.disabled = false;
        }
      };
      for (const [selector, handler] of Object.entries({
        "[data-edit]": () => editChannel(item),
        "[data-weixin]": () => bindWeixin(item.id),
        "[data-activate]": () => activateWeixin(item.id),
        "[data-feishu]": () => pairFeishu(item.id),
        "[data-qq]": () => bindQq(item.id),
        "[data-test]": async (button2) => {
          button2.disabled = true;
          button2.textContent = t("loading");
          const result = await call(`channels/${item.id}/test`, "POST", {});
          notice(result.ok ? "accepted" : result.error ?? "failed", !result.ok);
          await refresh();
        },
        "[data-unbind]": () => confirmChannel("unbind", "unbindConfirm", item.name, async (signal) => {
          await call(`weixin/${item.id}/unbind`, "POST", {}, signal);
        }),
        "[data-remove]": () => confirmChannel("remove", "removeConfirm", item.name, async (signal) => {
          await call("channels/" + item.id, "DELETE", void 0, signal);
        })
      })) {
        const action = row.querySelector(selector);
        if (action) action.onclick = () => Promise.resolve().then(() => handler(action)).catch(report);
      }
    }
  }
  const stop = sdk.onLocaleChange(render);
  const timer = setInterval(() => {
    if (!document.hidden && !container.contains(document.activeElement) && !container.querySelector("details[open]")) void refresh().catch(report);
  }, 1e4);
  render();
  void refresh().catch(report);
  return () => {
    clearInterval(timer);
    stop();
    container.querySelector("dialog")?.close();
    container.replaceChildren();
  };
}
function mount(container, sdk) {
  usePluginStyles(container, sdk, "channels", import.meta.url);
  const tabs = document.createElement("div");
  tabs.className = "lm-tabs";
  tabs.setAttribute("role", "group");
  const panel = document.createElement("div");
  const page = document.createElement("section");
  page.className = "lm-page";
  const header = document.createElement("header"), title = document.createElement("h1"), subtitle = document.createElement("p");
  title.className = "lm-title";
  subtitle.className = "lm-subtitle";
  header.className = "lm-page-head";
  if (!sdk.embedded) header.append(title);
  header.append(subtitle);
  page.append(header, tabs, panel);
  container.replaceChildren(page);
  let platform, dispose, controller;
  function show(next) {
    const language = sdk.locale === "en" ? 1 : 0;
    title.textContent = copy.mainTitle[language];
    subtitle.textContent = copy.multiPurpose[language];
    if (next !== platform) {
      controller?.abort();
      dispose?.();
      controller = new AbortController();
      platform = next;
      const scoped = { ...sdk, get locale() {
        return sdk.locale;
      }, signal: AbortSignal.any([sdk.signal, controller.signal]) };
      if (platform === "feishu") {
        const bot = document.createElement("div"), hook = document.createElement("div");
        panel.className = "lm-page";
        panel.replaceChildren(bot, hook);
        const stopBot = mountProvider(bot, scoped, platform);
        const stopHook = mountProvider(hook, scoped, "webhook", true);
        dispose = () => {
          stopBot();
          stopHook();
          panel.replaceChildren();
          panel.className = "";
        };
      } else dispose = mountProvider(panel, scoped, platform);
    }
    tabs.replaceChildren(...Object.entries({ weixin: sdk.locale === "en" ? "WeChat" : "\u5FAE\u4FE1", qq: "QQ", feishu: sdk.locale === "en" ? "Feishu" : "\u98DE\u4E66", webhook: "Webhook" }).map(([kind, label]) => {
      const button = document.createElement("button");
      button.className = "lm-tab";
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-pressed", String(kind === platform));
      button.classList.toggle("active", kind === platform);
      button.onclick = () => show(kind);
      return button;
    }));
  }
  const stop = sdk.onLocaleChange(() => show(platform));
  show("weixin");
  return () => {
    stop();
    controller.abort();
    dispose?.();
    container.replaceChildren();
  };
}
export {
  mount
};
