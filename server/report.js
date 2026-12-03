// Xuất báo cáo khối lượng & dự toán ra Markdown và Excel.
// Đơn vị: thể tích m³, diện tích m², khối lượng thép kg, trọng lượng kN, tiền VNĐ.
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { OUTPUT_DIR } from './config.js';

const integerVi = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const numberFormatCache = new Map();

/** Định dạng số thập phân kiểu Việt Nam (dấu phẩy), có cache Intl.NumberFormat. */
export function formatNumberVi(value, digits = 3) {
  const n = Number(value) || 0;
  let fmt = numberFormatCache.get(digits);
  if (!fmt) {
    fmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: digits });
    numberFormatCache.set(digits, fmt);
  }
  return fmt.format(n);
}

/** Định dạng tiền VNĐ. */
export function formatVnd(value) {
  return `${integerVi.format(Math.round(Number(value) || 0))} VNĐ`;
}

/** Làm sạch tên file gốc để dùng làm tiền tố báo cáo. */
export function sanitizeBaseName(fileName) {
  const base = String(fileName || 'mo-hinh')
    .replace(/\.ifc$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base || 'mo-hinh';
}

/** Dấu thời gian dạng YYYYMMDD-HHmmss. */
export function timestampNow(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function cell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/**
 * Dựng nội dung Markdown của báo cáo.
 * @param {{
 *   fileName: string, generatedAt?: string,
 *   summary: {elementCount:number, totalVolume:number, totalArea:number, lengthUnit?:object, lengthUnitScale?:number},
 *   quantities: {byType:Array, byWork:Array, totals:object},
 *   boq: Array<{ma:string, mo_ta:string, don_vi:string, khoi_luong:number, don_gia:number, thanh_tien:number}>,
 *   total: number,
 *   rates?: {don_vi_tien?:string, ghi_chu?:string}
 * }} data
 * @returns {string}
 */
export function buildMarkdownReport(data) {
  const { fileName, summary, quantities, boq, total, rates = {} } = data;
  const generatedAt = data.generatedAt || new Date().toLocaleString('vi-VN');
  const unit = summary.lengthUnit?.label || 'm';
  const lines = [];

  lines.push('# Báo cáo khối lượng và dự toán');
  lines.push('');
  lines.push(`- **File IFC:** ${cell(fileName || '')}`);
  lines.push(`- **Thời điểm xuất:** ${generatedAt}`);
  lines.push(`- **Đơn vị chiều dài trong IFC:** ${unit} (hệ số ${formatNumberVi(summary.lengthUnitScale ?? 1, 6)} về m)`);
  lines.push('- **Đơn vị báo cáo:** chiều dài m, thể tích m³, diện tích m², khối lượng kg, trọng lượng kN, tiền VNĐ.');
  lines.push('');

  lines.push('## 1. Tổng hợp');
  lines.push('');
  lines.push('| Chỉ tiêu | Giá trị |');
  lines.push('| --- | ---: |');
  lines.push(`| Số cấu kiện | ${integerVi.format(quantities.totals.count)} |`);
  lines.push(`| Tổng thể tích bê tông thực tế | ${formatNumberVi(quantities.totals.concreteVolume ?? quantities.totals.volume)} m³ |`);
  lines.push(
    `| ${data.hasRealRebar ? `Khối lượng thép thực tế (${integerVi.format(data.realRebarCount || 0)} thanh IFC)` : 'Khối lượng thép ước lượng'} | ${formatNumberVi(quantities.totals.steelKg)} kg (${formatNumberVi(quantities.totals.steelKg / 1000)} tấn) |`
  );
  lines.push(
    `| ${data.hasRealRebar ? 'Trọng lượng thép thực tế' : 'Trọng lượng thép ước lượng'} | ${formatNumberVi(quantities.totals.steelKn)} kN |`
  );
  lines.push(`| **Tổng dự toán** | **${formatVnd(total)}** |`);
  lines.push('');

  lines.push('## 2. Khối lượng theo loại cấu kiện');
  lines.push('');
  lines.push('| IfcClass | Số lượng | Thể tích (m³) | Diện tích (m²) | Thép (kg) | Thép (kN) |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const row of quantities.byType) {
    lines.push(
      `| ${cell(row.ifcType)} | ${integerVi.format(row.count)} | ${formatNumberVi(row.volume)} | ${formatNumberVi(row.area)} | ${formatNumberVi(row.steelKg)} | ${formatNumberVi(row.steelKn)} |`
    );
  }
  lines.push('');

  lines.push('## 3. Khối lượng theo công tác');
  lines.push('');
  lines.push('| Công tác | Đơn vị | Khối lượng | Thép (kg) | Thép (kN) |');
  lines.push('| --- | --- | ---: | ---: | ---: |');
  for (const row of quantities.byWork) {
    lines.push(
      `| ${cell(row.work)} | ${cell(row.unit)} | ${formatNumberVi(row.quantity)} | ${formatNumberVi(row.steelKg)} | ${formatNumberVi(row.steelKn)} |`
    );
  }
  lines.push('');

  lines.push('## 4. Dự toán');
  lines.push('');
  lines.push('| Mã | Mô tả | Đơn vị | Khối lượng | Đơn giá (VNĐ) | Thành tiền (VNĐ) |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: |');
  for (const row of boq) {
    lines.push(
      `| ${cell(row.ma)} | ${cell(row.mo_ta)} | ${cell(row.don_vi)} | ${formatNumberVi(row.khoi_luong)} | ${integerVi.format(Math.round(row.don_gia))} | ${integerVi.format(Math.round(row.thanh_tien))} |`
    );
  }
  lines.push(`| | **Tổng cộng** | | | | **${integerVi.format(Math.round(total))}** |`);
  lines.push('');

  lines.push('## 5. Ghi chú');
  lines.push('');
  lines.push('- Khối lượng thể tích và diện tích được tính từ hình học IFC (mesh tam giác), đã đổi về hệ mét.');
  lines.push('- Nếu file IFC có `Qto_*BaseQuantities`, có thể đối chiếu với kết quả tính từ hình học.');
  lines.push('- Khối lượng thép là ước lượng theo hệ số kg thép/m³ bê tông, không thay thế bảng thống kê thép chi tiết.');
  lines.push(`- Bảng đơn giá: ${rates.ghi_chu || 'đơn giá mẫu, cần thay bằng đơn giá thực tế.'}`);
  lines.push('');
  return lines.join('\n');
}

/** Dựng workbook Excel chuẩn NĐ 206/2026/NĐ-CP & TT 36/2026/TT-BXD:
 *  TongHopDuToan, DuToanChiTiet, ChietTinhDonGia, KhoiLuong_QTO, ChiTietTungCauKien. */
export function buildWorkbook(data) {
  const { fileName, summary, quantities, boq, total, generatedAt, summary206, unitBreakdowns = [], qtoByType = [], elementQtoDetails = [] } = data;
  const wb = XLSX.utils.book_new();
  const legalLine =
    summary206?.legalBasis ||
    'Nghị định 206/2026/NĐ-CP; Thông tư 36/2026/TT-BXD; Định mức Thông tư 12/2021/TT-BXD & 09/2024/TT-BXD';
  const priceLine = summary206?.priceBasis || 'Công bố giá Sở Xây dựng';

  // Sheet 1: Tổng hợp dự toán chi phí xây dựng theo NĐ 206/2026/NĐ-CP
  const s206 = summary206 || {};
  const r206 = s206.rates || {};
  const info = [
    ['BẢNG TỔNG HỢP DỰ TOÁN CHI PHÍ XÂY DỰNG'],
    ['Căn cứ pháp lý', legalLine],
    ['Căn cứ giá địa phương', priceLine],
    ['File mô hình IFC', fileName || ''],
    ['Loại công trình', s206.projectTypeLabel || 'Công trình Dân dụng'],
    ['Thời điểm xuất', generatedAt || new Date().toLocaleString('vi-VN')],
    ['Đơn vị chiều dài IFC', `${summary.lengthUnit?.label || 'm'} (hệ số ${summary.lengthUnitScale ?? 1} về m)`],
    [],
    ['STT', 'Khoản mục chi phí', 'Ký hiệu / Công thức', 'Tỷ lệ (%)', 'Giá trị (VNĐ)'],
    ['I', 'CHI PHÍ TRỰC TIẾP', 'T = VL + NC + M', '', s206.T ?? total],
    ['1', 'Chi phí vật liệu', 'VL', '', s206.VL ?? 0],
    ['2', 'Chi phí nhân công', 'NC', '', s206.NC ?? 0],
    ['3', 'Chi phí máy thi công', 'M', '', s206.M ?? 0],
    ['II', 'CHI PHÍ GIÁN TIẾP', 'GT = CPC + NT + KXD', '', s206.GT ?? 0],
    ['1', 'Chi phí chung', 'T × tỷ lệ', `${r206.cpcRate ?? 0}%`, s206.cpc ?? 0],
    ['2', 'Chi phí nhà tạm tại hiện trường để ở và điều hành thi công', 'T × tỷ lệ', `${r206.ntRate ?? 0}%`, s206.nt ?? 0],
    ['3', 'Chi phí một số công việc không xác định khối lượng từ thiết kế', 'T × tỷ lệ', `${r206.kxdRate ?? 0}%`, s206.kxd ?? 0],
    ['III', 'THU NHẬP CHỊU THUẾ TÍNH TRƯỚC', 'TL = (T + GT) × tỷ lệ', `${r206.tlRate ?? 0}%`, s206.TL ?? 0],
    ['IV', 'CHI PHÍ XÂY DỰNG TRƯỚC THUẾ', 'G_tt = T + GT + TL', '', s206.G_truoc_thue ?? total],
    ['V', 'THUẾ GIÁ TRỊ GIA TĂNG', 'GTGT = G_tt × thuế suất', `${r206.vatRate ?? 8}%`, s206.GTGT ?? 0],
    ['VI', 'TỔNG CHI PHÍ XÂY DỰNG SAU THUẾ', 'G_xd = T + GT + TL + GTGT', '', s206.G_xd ?? total],
  ];
  const wsInfo = XLSX.utils.aoa_to_sheet(info);
  wsInfo['!cols'] = [{ wch: 8 }, { wch: 52 }, { wch: 24 }, { wch: 12 }, { wch: 20 }];
  XLSX.utils.book_append_sheet(wb, wsInfo, 'TongHopDuToan');

  // Sheet 2: Bảng Dự toán chi tiết theo Mã hiệu định mức & Căn cứ tính toán
  const boqRows = [
    ['BẢNG DỰ TOÁN CHI TIẾT KHỐI LƯỢNG & ĐƠN GIÁ XÂY DỰNG'],
    ['Căn cứ pháp lý', legalLine, '', 'Bảng giá', priceLine],
    [],
    [
      'STT',
      'Mã hiệu ĐM',
      'Tên công tác (theo ĐM TT 12/2021 & 09/2024)',
      'Đơn vị',
      'Khối lượng',
      'Căn cứ tính toán / Diễn giải QTO (TT 36/2026/TT-BXD)',
      'ĐG Vật liệu',
      'ĐG Nhân công',
      'ĐG Máy TC',
      'Đơn giá tổng hợp',
      'TT Vật liệu',
      'TT Nhân công',
      'TT Máy TC',
      'Thành tiền (VNĐ)',
    ],
    ...boq.map((r, i) => [
      i + 1,
      r.code || r.ma,
      r.mo_ta,
      r.don_vi,
      r.khoi_luong,
      r.formulaNote || (r.isEstimated ? 'Ước tính theo hệ số' : 'Đo từ IFC'),
      r.dgVL ?? 0,
      r.dgNC ?? 0,
      r.dgM ?? 0,
      r.don_gia ?? 0,
      r.ttVL ?? 0,
      r.ttNC ?? 0,
      r.ttM ?? 0,
      r.thanh_tien ?? 0,
    ]),
    ['', '', 'CỘNG CHI PHÍ TRỰC TIẾP (T = VL + NC + M)', '', '', '', '', '', '', '', s206.VL ?? 0, s206.NC ?? 0, s206.M ?? 0, s206.T ?? total],
    ['', '', 'TỔNG CHI PHÍ XÂY DỰNG SAU THUẾ (G_xd)', '', '', '', '', '', '', '', '', '', '', s206.G_xd ?? total],
  ];
  const wsBoq = XLSX.utils.aoa_to_sheet(boqRows);
  wsBoq['!cols'] = [
    { wch: 6 },
    { wch: 13 },
    { wch: 42 },
    { wch: 9 },
    { wch: 13 },
    { wch: 48 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsBoq, 'DuToanChiTiet');

  // Sheet 3: Bảng Chiết tính đơn giá chi tiết (VL - NC - M)
  const bdRows = [
    ['BẢNG CHIẾT TÍNH ĐƠN GIÁ CHI TIẾT'],
    ['Căn cứ', `${legalLine} · ${priceLine}`],
    [],
    ['Mã hiệu ĐM', 'Tên công tác', 'Đơn vị ĐM', 'Nhóm', 'Mã VT/NC/M', 'Tên hao phí', 'Đơn vị', 'Hao phí ĐM', 'Đơn giá gốc', 'Hệ số KV', 'Đơn giá KV', 'Thành tiền (VNĐ)'],
  ];
  for (const bd of unitBreakdowns) {
    for (const d of bd.details || []) {
      bdRows.push([bd.code, bd.name, bd.unit, d.type, d.id, d.name, d.unit, d.qty, d.basePrice, d.multiplier, d.unitPrice, Math.round(d.amount)]);
    }
    bdRows.push([bd.code, `Cộng đơn giá ${bd.code} (VL: ${bd.dgVL} · NC: ${bd.dgNC} · M: ${bd.dgM})`, bd.unit, '', '', '', '', '', '', '', '', bd.unitPrice]);
  }
  const wsBd = XLSX.utils.aoa_to_sheet(bdRows);
  wsBd['!cols'] = [{ wch: 12 }, { wch: 38 }, { wch: 10 }, { wch: 7 }, { wch: 14 }, { wch: 32 }, { wch: 9 }, { wch: 11 }, { wch: 13 }, { wch: 9 }, { wch: 13 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, wsBd, 'ChietTinhDonGia');

  // Sheet 4: Đo bóc khối lượng theo cấu kiện IFC (TT 36/2026/TT-BXD)
  const qtoRows = [
    ['BẢNG ĐO BÓC KHỐI LƯỢNG TỪ MÔ HÌNH IFC (TT 36/2026/TT-BXD)'],
    ['IfcClass', 'Số lượng', 'NetVolume (m³)', 'NetArea (m²)', 'Length (m)', 'Số CK có Qto chuẩn'],
    ...(qtoByType.length
      ? qtoByType.map((r) => [r.ifcType, r.count, r.netVolume, r.netArea, r.length, r.qtoCount])
      : quantities.byType.map((r) => [r.ifcType, r.count, r.volume, r.area, 0, 0])),
  ];
  const wsQto = XLSX.utils.aoa_to_sheet(qtoRows);
  wsQto['!cols'] = [{ wch: 24 }, { wch: 11 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsQto, 'KhoiLuong_QTO');

  // Sheet 5: Bảng khối lượng & ván khuôn chi tiết TỪNG CẤU KIỆN MỘT (Cột, Dầm, Sàn, Móng, Tường...)
  const elRows = [
    ['BẢNG KHỐI LƯỢNG & VÁN KHUÔN CHI TIẾT TỪNG CẤU KIỆN'],
    ['Căn cứ', `${legalLine} · Mỗi dòng là 1 cấu kiện IFC riêng biệt`],
    [],
    [
      'STT',
      'Loại cấu kiện',
      'IfcClass',
      'Tên cấu kiện',
      'Tầng',
      'GlobalId',
      'Mã ĐM chính',
      'Thể tích (m³)',
      'Diện tích (m²)',
      'Ván khuôn (m²)',
      'Ván khuôn (100m²)',
      'Mã ĐM VK',
      'Cốt thép (kg)',
      'Thành tiền cấu kiện (VNĐ)',
      'Diễn giải / Nguồn đo',
    ],
    ...elementQtoDetails.map((r) => [
      r.index,
      r.ifcLabel,
      r.ifcType,
      r.name,
      r.storey || '—',
      r.globalId || '',
      r.mainCode || '',
      r.netVolume,
      r.netArea,
      r.formworkM2,
      r.formwork100m2,
      r.formworkCode || '',
      r.steelKg,
      r.totalCost,
      r.formulaNote || r.source || '',
    ]),
  ];
  const wsEl = XLSX.utils.aoa_to_sheet(elRows);
  wsEl['!cols'] = [
    { wch: 6 },
    { wch: 14 },
    { wch: 20 },
    { wch: 36 },
    { wch: 14 },
    { wch: 24 },
    { wch: 12 },
    { wch: 13 },
    { wch: 13 },
    { wch: 14 },
    { wch: 15 },
    { wch: 11 },
    { wch: 13 },
    { wch: 18 },
    { wch: 46 },
  ];
  XLSX.utils.book_append_sheet(wb, wsEl, 'ChiTietTungCauKien');

  return wb;
}

/**
 * Dựng dữ liệu xem trước Excel: tên sheet, các dòng và độ rộng cột.
 * @param {object} data dữ liệu báo cáo
 * @returns {Array<{name:string, rows:Array<Array<string|number>>, widths:number[]}>}
 */
export function buildWorkbookPreview(data) {
  const wb = buildWorkbook(data);
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: false,
    });
    const widths = (ws['!cols'] || []).map((col) => Number(col?.wch) || 12);
    return { name, rows, widths };
  });
}

/**
 * Ghi báo cáo ra thư mục output (mặc định bim tc/output).
 * @returns {{mdFile:string, xlsxFile:string, jsonFile:string, mdPath:string, xlsxPath:string, jsonPath:string, generatedAt:string, total:number}}
 */
export function writeReportFiles(data, outDir = OUTPUT_DIR, options = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const generatedAt = data.generatedAt || new Date().toLocaleString('vi-VN');
  const payload = { ...data, generatedAt };
  const base = sanitizeBaseName(data.fileName);
  const stamp = timestampNow();
  const formats = Array.isArray(options.formats) ? new Set(options.formats) : null;
  const wantMd = !formats || formats.has('md');
  const wantXlsx = !formats || formats.has('xlsx');
  const wantJson = !formats || formats.has('json');

  const result = { generatedAt, total: payload.total };
  if (wantMd) {
    result.mdFile = `${base}-${stamp}.md`;
    result.mdPath = path.join(outDir, result.mdFile);
    fs.writeFileSync(result.mdPath, buildMarkdownReport(payload), 'utf8');
  }
  if (wantXlsx) {
    result.xlsxFile = `${base}-${stamp}.xlsx`;
    result.xlsxPath = path.join(outDir, result.xlsxFile);
    XLSX.writeFile(buildWorkbook(payload), result.xlsxPath);
  }
  if (wantJson) {
    result.jsonFile = `${base}-${stamp}.json`;
    result.jsonPath = path.join(outDir, result.jsonFile);
    fs.writeFileSync(
      result.jsonPath,
      JSON.stringify(
        {
          fileName: payload.fileName,
          generatedAt,
          summary: payload.summary,
          quantities: payload.quantities,
          boq: payload.boq,
          total: payload.total,
        },
        null,
        2
      ),
      'utf8'
    );
  }
  return result;
}
