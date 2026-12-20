/*
 * zip.js — 零依賴、純 JavaScript 的 ZIP 打包器（store 方法，不壓縮）
 * 支援 UTF-8 檔名（general purpose bit 11）、正確的 CRC32、Blob／Uint8Array／字串內容。
 * 可在瀏覽器（window.SimpleZip）與 Node.js（module.exports）使用。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimpleZip = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  var encoder = new TextEncoder();

  function toBytes(data) {
    if (data == null) return Promise.resolve(new Uint8Array(0));
    if (typeof data === 'string') return Promise.resolve(encoder.encode(data));
    if (data instanceof Uint8Array) return Promise.resolve(data);
    if (data instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(data));
    if (ArrayBuffer.isView(data)) return Promise.resolve(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      return data.arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
    }
    return Promise.reject(new Error('不支援的檔案內容型別'));
  }

  function dosDateTime(d) {
    d = d || new Date();
    var year = Math.max(1980, d.getFullYear());
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    var date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time: time & 0xFFFF, date: date & 0xFFFF };
  }

  function Writer() { this.parts = []; this.length = 0; }
  Writer.prototype.push = function (u8) { this.parts.push(u8); this.length += u8.length; };
  Writer.prototype.u16 = function (v) { this.push(new Uint8Array([v & 0xFF, (v >>> 8) & 0xFF])); };
  Writer.prototype.u32 = function (v) { this.push(new Uint8Array([v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF])); };
  Writer.prototype.concat = function () {
    var out = new Uint8Array(this.length), off = 0;
    for (var i = 0; i < this.parts.length; i++) { out.set(this.parts[i], off); off += this.parts[i].length; }
    return out;
  };

  /**
   * 建立 ZIP
   * @param {Array<{name:string, data:any, date?:Date}>} files
   * @returns {Promise<Uint8Array>}
   */
  function createZipBytes(files) {
    return Promise.all(files.map(function (f) { return toBytes(f.data); })).then(function (contents) {
      var local = new Writer();
      var central = new Writer();
      var entries = [];

      files.forEach(function (f, i) {
        var nameBytes = encoder.encode(String(f.name).replace(/\\/g, '/'));
        var data = contents[i];
        var crc = crc32(data);
        var dt = dosDateTime(f.date);
        var offset = local.length;
        var flags = 0x0800; // UTF-8 檔名

        // Local file header
        local.u32(0x04034b50);
        local.u16(20);          // version needed
        local.u16(flags);
        local.u16(0);           // store
        local.u16(dt.time);
        local.u16(dt.date);
        local.u32(crc);
        local.u32(data.length);
        local.u32(data.length);
        local.u16(nameBytes.length);
        local.u16(0);           // extra length
        local.push(nameBytes);
        local.push(data);

        entries.push({ nameBytes: nameBytes, crc: crc, size: data.length, offset: offset, dt: dt, flags: flags });
      });

      var centralStart = local.length;
      entries.forEach(function (e) {
        central.u32(0x02014b50);
        central.u16(20);        // version made by
        central.u16(20);        // version needed
        central.u16(e.flags);
        central.u16(0);
        central.u16(e.dt.time);
        central.u16(e.dt.date);
        central.u32(e.crc);
        central.u32(e.size);
        central.u32(e.size);
        central.u16(e.nameBytes.length);
        central.u16(0);         // extra
        central.u16(0);         // comment
        central.u16(0);         // disk
        central.u16(0);         // internal attrs
        central.u32(0);         // external attrs
        central.u32(e.offset);
        central.push(e.nameBytes);
      });

      var centralBytes = central.concat();
      var end = new Writer();
      end.u32(0x06054b50);
      end.u16(0);
      end.u16(0);
      end.u16(entries.length);
      end.u16(entries.length);
      end.u32(centralBytes.length);
      end.u32(centralStart);
      end.u16(0);

      var out = new Writer();
      out.push(local.concat());
      out.push(centralBytes);
      out.push(end.concat());
      return out.concat();
    });
  }

  function createZipBlob(files) {
    return createZipBytes(files).then(function (bytes) {
      return new Blob([bytes], { type: 'application/zip' });
    });
  }

  return { crc32: crc32, createZipBytes: createZipBytes, createZipBlob: createZipBlob };
});
