// Đọc file tiến độ CSV/Excel và gắn công tác với cấu kiện IFC theo tầng + IfcClass.
import path from 'node:path';
import XLSX from 'xlsx';
import { addWorkdays, daysBetween, parseIsoDate, toIsoDate, workdaysInclusive } from '../client/src/core/schedule.js';

export const SCHEDULE_IMPORT_EXTENSIONS = ['.csv', '.xlsx', '.xls', '.xml', '.xer'];

const FIELD_ALIASES = {
  id: ['id', 'ma', 'matask', 'taskid', 'stt', 'code', 'mahieu'],
  name: ['name', 'ten', 'tencongtac', 'taskname', 'congtac', 'activity', 'description', 'noidung'],
  start: ['start', 'startdate', 'batdau', 'ngaybatdau', 'tungay', 'tgbatdau', 'begin'],
  end: ['end', 'finish', 'finishdate', 'ketthuc', 'ngayketthuc', 'denngay', 'tgketthuc'],
  duration: ['duration', 'durationdays', 'songay', 'thoiluong', 'thoigian'],
  storey: ['ifcstorey', 'storey', 'tang', 'caodo', 'level', 'floor'],
  ifcClass: ['ifcclass', 'class', 'ifctype', 'loai', 'loaicaukien', 'type'],
  elementIDs: ['elementids', 'elementid', 'expressid', 'expressids', 'idcaukien', 'caukien'],
  progress: ['progress', 'percent', 'phantram', 'tyle', 'tile', 'tiendo', 'tilethuchien', 'hoanthanh', 'actualprogress'],
  status: ['status', 'trangthai', 'tinhtrang'],
  quantity: ['quantity', 'khoiluong', 'volume', 'area', 'soluong'],
  unit: ['unit', 'dvt', 'donvi'],
  workers: ['workers', 'labor', 'nhancong', 'sonhancong', 'congnhan', 'laodong', 'songuoi'],
  predecessors: ['predecessors', 'predecessor', 'phuthuoc', 'congtactruoc'],
};

function normalizeKey(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

const NORMALIZED_ALIASES = Object.fromEntries(
  Object.entries(FIELD_ALIASES).map(([field, aliases]) => [field, aliases.map(normalizeKey)])
);

const IFC_LABELS = {
  mong: 'IFCFOOTING',
  footing: 'IFCFOOTING',
  cot: 'IFCCOLUMN',
  column: 'IFCCOLUMN',
  dam: 'IFCBEAM',
  beam: 'IFCBEAM',
  san: 'IFCSLAB',
  slab: 'IFCSLAB',
  tuong: 'IFCWALL',
  wall: 'IFCWALL',
  cauthang: 'IFCSTAIR',
  stair: 'IFCSTAIR',
  mai: 'IFCROOF',
  roof: 'IFCROOF',
  vachkinh: 'IFCCURTAINWALL',
  curtainwall: 'IFCCURTAINWALL',
  cuadi: 'IFCDOOR',
  door: 'IFCDOOR',
  cuaso: 'IFCWINDOW',
  window: 'IFCWINDOW',
  lancan: 'IFCRAILING',
  railing: 'IFCRAILING',
  ban: 'IFCPLATE',
  plate: 'IFCPLATE',
  thanh: 'IFCMEMBER',
  member: 'IFCMEMBER',
  caukienkhac: 'IFCBUILDINGELEMENTPROXY',
  proxy: 'IFCBUILDINGELEMENTPROXY',
  lomo: 'IFCOPENINGELEMENT',
  opening: 'IFCOPENINGELEMENT',
};

function makeIsoDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Chuẩn hóa IfcClass: IfcSlab, IFC Slab, Sàn, Beam... -> IFCSLAB, IFCCOLUMN... */
export function normalizeIfcClass(value) {
  const key = normalizeKey(value).toUpperCase();
  if (!key) return '';
  if (key.startsWith('IFC')) return key;
  return IFC_LABELS[key.toLowerCase()] || `IFC${key}`;
}

/** Đọc ngày từ ô CSV/Excel: YYYY-MM-DD, DD/MM/YYYY, số serial Excel, Date. */
export function parseScheduleDate(value) {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return makeIsoDate(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value > 0 && value < 100000) {
      const parsed = XLSX.SSF.parse_date_code(value);
      if (parsed) return makeIsoDate(parsed.y, parsed.m, parsed.d);
    }
    return null;
  }

  const text = String(value).trim();
  if (!text) return null;

  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(text);
  if (iso) return makeIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ T].*)?$/.exec(text);
  if (!numeric) return null;
  let first = Number(numeric[1]);
  let second = Number(numeric[2]);
  let year = Number(numeric[3]);
  if (year < 100) year += year <= 69 ? 2000 : 1900;
  if (first > 12 && second > 12) return null;
  if (second > 12) {
    const month = first;
    first = second;
    second = month;
  }
  return makeIsoDate(year, second, first);
}

/** Đọc số ngày; chấp nhận "15", "15 ngày", "15,5". */
export function parseDuration(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(1, Math.round(value));
  const match = String(value).replace(',', '.').match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  return Math.max(1, Math.round(Number(match[0])));
}

/** Đọc tiến độ thực tế: 50, 50%, 0.5, Hoàn thành, Chưa thi công. */
export function parseProgress(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value > 1 && value <= 100) return Math.max(0, Math.min(1, value / 100));
    return Math.max(0, Math.min(1, value));
  }
  const text = String(value).trim();
  const key = normalizeKey(text);
  if (!key) return null;
  if (key.includes('hoanthanh') || key.includes('done') || key.includes('complete')) return 1;
  if (key.includes('chuathi') || key.includes('notstarted') || key.includes('planned')) return 0;
  const match = text.replace(',', '.').match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const number = Number(match[0]);
  if (!Number.isFinite(number)) return null;
  if (text.includes('%') || (number > 1 && number <= 100)) return Math.max(0, Math.min(1, number / 100));
  return Math.max(0, Math.min(1, number));
}

function detectDelimiter(text) {
  const firstLine = String(text).split(/\r?\n/).find((line) => line.trim()) || '';
  const counts = new Map([ [',', 0], [';', 0], ['\t', 0] ]);
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i += 1) {
    const char = firstLine[i];
    if (char === '"') {
      if (inQuotes && firstLine[i + 1] === '"') i += 1;
      else inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && counts.has(char)) counts.set(char, counts.get(char) + 1);
  }
  let best = ',';
  let bestCount = -1;
  for (const [delimiter, count] of counts) {
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

/** Bộ đọc CSV nhỏ, hỗ trợ dấu phẩy/chấm phẩy, ô có ngoặc kép và xuống dòng trong ô. */
export function parseCsv(text, delimiter) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const separator = delimiter || detectDelimiter(source);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === separator) {
      row.push(field);
      field = '';
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => String(cell).trim() !== '')) rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => String(cell).trim() !== '')) rows.push(row);
  }
  return rows.map((cells) => cells.map((cell) => String(cell).trim()));
}

/** Giải mã thực thể XML cơ bản cho MS Project XML. */
function unescapeXmlText(s) {
  return String(s ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function xmlTag(block, tag) {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
  return m ? unescapeXmlText(m[1]) : '';
}

/** Đọc file MS Project (.xml) thành mảng dòng chuẩn có dòng tiêu đề đầu tiên. */
export function parseMsProjectXml(xmlText) {
  const text = String(xmlText ?? '');
  const taskBlocks = [...text.matchAll(/<Task(?:\s[^>]*)?>([\s\S]*?)<\/Task>/gi)].map((m) => m[1]);
  if (taskBlocks.length === 0) {
    throw new Error('File XML không chứa thẻ <Task> hợp lệ của MS Project.');
  }

  const parsedTasks = [];
  for (const b of taskBlocks) {
    const uid = xmlTag(b, 'UID');
    const id = xmlTag(b, 'WBS') || xmlTag(b, 'ID') || uid;
    const name = xmlTag(b, 'Name');
    const isNull = xmlTag(b, 'IsNull') === '1';
    const outlineLevel = Number(xmlTag(b, 'OutlineLevel') || '1');
    const summary = xmlTag(b, 'Summary') === '1';
    const start = xmlTag(b, 'Start') || xmlTag(b, 'ActualStart') || xmlTag(b, 'EarlyStart');
    const finish = xmlTag(b, 'Finish') || xmlTag(b, 'ActualFinish') || xmlTag(b, 'EarlyFinish');
    const pct = xmlTag(b, 'PercentComplete');
    const notes = xmlTag(b, 'Notes');
    if (isNull || uid === '0' || outlineLevel === 0 || !name || (!start && !finish)) continue;
    parsedTasks.push({ id, name, start, finish, pct, summary, notes });
  }

  const leafTasks = parsedTasks.filter((t) => !t.summary);
  const finalTasks = leafTasks.length > 0 ? leafTasks : parsedTasks;
  if (finalTasks.length === 0) {
    throw new Error('Không tìm thấy công tác chi tiết nào trong file MS Project XML.');
  }

  const rows = [['ID', 'Name', 'Start', 'Finish', 'Progress', 'IfcStorey', 'IfcClass']];
  for (const t of finalTasks) {
    rows.push([t.id, t.name, t.start, t.finish, t.pct !== '' ? `${t.pct}%` : '', '', '']);
  }
  return rows;
}

/** Đọc file Primavera P6 (.xer) tab-delimited thành mảng dòng chuẩn. */
export function parsePrimaveraXer(xerText) {
  const lines = String(xerText ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let inTaskTable = false;
  let fields = [];
  const taskRows = [];

  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('%T\t')) {
      const tableName = line.slice(3).trim().toUpperCase();
      inTaskTable = tableName === 'TASK';
      fields = [];
      continue;
    }
    if (!inTaskTable) continue;
    if (line.startsWith('%F\t')) {
      fields = line.slice(3).split('\t').map((f) => f.trim().toLowerCase());
      continue;
    }
    if (line.startsWith('%R\t') && fields.length > 0) {
      const vals = line.slice(3).split('\t');
      const rec = {};
      fields.forEach((f, idx) => {
        rec[f] = (vals[idx] ?? '').trim();
      });
      taskRows.push(rec);
    } else if (line.startsWith('%E')) {
      inTaskTable = false;
    }
  }

  if (taskRows.length === 0) {
    throw new Error('File Primavera P6 (.xer) không chứa bảng %T TASK hoặc không có dữ liệu công tác.');
  }

  const rows = [['ID', 'Name', 'Start', 'Finish', 'DurationDays', 'Progress']];
  for (const r of taskRows) {
    if (r.task_type === 'TT_WBS') continue;
    const id = r.task_code || r.task_id || '';
    const name = r.task_name || id;
    const start = r.act_start_date || r.target_start_date || r.early_start_date || '';
    const finish = r.act_end_date || r.target_end_date || r.early_end_date || start;
    if (!start && !finish) continue;
    const hrs = Number(r.target_drtn_hr_cnt);
    const dur = Number.isFinite(hrs) && hrs > 0 ? String(Math.max(1, Math.round(hrs / 8))) : '';
    const pct = r.phys_complete_pct ? `${r.phys_complete_pct}%` : r.status_code === 'TK_Complete' ? '100%' : '';
    rows.push([id, name, start, finish || start, dur, pct]);
  }
  return rows;
}

/** Đọc bảng từ buffer CSV, Excel, MS Project XML hoặc Primavera P6 XER. */
export function readScheduleRows(buffer, fileName) {
  const extension = path.extname(String(fileName || '')).toLowerCase();
  if (extension === '.xlsx' || extension === '.xls') {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames.find((name) => workbook.Sheets[name]?.['!ref']) || workbook.SheetNames[0];
    if (!sheetName) throw new Error('File Excel không có sheet dữ liệu.');
    return XLSX.utils
      .sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: '', blankrows: false })
      .map((row) => row.map((cell) => (cell === null || cell === undefined ? '' : cell)));
  }
  if (extension === '.csv') return parseCsv(buffer.toString('utf8'));
  if (extension === '.xml') return parseMsProjectXml(buffer.toString('utf8'));
  if (extension === '.xer') return parsePrimaveraXer(buffer.toString('utf8'));
  throw new Error('Chỉ hỗ trợ file tiến độ .csv, .xlsx, .xls, .xml (MS Project) hoặc .xer (Primavera P6).');
}

function mapHeaders(row) {
  const map = {};
  (row || []).forEach((cell, index) => {
    const key = normalizeKey(cell);
    if (!key) return;
    for (const [field, aliases] of Object.entries(NORMALIZED_ALIASES)) {
      if (map[field] === undefined && aliases.includes(key)) map[field] = index;
    }
  });
  return map;
}

function findHeader(rows) {
  let best = null;
  for (let index = 0; index < Math.min(rows.length, 10); index += 1) {
    const map = mapHeaders(rows[index]);
    const hasStart = map.start !== undefined;
    const hasEnd = map.end !== undefined;
    const hasName = map.name !== undefined || map.id !== undefined;
    if (!hasName || (!hasStart && !hasEnd)) continue;
    const score = Object.keys(map).length + (hasStart ? 2 : 0) + (hasEnd ? 2 : 0);
    if (!best || score > best.score) best = { index, map, score };
  }
  if (!best) {
    throw new Error('Không tìm thấy dòng tiêu đề tiến độ. Cần có cột Start/Finish (hoặc Bắt đầu/Kết thúc) và Name/ID.');
  }
  return best;
}

function splitList(value) {
  return String(value ?? '')
    .split(/[;,|/]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseIds(value) {
  return splitList(value)
    .map((item) => Number(item))
    .filter((id) => Number.isInteger(id));
}

function cellAt(row, map, field) {
  const index = map[field];
  return index === undefined ? '' : row[index];
}

function extractFloorNumber(text) {
  const norm = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
  if (!norm) return null;
  if (/\b(tret|ground)\b/.test(norm)) return 1;
  const named = norm.match(/(?:tang|floor|level|lvl|lau|t)[_\s.-]*0*(\d+)\b/);
  if (named) return Number(named[1]);
  const onlyNum = /^\s*0*(\d+)\s*$/.exec(norm);
  return onlyNum ? Number(onlyNum[1]) : null;
}

function storeyMatches(elementStorey, targetStorey) {
  const elKey = normalizeKey(elementStorey);
  const tgKey = normalizeKey(targetStorey);
  if (!tgKey) return true;
  if (elKey === tgKey) return true;
  const elNum = extractFloorNumber(elementStorey);
  const tgNum = extractFloorNumber(targetStorey);
  if (elNum !== null && tgNum !== null) return elNum === tgNum;
  if ((tgKey.includes('mai') || tgKey.includes('roof')) && (elKey.includes('mai') || elKey.includes('roof'))) {
    return true;
  }
  return false;
}

function expandIfcClasses(classes) {
  const set = new Set(classes);
  if (set.has('IFCWALL')) set.add('IFCWALLSTANDARDCASE');
  if (set.has('IFCWALLSTANDARDCASE')) set.add('IFCWALL');
  if (set.has('IFCSTAIR')) set.add('IFCSTAIRFLIGHT');
  return set;
}

function inferFromTaskName(taskName, elements) {
  const norm = String(taskName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
  if (!norm) return { storeyKeys: null, classes: [] };

  const inferredClasses = [];
  const classHints = [
    ['IFCFOOTING', /\b(mong|footing|foundation|dai coc)\b/],
    ['IFCCOLUMN', /\b(cot|column|columns|tru)\b/],
    ['IFCBEAM', /\b(dam|giang|beam|beams)\b/],
    ['IFCSLAB', /\b(san|nen|slab|slabs)\b/],
    ['IFCWALL', /\b(tuong|xay|vach|wall|walls)\b/],
    ['IFCSTAIR', /\b(cau thang|thang bo|ban thang|stair|stairs)\b/],
    ['IFCROOF', /\b(lop mai|mai nha|mai ngoi|mai btct|roof)\b/],
    ['IFCRAILING', /\b(lan can|tay vin|railing)\b/],
    ['IFCDOOR', /\b(cua di|cua go|cua nhom|door|doors)\b/],
    ['IFCWINDOW', /\b(cua so|window|windows)\b/],
  ];
  for (const [cls, re] of classHints) {
    if (re.test(norm)) inferredClasses.push(cls);
  }
  if (inferredClasses.length === 0 && /\bcua\b/.test(norm)) {
    inferredClasses.push('IFCDOOR', 'IFCWINDOW');
  }

  const allStoreys = [...new Set(elements.map((e) => e.storey).filter(Boolean))];
  const matchedStoreyKeys = new Set();
  const targetNum = extractFloorNumber(taskName);
  if (targetNum !== null) {
    for (const st of allStoreys) {
      if (extractFloorNumber(st) === targetNum) {
        matchedStoreyKeys.add(normalizeKey(st));
      }
    }
  } else if (/\b(tang mai|san thuong|ap mai|mai)\b/.test(norm)) {
    for (const st of allStoreys) {
      const stNorm = normalizeKey(st);
      if (stNorm.includes('mai') || stNorm.includes('roof') || stNorm.includes('thuong')) {
        matchedStoreyKeys.add(stNorm);
      }
    }
  }

  return {
    storeyKeys: matchedStoreyKeys.size > 0 ? matchedStoreyKeys : null,
    classes: inferredClasses,
  };
}

function matchElements(elements, explicitIds, storey, ifcClasses, taskName = '') {
  const validIds = new Set(elements.map((element) => Number(element.expressID)));
  const ids = explicitIds.filter((id) => validIds.has(id));
  if (ids.length > 0) return [...new Set(ids)];

  const storeyKey = normalizeKey(storey);
  let classSet = expandIfcClasses(ifcClasses);
  let inferredStoreys = null;

  if (!storeyKey && classSet.size === 0 && taskName) {
    const inferred = inferFromTaskName(taskName, elements);
    inferredStoreys = inferred.storeyKeys;
    if (inferred.classes.length > 0) classSet = expandIfcClasses(inferred.classes);
  } else if (storeyKey && classSet.size === 0 && taskName) {
    const inferred = inferFromTaskName(taskName, elements);
    if (inferred.classes.length > 0) classSet = expandIfcClasses(inferred.classes);
  }

  if (!storeyKey && !inferredStoreys && classSet.size === 0) return [];

  return elements
    .filter((element) => {
      const elStoreyKey = normalizeKey(element.storey);
      if (storeyKey && !storeyMatches(element.storey, storey)) return false;
      if (inferredStoreys && !inferredStoreys.has(elStoreyKey)) return false;
      if (classSet.size > 0 && !classSet.has(normalizeIfcClass(element.ifcType))) return false;
      return true;
    })
    .map((element) => Number(element.expressID))
    .filter((id) => Number.isInteger(id));
}

/** Lập tiến độ từ bảng đã đọc; trả về schedule + thống kê gắn cấu kiện. */
export function buildScheduleFromRows(rows, elements = [], options = {}) {
  const physicalElements = elements.filter((el) => el.ifcType !== 'IFCOPENINGELEMENT');
  elements = physicalElements;
  const header = findHeader(rows);
  const dataRows = rows.slice(header.index + 1);
  const tasks = [];
  const mappedElementIds = new Set();
  let skippedRows = 0;

  dataRows.forEach((row, index) => {
    if (!row.some((cell) => String(cell ?? '').trim() !== '')) return;

    let start = parseScheduleDate(cellAt(row, header.map, 'start'));
    let end = parseScheduleDate(cellAt(row, header.map, 'end'));
    let durationDays = parseDuration(cellAt(row, header.map, 'duration'));

    if (!start && end && durationDays) {
      const endDate = parseIsoDate(end);
      if (endDate) start = toIsoDate(addWorkdays(endDate, -(durationDays - 1)));
    }
    if (start && !end && durationDays) {
      const startDate = parseIsoDate(start);
      if (startDate) end = toIsoDate(addWorkdays(startDate, durationDays - 1));
    }
    if (!start || !end || end < start) {
      skippedRows += 1;
      return;
    }
    if (!durationDays) {
      durationDays = Math.max(1, workdaysInclusive(start, end) || daysBetween(start, end) + 1);
    }

    const name = String(cellAt(row, header.map, 'name') || '').trim() || `Công tác ${index + 1}`;
    const id = String(cellAt(row, header.map, 'id') || '').trim() || `T${index + 1}`;
    const storey = String(cellAt(row, header.map, 'storey') || '').trim();
    const ifcClasses = splitList(cellAt(row, header.map, 'ifcClass'))
      .map(normalizeIfcClass)
      .filter(Boolean);
    const elementIDs = matchElements(
      elements,
      parseIds(cellAt(row, header.map, 'elementIDs')),
      storey,
      ifcClasses,
      name
    );

    const progress = parseProgress(cellAt(row, header.map, 'progress'));
    const statusProgress = progress === null ? parseProgress(cellAt(row, header.map, 'status')) : progress;
    const quantityText = String(cellAt(row, header.map, 'quantity') ?? '').trim();
    const quantity = quantityText === '' ? null : Number(quantityText.replace(',', '.'));
    const unit = String(cellAt(row, header.map, 'unit') || '').trim();

    const task = {
      id,
      name,
      storey,
      ifcType: ifcClasses.join('; '),
      start,
      end,
      durationDays,
      quantity: Number.isFinite(quantity) ? quantity : null,
      unit,
      elementCount: elementIDs.length,
      elementIDs,
      sourceRow: header.index + index + 2,
    };
    if (statusProgress !== null) task.progress = statusProgress;
    const workersVal = parseDuration(cellAt(row, header.map, 'workers'));
    if (workersVal) task.workers = workersVal;
    const predecessors = String(cellAt(row, header.map, 'predecessors') || '').trim();
    if (predecessors) task.predecessors = predecessors;

    for (const elementId of elementIDs) mappedElementIds.add(elementId);
    tasks.push(task);
  });

  if (tasks.length === 0) {
    throw new Error('Không đọc được công tác nào có ngày bắt đầu và kết thúc hợp lệ.');
  }

  const projectStart = tasks.reduce((min, task) => (task.start < min ? task.start : min), tasks[0].start);
  const projectEnd = tasks.reduce((max, task) => (task.end > max ? task.end : max), tasks[0].end);
  const mappedTasks = tasks.filter((task) => task.elementIDs.length > 0).length;
  const unmappedTaskNames = tasks
    .filter((task) => task.elementIDs.length === 0)
    .map((task) => task.name)
    .slice(0, 5);

  return {
    schedule: {
      projectStart,
      projectEnd,
      totalDays: daysBetween(projectStart, projectEnd) + 1,
      source: 'import',
      fileName: options.fileName || '',
      tasks,
    },
    mapping: {
      totalRows: dataRows.length,
      importedTasks: tasks.length,
      skippedRows,
      mappedTasks,
      unmappedTasks: tasks.length - mappedTasks,
      unmappedTaskNames,
      mappedElements: mappedElementIds.size,
      totalElements: elements.length,
    },
  };
}

/** Đọc file và lập tiến độ; dùng cho API nhập tiến độ. */
export function buildImportedSchedule(buffer, fileName, elements = []) {
  const rows = readScheduleRows(buffer, fileName);
  return buildScheduleFromRows(rows, elements, { fileName: path.basename(String(fileName || '')) });
}
