// Truy vấn mô hình IFC bằng ngôn ngữ tự nhiên (Tiếng Việt có/không dấu & Tiếng Anh).
import { computeQuantities, buildElementEstimates, sumBOQ, buildBOQ } from './quantities.js';

/** Chuẩn hóa chuỗi để đối chiếu không dấu, chữ thường. */
export function normalizeText(input) {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const CLASS_ALIASES = [
  { types: ['IFCCOLUMN'], label: 'Cột (IfcColumn)', patterns: ['cot', 'column', 'columns', 'ifccolumn', 'tru'] },
  { types: ['IFCBEAM'], label: 'Dầm (IfcBeam)', patterns: ['dam', 'giang', 'beam', 'beams', 'ifcbeam'] },
  { types: ['IFCSLAB'], label: 'Sàn (IfcSlab)', patterns: ['san', 'slab', 'slabs', 'ifcslab'] },
  { types: ['IFCWALL', 'IFCWALLSTANDARDCASE'], label: 'Tường (IfcWall)', patterns: ['tuong', 'vach', 'wall', 'walls', 'ifcwall'] },
  { types: ['IFCCURTAINWALL'], label: 'Vách kính (IfcCurtainWall)', patterns: ['vach kinh', 'mat dung', 'curtain wall', 'curtainwall', 'ifccurtainwall'] },
  { types: ['IFCFOOTING'], label: 'Móng (IfcFooting)', patterns: ['mong', 'dai mong', 'footing', 'footings', 'ifcfooting', 'foundation'] },
  { types: ['IFCDOOR'], label: 'Cửa đi (IfcDoor)', patterns: ['cua di', 'door', 'doors', 'ifcdoor'] },
  { types: ['IFCWINDOW'], label: 'Cửa sổ (IfcWindow)', patterns: ['cua so', 'window', 'windows', 'ifcwindow'] },
  { types: ['IFCSTAIR', 'IFCSTAIRFLIGHT'], label: 'Cầu thang (IfcStair)', patterns: ['cau thang', 'thang bo', 'stair', 'stairs', 'ifcstair'] },
  { types: ['IFCRAILING'], label: 'Lan can (IfcRailing)', patterns: ['lan can', 'tay vin', 'railing', 'railings', 'ifcrailing'] },
  { types: ['IFCROOF'], label: 'Mái (IfcRoof)', patterns: ['lop mai', 'mai nha', 'roof', 'roofs', 'ifcroof'] },
  { types: ['IFCMEMBER'], label: 'Thanh giằng/Kèo (IfcMember)', patterns: ['keo', 'xa go', 'ifcmember', 'member'] },
  { types: ['IFCPLATE'], label: 'Bản mã/Tấm (IfcPlate)', patterns: ['ban ma', 'ifcplate', 'plate'] },
  { types: ['IFCBUILDINGELEMENTPROXY'], label: 'Cấu kiện phụ (Proxy)', patterns: ['proxy', 'ifcbuildingelementproxy'] },
  {
    types: ['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCFOOTING', 'IFCSTAIR', 'IFCSTAIRFLIGHT', 'IFCMEMBER', 'IFCPLATE'],
    label: 'Kết cấu bê tông (BTCT)',
    patterns: ['be tong', 'btct', 'concrete', 'ket cau', 'structural'],
  },
];

const COLOR_ALIASES = [
  { hex: '#ef4444', label: 'Đỏ', patterns: ['to do', 'mau do', 'red', 'do'] },
  { hex: '#2563eb', label: 'Xanh dương', patterns: ['xanh duong', 'xanh lam', 'blue'] },
  { hex: '#22c55e', label: 'Xanh lá', patterns: ['xanh la', 'xanh luc', 'green'] },
  { hex: '#eab308', label: 'Vàng', patterns: ['mau vang', 'vang', 'yellow'] },
  { hex: '#f97316', label: 'Cam', patterns: ['mau cam', 'cam', 'orange'] },
  { hex: '#8b5cf6', label: 'Tím', patterns: ['mau tim', 'tim', 'purple', 'violet'] },
  { hex: '#ec4899', label: 'Hồng', patterns: ['mau hong', 'hong', 'pink'] },
  { hex: '#06b6d4', label: 'Xanh ngọc', patterns: ['xanh ngoc', 'cyan', 'teal'] },
  { hex: '#64748b', label: 'Xám', patterns: ['mau xam', 'xam', 'gray', 'grey'] },
];

const WORD_RE_CACHE = new Map();

function hasWord(haystack, needle) {
  let re = WORD_RE_CACHE.get(needle);
  if (!re) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`);
    WORD_RE_CACHE.set(needle, re);
  }
  return re.test(haystack);
}

function detectActionAndColor(norm) {
  let color = null;
  const hexMatch = norm.match(/#[0-9a-f]{6}\b/i);
  if (hexMatch) {
    color = hexMatch[0].toLowerCase();
  } else {
    for (const c of COLOR_ALIASES) {
      if (c.patterns.some((p) => hasWord(norm, p))) {
        color = c.hex;
        break;
      }
    }
  }

  if (/\b(hien tat ca|hien lai|khoi phuc|show all|reset view|bo co lap)\b/.test(norm)) {
    return { action: 'show_all', color: null };
  }
  if (/\b(tra mau|xoa mau|mau goc|clear color|reset color)\b/.test(norm)) {
    return { action: 'clear_color', color: null };
  }
  if (/\b(co lap|chi hien|chi xem|tach rieng|isolate|only show)\b/.test(norm)) {
    return { action: 'isolate', color };
  }
  if (/\b(an|che|giau|hide)\b/.test(norm)) {
    return { action: 'hide', color: null };
  }
  if (color || /\b(to mau|doi mau|highlight|danh dau|boi mau|color)\b/.test(norm)) {
    return { action: 'color', color: color || '#ef4444' };
  }
  return { action: 'highlight', color: null };
}

function detectIfcClasses(norm) {
  const matched = new Set();
  const labels = [];

  for (const def of CLASS_ALIASES) {
    if (def.patterns.some((p) => hasWord(norm, p))) {
      for (const t of def.types) matched.add(t);
      labels.push(def.label);
    }
  }

  // "cửa" chung (không phải "cửa đi" hoặc "cửa sổ") -> cả IfcDoor & IfcWindow
  if (matched.size === 0 && hasWord(norm, 'cua')) {
    matched.add('IFCDOOR');
    matched.add('IFCWINDOW');
    labels.push('Cửa đi & Cửa sổ');
  }

  // "mái" đơn lẻ khi không trùng từ khác
  if (!matched.has('IFCROOF') && hasWord(norm, 'mai') && !hasWord(norm, 'tang mai')) {
    matched.add('IFCROOF');
    labels.push('Mái (IfcRoof)');
  }

  return { types: [...matched], labels };
}

/** Khớp tên tầng theo danh sách tầng thực tế trong mô hình IFC. */
function detectStoreys(norm, availableStoreys = []) {
  const uniqueStoreys = [...new Set(availableStoreys.filter(Boolean))];
  const matched = new Set();

  // 1. Khớp trực tiếp tên tầng chuẩn hóa (vd "tang 1", "tang_01", "mai")
  for (const st of uniqueStoreys) {
    const stNorm = normalizeText(st).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (stNorm && norm.includes(stNorm)) {
      matched.add(st);
    }
  }

  // 2. Khớp theo cụm "tầng <số>" hoặc "level <số>" hoặc "l<số>" / "t<số>"
  const numMatches = [...norm.matchAll(/\b(?:tang|floor|level|lvl|lau|t|l)\s*0*(\d+)\b/g)].map((m) => Number(m[1]));
  if (hasWord(norm, 'tret') || hasWord(norm, 'ground')) numMatches.push(1);

  for (const n of numMatches) {
    for (const st of uniqueStoreys) {
      const stNorm = normalizeText(st);
      // Hỗ trợ cả convention "00_TANG_01", "01-TANG _02", "Tầng 1", "Level 2"
      const tangNum = stNorm.match(/(?:tang|floor|level|lau|f|l)[^0-9]*0*(\d+)/);
      if (tangNum && Number(tangNum[1]) === n) {
        matched.add(st);
        continue;
      }
      // Fallback: lấy số cuối cùng trong tên tầng nếu tên tầng có chữ số
      if (!tangNum) {
        const nums = stNorm.match(/\d+/g);
        if (nums && Number(nums[nums.length - 1]) === n) {
          matched.add(st);
        }
      }
    }
  }

  // 3. Từ khóa đặc biệt: tầng mái / sân thượng / hầm / bồn nước
  const specialGroups = [
    { query: ['tang mai', 'san thuong', 'tang thuong', 'roof floor', 'ap mai'], storey: ['mai', 'roof', 'thuong'] },
    { query: ['bon nuoc', 'be nuoc', 'tum'], storey: ['bon nuoc', 'tum', 'tank'] },
    { query: ['tang ham', 'ham', 'basement'], storey: ['ham', 'basement', 'b1', 'b2'] },
  ];
  for (const grp of specialGroups) {
    if (grp.query.some((q) => hasWord(norm, q))) {
      for (const st of uniqueStoreys) {
        const stNorm = normalizeText(st).replace(/[_-]+/g, ' ');
        if (grp.storey.some((k) => stNorm.includes(k))) matched.add(st);
      }
    }
  }

  return [...matched];
}

function parseNumberVi(raw) {
  return Number(String(raw).replace(/\./g, (m, offset, str) => {
    // Nếu có dạng 1.000.000 (nhiều hơn 3 số sau dấu chấm cuối? chỉ bỏ dấu chấm ngăn nghìn nếu dạng \d{1,3}(\.\d{3})+)
    return /^\d{1,3}(\.\d{3})+$/.test(str) ? '' : '.';
  }).replace(',', '.'));
}

/** Trích xuất điều kiện định lượng (thể tích, diện tích) và top N. */
function detectNumericFilters(norm) {
  const filters = [];

  // Phát hiện "top N" hoặc "lớn nhất" / "nhỏ nhất"
  let topN = null;
  let sortDir = null;
  const topMatch = norm.match(/\btop\s*(\d+)\b/);
  if (topMatch) topN = Math.max(1, Math.min(100, Number(topMatch[1])));
  if (/\b(lon nhat|cao nhat|nang nhat|largest|biggest)\b/.test(norm)) {
    sortDir = 'desc';
    if (!topN) topN = 5;
  } else if (/\b(nho nhat|it nhat|smallest|lowest)\b/.test(norm)) {
    sortDir = 'asc';
    if (!topN) topN = 5;
  }

  // Bắt so sánh toán tử: (>=, <=, >, <, trên, dưới, lớn hơn, nhỏ hơn) + số + đơn vị
  const cmpRe = /(?:(>=|<=|>|<|=|lon hon|tren|vuot|tu|nho hon|duoi|toi da)\s*)(\d+(?:[.,]\d+)?)\s*(m3|m³|khoi|m2|m²|met vuong)(?=$|\s|[,;.)!?])/g;
  for (const m of norm.matchAll(cmpRe)) {
    const opRaw = m[1].trim();
    const val = parseNumberVi(m[2]);
    if (!Number.isFinite(val)) continue;
    const unit = m[3];
    const field = /m2|m²|met vuong/.test(unit) ? 'area' : 'volume';
    let op = '>=';
    if (opRaw === '>' || opRaw === 'lon hon' || opRaw === 'tren' || opRaw === 'vuot') op = '>';
    else if (opRaw === '<' || opRaw === 'nho hon' || opRaw === 'duoi') op = '<';
    else if (opRaw === '<=' || opRaw === 'toi da') op = '<=';
    else if (opRaw === '=') op = '=';
    filters.push({ field, op, value: val, unit: field === 'area' ? 'm²' : 'm³' });
  }

  return { filters, topN, sortDir };
}

/** Trích xuất từ khóa tìm tên / type / GlobalId nếu người dùng đặt trong ngoặc kép hoặc mã rõ ràng. */
function detectTextTerm(rawQuery, norm) {
  const quoted = rawQuery.match(/["“”']([^"“”']+)["“”']/);
  if (quoted && quoted[1].trim()) return quoted[1].trim();

  // GlobalId 22 ký tự hoặc mã hiệu kiểu C1, D2, B1, W-01, 200x400
  const guidMatch = rawQuery.match(/\b[0-9A-Za-z_$]{22}\b/);
  if (guidMatch) return guidMatch[0];

  const codeMatch = norm.match(/\b(?:ma|ten|ky hieu|name|type|id)\s*[:=]?\s*([a-z0-9_.-]{2,})\b/);
  if (codeMatch) return codeMatch[1];

  const dimMatch = norm.match(/\b\d{2,4}\s*[x*]\s*\d{2,4}\b/);
  if (dimMatch) return dimMatch[0].replace(/\s+/g, '');

  return '';
}

function matchNumericFilter(val, f) {
  if (f.op === '>') return val > f.value;
  if (f.op === '>=') return val >= f.value;
  if (f.op === '<') return val < f.value;
  if (f.op === '<=') return val <= f.value;
  return Math.abs(val - f.value) < 1e-6;
}

/**
 * Phân tích và thực thi câu truy vấn ngôn ngữ tự nhiên trên danh sách cấu kiện IFC.
 * @param {string} queryText
 * @param {Array<object>} elements
 * @param {{rates?: object}} [options]
 */
export function runNaturalLanguageQuery(queryText, elements = [], options = {}) {
  const rawQuery = String(queryText || '').trim();
  const norm = normalizeText(rawQuery);
  const allElements = Array.isArray(elements) ? elements : [];

  if (!rawQuery) {
    throw new Error('Vui lòng nhập câu truy vấn (ví dụ: "Cô lập cột tầng 1").');
  }

  const { action, color } = detectActionAndColor(norm);
  const { types, labels: classLabels } = detectIfcClasses(norm);
  const storeys = detectStoreys(norm, allElements.map((e) => e.storey));
  const { filters: numericFilters, topN, sortDir } = detectNumericFilters(norm);
  const textTerm = detectTextTerm(rawQuery, norm);

  let matched = allElements;
  if (action !== 'show_all' && action !== 'clear_color') {
    const typeSet = types.length > 0 ? new Set(types) : null;
    const storeySet = storeys.length > 0 ? new Set(storeys) : null;
    const normTextTerm = textTerm ? normalizeText(textTerm) : '';

    const isConcreteQuery = classLabels.includes('Kết cấu bê tông (BTCT)');
    matched = allElements.filter((el) => {
      if (typeSet && !typeSet.has(el.ifcType)) return false;
      if (isConcreteQuery && el.ifcType === 'IFCSLAB') {
        const sp = `${el.type || ''} ${el.name || ''}`;
        if (/MAI[-_ ]?GACH|BASIC\s*ROOF|NGOI/i.test(sp) && !/BTCT|BE\s*TONG/i.test(sp)) return false;
      }
      if (storeySet && !storeySet.has(el.storey)) return false;
      for (const f of numericFilters) {
        const val = Number(el[f.field]) || 0;
        if (!matchNumericFilter(val, f)) return false;
      }
      if (normTextTerm) {
        const hay = normalizeText(`${el.name || ''} ${el.type || ''} ${el.globalId || ''} ${el.material || ''}`);
        if (!hay.includes(normTextTerm)) return false;
      }
      return true;
    });

    // Nếu không trích được bất kỳ điều kiện cấu trúc nào, fallback tìm kiếm theo từ khóa có nghĩa trong query
    if (types.length === 0 && storeys.length === 0 && numericFilters.length === 0 && !textTerm && !sortDir && !topN) {
      const stopWords = new Set([
        'tim', 'xem', 'liet', 'ke', 'tong', 'bao', 'nhieu', 'cac', 'cau', 'kien', 'la', 'co', 'trong',
        'mo', 'hinh', 'show', 'find', 'list', 'all', 'tat', 'ca', 'the', 'tich', 'dien', 'khoi', 'luong',
        'cua', 'va', 'voi', 'cho', 'tu', 'den', 'hon', 'top', 'lon', 'nho', 'nhat', 'cao',
      ]);
      const tokens = norm.split(/\s+/).filter((t) => t.length >= 2 && !stopWords.has(t));
      if (tokens.length > 0) {
        matched = allElements.filter((el) => {
          const hay = normalizeText(`${el.name || ''} ${el.type || ''} ${el.ifcType || ''} ${el.storey || ''} ${el.globalId || ''}`);
          return tokens.every((tk) => hay.includes(tk));
        });
      }
    }

    if (sortDir) {
      matched = [...matched].sort((a, b) => {
        const va = Number(a.volume) || Number(a.area) || 0;
        const vb = Number(b.volume) || Number(b.area) || 0;
        return sortDir === 'desc' ? vb - va : va - vb;
      });
    }
    if (topN && matched.length > topN) {
      matched = matched.slice(0, topN);
    }
  }

  const rates = options.rates || {};
  const quantities = computeQuantities(matched, { steelRatio: rates.steelRatio });
  const boq = buildBOQ(quantities, rates.items || []);
  const totalCost = sumBOQ(boq);
  const topSlice = matched.slice(0, 200);
  const estimates = buildElementEstimates(topSlice, rates.items || [], rates.steelRatio);
  const costById = new Map(estimates.map((e) => [e.expressID, e.cost]));

  const understood = [];
  if (classLabels.length) understood.push(`Loại: ${classLabels.join(', ')}`);
  if (storeys.length) understood.push(`Tầng: ${storeys.join(', ')}`);
  if (numericFilters.length) {
    understood.push(
      `Điều kiện: ${numericFilters.map((f) => `${f.field === 'area' ? 'Diện tích' : 'Thể tích'} ${f.op} ${f.value} ${f.unit}`).join(' & ')}`
    );
  }
  if (textTerm) understood.push(`Từ khóa: "${textTerm}"`);
  if (topN) understood.push(`Top ${topN} (${sortDir === 'asc' ? 'nhỏ nhất' : 'lớn nhất'})`);

  const actionLabels = {
    isolate: 'Cô lập trên 3D',
    hide: 'Ẩn trên 3D',
    color: `Tô màu ${color}`,
    clear_color: 'Trả màu gốc',
    show_all: 'Hiện tất cả',
    highlight: 'Làm nổi bật & Thống kê',
  };

  return {
    ok: true,
    query: rawQuery,
    action,
    actionLabel: actionLabels[action] || action,
    color,
    understood,
    filters: {
      ifcTypes: types,
      storeys,
      numericFilters,
      textTerm,
      topN,
    },
    matchedCount: matched.length,
    matchedIDs: matched.map((e) => e.expressID),
    elements: matched.slice(0, 200).map((e) => ({
      expressID: e.expressID,
      globalId: e.globalId || null,
      ifcType: e.ifcType || 'IFCUNKNOWN',
      name: e.name || '',
      storey: e.storey || '',
      volume: Number(e.volume) || 0,
      area: Number(e.area) || 0,
      cost: Math.round(costById.get(e.expressID) || 0),
    })),
    stats: {
      count: matched.length,
      totalVolume: quantities.totals.volume,
      totalArea: quantities.totals.area,
      totalSteelKg: quantities.totals.steelKg,
      totalCost: Math.round(totalCost),
      currency: rates.don_vi_tien || 'VNĐ',
      byType: quantities.byType,
    },
  };
}
