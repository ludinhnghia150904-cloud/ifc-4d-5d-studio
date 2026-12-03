// Lập tiến độ thi công tự động từ danh sách cấu kiện IFC.
// Ngày dạng 'YYYY-MM-DD'; thời lượng tính theo ngày làm việc (bỏ Thứ 7, Chủ nhật).
// Đơn vị khối lượng: m³ (thể tích), m² (diện tích), cái (số lượng).

export const CONSTRUCTION_ORDER = [
  'IFCFOOTING',
  'IFCREINFORCINGBAR',
  'IFCREINFORCINGMESH',
  'IFCCOLUMN',
  'IFCBEAM',
  'IFCSLAB',
  'IFCWALL',
  'IFCSTAIR',
  'IFCROOF',
  'IFCCURTAINWALL',
  'IFCDOOR',
  'IFCWINDOW',
  'IFCRAILING',
  'IFCPLATE',
  'IFCMEMBER',
  'IFCBUILDINGELEMENTPROXY',
  'IFCOPENINGELEMENT',
];

export const TYPE_LABELS = {
  IFCFOOTING: 'Móng',
  IFCREINFORCINGBAR: 'Cốt thép thanh',
  IFCREINFORCINGMESH: 'Cốt thép lưới',
  IFCCOLUMN: 'Cột',
  IFCBEAM: 'Dầm',
  IFCSLAB: 'Sàn',
  IFCWALL: 'Tường',
  IFCSTAIR: 'Cầu thang',
  IFCROOF: 'Mái',
  IFCCURTAINWALL: 'Vách kính',
  IFCDOOR: 'Cửa đi',
  IFCWINDOW: 'Cửa sổ',
  IFCRAILING: 'Lan can',
  IFCPLATE: 'Bản',
  IFCMEMBER: 'Thanh',
  IFCBUILDINGELEMENTPROXY: 'Cấu kiện khác',
  IFCOPENINGELEMENT: 'Lỗ mở',
};

// Năng suất mặc định: m³/ngày, m²/ngày hoặc cái/ngày.
export const DEFAULT_PRODUCTIVITY = {
  IFCFOOTING: { metric: 'volume', perDay: 10, unit: 'm³' },
  IFCCOLUMN: { metric: 'volume', perDay: 6, unit: 'm³' },
  IFCBEAM: { metric: 'volume', perDay: 5, unit: 'm³' },
  IFCSLAB: { metric: 'volume', perDay: 12, unit: 'm³' },
  IFCWALL: { metric: 'area', perDay: 30, unit: 'm²' },
  IFCCURTAINWALL: { metric: 'area', perDay: 20, unit: 'm²' },
  IFCROOF: { metric: 'area', perDay: 35, unit: 'm²' },
  IFCSTAIR: { metric: 'volume', perDay: 3, unit: 'm³' },
  IFCRAILING: { metric: 'count', perDay: 10, unit: 'cái' },
  IFCDOOR: { metric: 'count', perDay: 6, unit: 'cái' },
  IFCWINDOW: { metric: 'count', perDay: 6, unit: 'cái' },
  IFCPLATE: { metric: 'area', perDay: 20, unit: 'm²' },
  IFCMEMBER: { metric: 'volume', perDay: 5, unit: 'm³' },
  IFCBUILDINGELEMENTPROXY: { metric: 'volume', perDay: 5, unit: 'm³' },
  IFCREINFORCINGBAR: { metric: 'volume', perDay: 0.5, unit: 'm³' },
  IFCREINFORCINGMESH: { metric: 'volume', perDay: 0.5, unit: 'm³' },
  IFCOPENINGELEMENT: { metric: 'count', perDay: 8, unit: 'cái' },
  default: { metric: 'volume', perDay: 5, unit: 'm³' },
};

const MS_PER_DAY = 86400000;

/** Ngày hôm nay theo giờ địa phương, dạng YYYY-MM-DD. */
export function todayIso(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Chuyển 'YYYY-MM-DD' sang Date tại 00:00 UTC; trả null nếu sai định dạng. */
export function parseIsoDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) {
    return null;
  }
  return date;
}

/** Chuyển Date sang 'YYYY-MM-DD' (theo UTC). */
export function toIsoDate(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${p(date.getUTCMonth() + 1)}-${p(date.getUTCDate())}`;
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

export function isWeekend(date) {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

/** Ngày làm việc kế tiếp (nếu đang là cuối tuần thì nhảy sang Thứ 2). */
export function nextWorkday(date) {
  let current = new Date(date.getTime());
  while (isWeekend(current)) current = addDays(current, 1);
  return current;
}

/** Cộng/trừ n ngày làm việc. */
export function addWorkdays(date, days) {
  const step = days >= 0 ? 1 : -1;
  let remaining = Math.abs(days);
  let current = new Date(date.getTime());
  while (remaining > 0) {
    current = addDays(current, step);
    if (!isWeekend(current)) remaining--;
  }
  return current;
}

/** Số ngày lịch giữa hai mốc ISO (b - a). */
export function daysBetween(fromIso, toIso) {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / MS_PER_DAY);
}

/** Đếm số ngày làm việc trong khoảng [startIso, endIso]. */
export function workdaysInclusive(startIso, endIso) {
  const start = parseIsoDate(startIso);
  const end = parseIsoDate(endIso);
  if (!start || !end || end < start) return 0;
  let count = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!isWeekend(d)) count++;
  }
  return count;
}

/**
 * Nhân năng suất của từng loại cấu kiện theo một hệ số (dùng cho phương án B).
 * Hệ số > 1 nghĩa là thi công nhanh hơn; hệ số <= 0 được coi là 1.
 * @param {object} productivity bảng năng suất
 * @param {number} factor hệ số năng suất
 * @returns {object} bảng năng suất mới, không sửa bảng gốc
 */
export function scaleProductivity(productivity, factor) {
  const ratio = Number(factor);
  const safe = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const source = productivity && typeof productivity === 'object' ? productivity : DEFAULT_PRODUCTIVITY;
  const out = {};
  for (const [type, config] of Object.entries(source)) {
    out[type] = {
      ...config,
      perDay: Math.max(0.0001, (Number(config?.perDay) || 0) * safe),
    };
  }
  return out;
}

/**
 * Khoảng ngày chung của một hoặc nhiều tiến độ để dùng chung thanh mô phỏng.
 * @param {object|object[]} schedules
 * @returns {{start:string, end:string, totalDays:number}|null}
 */
export function combinedScheduleRange(schedules) {
  const list = (Array.isArray(schedules) ? schedules : [schedules]).filter(
    (schedule) =>
      schedule &&
      typeof schedule.projectStart === 'string' &&
      typeof schedule.projectEnd === 'string' &&
      parseIsoDate(schedule.projectStart) &&
      parseIsoDate(schedule.projectEnd)
  );
  if (list.length === 0) return null;
  const starts = list.map((schedule) => schedule.projectStart).sort();
  const ends = list.map((schedule) => schedule.projectEnd).sort();
  const start = starts[0];
  const end = ends[ends.length - 1];
  return { start, end, totalDays: daysBetween(start, end) + 1 };
}

/**
 * Sinh tiến độ thi công: nhóm theo tầng và loại cấu kiện, xếp tuần tự.
 * @param {Array<{expressID:number, ifcType:string, storey?:string, volume?:number, area?:number}>} elements
 * @param {{startDate?:string, workdaysOnly?:boolean, productivity?:object}} [options]
 */
export function buildAutoSchedule(elements, options = {}) {
  const list = Array.isArray(elements) ? elements : [];
  const productivity = { ...DEFAULT_PRODUCTIVITY, ...(options.productivity || {}) };
  const workdaysOnly = options.workdaysOnly !== false;
  const startIso = options.startDate || todayIso();
  const startDate = parseIsoDate(startIso) || parseIsoDate(todayIso());
  let cursor = workdaysOnly ? nextWorkday(startDate) : startDate;

  const groupMap = new Map();
  const storeySet = new Set();
  const typeSet = new Set();
  for (const el of list) {
    const st = el.storey || '';
    const tp = el.ifcType;
    storeySet.add(st);
    typeSet.add(tp);
    const key = `${st}\0${tp}`;
    let arr = groupMap.get(key);
    if (!arr) {
      arr = [];
      groupMap.set(key, arr);
    }
    arr.push(el);
  }

  const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
  const storeys = [...storeySet].sort((a, b) => collator.compare(a, b));
  const types = [...typeSet].sort((a, b) => {
    const ia = CONSTRUCTION_ORDER.indexOf(a);
    const ib = CONSTRUCTION_ORDER.indexOf(b);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) || a.localeCompare(b);
  });

  const tasks = [];
  let index = 0;

  for (const storey of storeys) {
    for (const type of types) {
      const group = groupMap.get(`${storey}\0${type}`);
      if (!group || !group.length) continue;

      const config = productivity[type] || productivity.default;
      const quantity = group.reduce((sum, el) => {
        if (config.metric === 'area') return sum + (Number(el.area) || 0);
        if (config.metric === 'count') return sum + 1;
        return sum + (Number(el.volume) || 0);
      }, 0);
      if (config.metric !== 'count' && quantity <= 0) continue;

      const durationDays = Math.max(1, Math.ceil(quantity / config.perDay));
      const end = workdaysOnly ? addWorkdays(cursor, durationDays - 1) : addDays(cursor, durationDays - 1);
      index += 1;

      tasks.push({
        id: `T${index}`,
        name: `${TYPE_LABELS[type] || type} - ${storey || 'Toàn công trình'}`,
        storey,
        ifcType: type,
        start: toIsoDate(cursor),
        end: toIsoDate(end),
        durationDays,
        quantity: Math.round(quantity * 1000) / 1000,
        unit: config.unit,
        metric: config.metric,
        elementCount: group.length,
        elementIDs: group.map((el) => el.expressID),
      });

      cursor = workdaysOnly ? nextWorkday(addDays(end, 1)) : addDays(end, 1);
    }
  }

  const projectStart = tasks.length ? tasks[0].start : toIsoDate(startDate);
  const projectEnd = tasks.length ? tasks[tasks.length - 1].end : projectStart;
  return {
    projectStart,
    projectEnd,
    totalDays: daysBetween(projectStart, projectEnd) + 1,
    options: { startDate: startIso, workdaysOnly },
    tasks,
  };
}

// Trạng thái công tác tại ngày: planned | active | done.
// Nếu file tiến độ có cột Progress, ưu tiên tiến độ thực tế trong file.
function explicitTaskProgress(task) {
  if (!task || task.progress === null || task.progress === undefined || task.progress === '') return null;
  const value = Number(task.progress);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : null;
}

export function taskStatus(task, dateIso) {
  if (!task) return 'planned';
  const progress = explicitTaskProgress(task);
  if (progress !== null) {
    if (progress >= 1) return 'done';
    if (progress > 0) return 'active';
    return 'planned';
  }
  if (!dateIso) return 'planned';
  if (dateIso < task.start) return 'planned';
  if (dateIso > task.end) return 'done';
  return 'active';
}

/** Tỉ lệ hoàn thành công tác tại ngày (0..1), theo số ngày làm việc đã qua. */
export function taskProgress(task, dateIso) {
  if (!task) return 0;
  const progress = explicitTaskProgress(task);
  if (progress !== null) return progress;
  if (!dateIso) return 0;
  if (dateIso < task.start) return 0;
  if (dateIso > task.end) return 1;
  const totalWorkdays = workdaysInclusive(task.start, task.end);
  if (totalWorkdays > 0) {
    const elapsed = workdaysInclusive(task.start, dateIso);
    return Math.max(0, Math.min(1, elapsed / totalWorkdays));
  }
  const totalCal = Math.max(1, daysBetween(task.start, task.end) + 1);
  const elapsedCal = Math.max(0, daysBetween(task.start, dateIso) + 1);
  return Math.max(0, Math.min(1, elapsedCal / totalCal));
}

/** Tổng hợp tiến độ toàn dự án tại ngày (trọng số theo thời lượng). */
export function summarizeSchedule(schedule, dateIso) {
  const tasks = schedule?.tasks || [];
  let done = 0;
  let active = 0;
  let planned = 0;
  let weighted = 0;
  let totalWeight = 0;

  for (const task of tasks) {
    const status = taskStatus(task, dateIso);
    if (status === 'done') done += 1;
    else if (status === 'active') active += 1;
    else planned += 1;
    const weight = task.durationDays || 1;
    weighted += weight * taskProgress(task, dateIso);
    totalWeight += weight;
  }

  return {
    progress: totalWeight ? weighted / totalWeight : 0,
    done,
    active,
    planned,
    total: tasks.length,
  };
}
