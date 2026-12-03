// Quản lý file phương pháp thi công: tối đa 5 file, lưu trong bim tc/data/phuong_phap.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { METHODS_DIR, METHODS_FILE } from './config.js';

export const MAX_METHODS = 5;
export const METHOD_EXTENSIONS = ['.txt', '.md', '.csv', '.doc', '.docx', '.pdf', '.xls', '.xlsx'];
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv']);

function writeMethods(list, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8');
}

/** Danh sách phương pháp đã lưu (bỏ mục thiếu file). */
export function listMethods(file = METHODS_FILE, dir = METHODS_DIR) {
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(list)) return [];
    return list.filter((item) => item?.file && fs.existsSync(path.join(dir, path.basename(item.file))));
  } catch {
    return [];
  }
}

/** Thêm file phương pháp; ném lỗi nếu vượt quá 5 file. */
export function addMethods(metas, file = METHODS_FILE, dir = METHODS_DIR) {
  const list = listMethods(file, dir);
  if (list.length + metas.length > MAX_METHODS) {
    throw new Error(`Chỉ cho phép tối đa ${MAX_METHODS} file phương pháp thi công.`);
  }
  const uploadedAt = new Date().toISOString();
  const added = metas.map((meta) => ({
    file: path.basename(meta.file),
    name: meta.name || meta.file,
    size: Number(meta.size) || 0,
    uploadedAt,
  }));
  const next = [...list, ...added];
  writeMethods(next, file);
  return { methods: next, added: added.length };
}

/** Xóa một file phương pháp theo tên file đã lưu. */
export function removeMethod(storedFile, file = METHODS_FILE, dir = METHODS_DIR) {
  const safe = path.basename(String(storedFile || ''));
  const list = listMethods(file, dir);
  const next = list.filter((item) => item.file !== safe);
  if (next.length === list.length) return false;
  writeMethods(next, file);
  fs.rmSync(path.join(dir, safe), { force: true });
  return true;
}

/** Tìm và giải nén một entry trong file ZIP (dùng cho .docx). */
export function extractZipEntry(buffer, entryName, maxOutputLength = 32 * 1024 * 1024) {
  const EOCD = 0x06054b50;
  let eocd = -1;
  const min = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) return null;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);

    if (name === entryName) {
      if (buffer.readUInt32LE(localOffset) !== 0x04034b50) return null;
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const data = buffer.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength });
      return null;
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/** Chuyển XML của Word thành văn bản thuần. */
function docxXmlToText(xml) {
  return xml
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Trích nội dung văn bản từ buffer .docx. */
export function readDocxText(buffer, limit = 4000) {
  try {
    const xml = extractZipEntry(buffer, 'word/document.xml');
    if (!xml) return '';
    return docxXmlToText(xml.toString('utf8')).slice(0, limit);
  } catch {
    return '';
  }
}

/** Đọc nội dung file (.txt/.md/.csv/.docx) để đưa vào thuyết minh. */
export function readMethodText(meta, dir = METHODS_DIR, limit = 4000) {
  const safe = path.basename(String(meta?.file || ''));
  const ext = path.extname(safe).toLowerCase();
  if (!TEXT_EXTENSIONS.has(ext) && ext !== '.docx') return '';
  try {
    const buffer = fs.readFileSync(path.join(dir, safe));
    if (ext === '.docx') return readDocxText(buffer, limit);
    return buffer.toString('utf8').replace(/\u0000/g, '').slice(0, limit);
  } catch {
    return '';
  }
}

/** Kích thước file dạng KB để hiển thị. */
export function formatSizeKb(size) {
  return `${Math.max(1, Math.round((Number(size) || 0) / 1024))} KB`;
}
