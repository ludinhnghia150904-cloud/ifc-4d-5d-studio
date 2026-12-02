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
  lines.push(`| Tổng thể tích bê tông | ${formatNumberVi(quantities.totals.volume)} m³ |`);
  lines.push(`| Tổng diện tích bề mặt | ${formatNumberVi(quantities.totals.area)} m² |`);
  lines.push(`| Khối lượng thép ước lượng | ${formatNumberVi(quantities.totals.steelKg)} kg |`);
  lines.push(`| Trọng lượng thép ước lượng | ${formatNumberVi(quantities.totals.steelKn)} kN |`);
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

/** Dựng workbook Excel gồm 3 sheet: TongHop, CongTac, DuToan. */
export function buildWorkbook(data) {
  const { fileName, summary, quantities, boq, total, generatedAt } = data;
  const wb = XLSX.utils.book_new();

  const info = [
    ['BÁO CÁO KHỐI LƯỢNG VÀ DỰ TOÁN'],
    ['File IFC', fileName || ''],
    ['Thời điểm xuất', generatedAt || new Date().toLocaleString('vi-VN')],
    ['Đơn vị chiều dài IFC', summary.lengthUnit?.label || 'm'],
    ['Hệ số về m', summary.lengthUnitScale ?? 1],
    ['Đơn vị báo cáo', 'm, m³, m², kg, kN, VNĐ'],
    [],
    ['Chỉ tiêu', 'Giá trị'],
    ['Số cấu kiện', quantities.totals.count],
    ['Tổng thể tích (m³)', quantities.totals.volume],
    ['Tổng diện tích (m²)', quantities.totals.area],
    ['Khối lượng thép (kg)', quantities.totals.steelKg],
    ['Trọng lượng thép (kN)', quantities.totals.steelKn],
    ['Tổng dự toán (VNĐ)', total],
  ];
  const wsInfo = XLSX.utils.aoa_to_sheet(info);
  wsInfo['!cols'] = [{ wch: 26 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, wsInfo, 'TongHop');

  const typeRows = [
    ['IfcClass', 'Số lượng', 'Thể tích (m³)', 'Diện tích (m²)', 'Thép (kg)', 'Thép (kN)'],
    ...quantities.byType.map((r) => [r.ifcType, r.count, r.volume, r.area, r.steelKg, r.steelKn]),
  ];
  const wsType = XLSX.utils.aoa_to_sheet(typeRows);
  wsType['!cols'] = [{ wch: 24 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsType, 'TheoLoai');

  const workRows = [
    ['Công tác', 'Đơn vị', 'Khối lượng', 'Thép (kg)', 'Thép (kN)'],
    ...quantities.byWork.map((r) => [r.work, r.unit, r.quantity, r.steelKg, r.steelKn]),
  ];
  const wsWork = XLSX.utils.aoa_to_sheet(workRows);
  wsWork['!cols'] = [{ wch: 20 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsWork, 'TheoCongTac');

  const boqRows = [
    ['Mã', 'Mô tả', 'Đơn vị', 'Khối lượng', 'Đơn giá (VNĐ)', 'Thành tiền (VNĐ)'],
    ...boq.map((r) => [r.ma, r.mo_ta, r.don_vi, r.khoi_luong, r.don_gia, r.thanh_tien]),
    ['', 'Tổng cộng', '', '', '', total],
  ];
  const wsBoq = XLSX.utils.aoa_to_sheet(boqRows);
  wsBoq['!cols'] = [{ wch: 16 }, { wch: 46 }, { wch: 8 }, { wch: 14 }, { wch: 16 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsBoq, 'DuToan');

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
