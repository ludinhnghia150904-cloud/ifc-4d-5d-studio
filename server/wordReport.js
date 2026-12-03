// Xuất thuyết minh (khối lượng - dự toán - tiến độ) ra file Word .docx.
// Đơn vị: m, m³, m², kg, kN, VNĐ.
import fs from 'node:fs';
import path from 'node:path';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  PageBreak,
  PageOrientation,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { OUTPUT_DIR } from './config.js';
import { formatNumberVi, formatVnd, sanitizeBaseName, timestampNow } from './report.js';
import { summarizeSchedule, taskStatus, taskProgress } from '../client/src/core/schedule.js';

const STATUS_LABEL = {
  planned: 'Chưa thi công',
  active: 'Đang thi công',
  done: 'Hoàn thành',
};

const FONT = 'Times New Roman';

function heading(text, level = HeadingLevel.HEADING_1) {
  return new Paragraph({ text, heading: level, spacing: { before: 240, after: 120 } });
}

function para(text, options = {}) {
  return new Paragraph({
    spacing: { after: 100 },
    children: [new TextRun({ text, font: FONT, size: 24, ...options })],
  });
}

function bullet(text) {
  return new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 60 },
    children: [new TextRun({ text, font: FONT, size: 24 })],
  });
}

function alignOf(mode) {
  if (mode === 'right') return AlignmentType.RIGHT;
  if (mode === 'center') return AlignmentType.CENTER;
  return AlignmentType.LEFT;
}

function makeTable(headers, rows, aligns = [], fontSize = 20) {
  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map(
      (text) =>
        new TableCell({
          shading: { fill: 'D9E2F3' },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [new TextRun({ text: String(text), bold: true, font: FONT, size: fontSize })],
            }),
          ],
        })
    ),
  });

  const bodyRows = rows.map(
    (row) =>
      new TableRow({
        children: row.map(
          (value, i) =>
            new TableCell({
              children: [
                new Paragraph({
                  alignment: alignOf(aligns[i]),
                  children: [new TextRun({ text: String(value ?? ''), font: FONT, size: fontSize })],
                }),
              ],
            })
        ),
      })
  );

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [headerRow, ...bodyRows],
  });
}

function sizeKb(size) {
  return `${Math.max(1, Math.round((Number(size) || 0) / 1024))} KB`;
}

const PORTRAIT = {
  page: {
    size: { width: 11906, height: 16838 },
    margin: { top: 1134, right: 1134, bottom: 1134, left: 1701 },
  },
};

const LANDSCAPE = {
  page: {
    size: { width: 16838, height: 11906, orientation: PageOrientation.LANDSCAPE },
    margin: { top: 850, right: 850, bottom: 850, left: 850 },
  },
};

/** Dựng nội dung thuyết minh Word. */
export function buildWordDocument(data) {
  const {
    fileName,
    generatedAt,
    summary,
    quantities,
    boq,
    elementEstimates = [],
    elementQtoDetails = [],
    total,
    summary206 = null,
    hasRealRebar = false,
    realRebarCount = 0,
    schedule,
    currentDate,
    rates = {},
    methods = [],
  } = data;

  const unitLabel = summary.lengthUnit?.label || 'm';
  const progress = schedule ? summarizeSchedule(schedule, currentDate) : null;

  const intro = [
    new Paragraph({
      spacing: { before: 2600, after: 200 },
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: 'THUYẾT MINH', bold: true, font: FONT, size: 48 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({ text: 'KHỐI LƯỢNG - DỰ TOÁN - TIẾN ĐỘ THI CÔNG', bold: true, font: FONT, size: 32 }),
      ],
    }),
    new Paragraph({
      spacing: { before: 800 },
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: fileName || '', italics: true, font: FONT, size: 28 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: 'Lập tự động từ mô hình thông tin công trình (IFC)', font: FONT, size: 24 })],
    }),
    new Paragraph({
      spacing: { before: 1200 },
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: `Ngày lập: ${generatedAt}`, font: FONT, size: 24 })],
    }),
    new Paragraph({ children: [new PageBreak()] }),

    heading('1. THÔNG TIN CHUNG'),
    makeTable(
      ['Chỉ tiêu', 'Giá trị'],
      [
        ['Tên file IFC', fileName || '—'],
        ['Số cấu kiện', formatNumberVi(quantities.totals.count, 0)],
        ['Đơn vị chiều dài trong IFC', `${unitLabel} (hệ số ${formatNumberVi(summary.lengthUnitScale ?? 1, 6)} về m)`],
        ['Tổng thể tích bê tông thực tế', `${formatNumberVi(quantities.totals.concreteVolume ?? quantities.totals.volume)} m³`],
        [
          hasRealRebar ? `Khối lượng thép thực tế (${formatNumberVi(realRebarCount, 0)} thanh IFC)` : 'Khối lượng thép ước lượng (hệ số)',
          `${formatNumberVi(quantities.totals.steelKg)} kg (${formatNumberVi(quantities.totals.steelKg / 1000)} tấn)`,
        ],
        [
          hasRealRebar ? 'Trọng lượng thép thực tế' : 'Trọng lượng thép ước lượng',
          `${formatNumberVi(quantities.totals.steelKn)} kN`,
        ],
        ['Số phương pháp thi công', formatNumberVi(methods.length, 0)],
        ['Tổng dự toán', formatVnd(total)],
      ],
      ['left', 'right']
    ),

    heading('2. CƠ SỞ PHÁP LÝ VÀ PHƯƠNG PHÁP TÍNH'),
    para(
      `Căn cứ pháp lý: ${summary206?.legalBasis || 'Nghị định 206/2026/NĐ-CP; Thông tư 36/2026/TT-BXD; Định mức Thông tư 12/2021/TT-BXD & 09/2024/TT-BXD'}.`
    ),
    para(
      `Bảng giá áp dụng: ${summary206?.priceBasis || rates.ghi_chu || 'Công bố giá Sở Xây dựng'}.`
    ),
    para(
      'Đo bóc khối lượng tuân thủ Thông tư 36/2026/TT-BXD: ưu tiên trích xuất NetVolume, NetArea, Length từ Qto_*BaseQuantities, fallback về lưới Mesh 3D quy đổi mét; đơn vị chuẩn định mức gồm bê tông (m³), ván khuôn (100m²), cốt thép (tấn), xây/trát/sơn (m²). Trường hợp mô hình IFC chưa dựng chi tiết thép/ván khuôn sẽ áp dụng hệ số quy đổi phụ trợ và ghi chú rõ "ước tính theo hệ số".'
    ),
    para(
      'Tiến độ thi công được sinh tự động: nhóm cấu kiện theo tầng và loại cấu kiện, xếp tuần tự theo dây chuyền thi công, thời lượng tính từ khối lượng và năng suất mặc định, bỏ ngày Thứ 7 và Chủ nhật.'
    ),

    heading('3. PHƯƠNG PHÁP THI CÔNG'),
  ];

  if (methods.length === 0) {
    intro.push(para('Chưa đính kèm file phương pháp thi công. Có thể bổ sung tối đa 5 file trong mục mô phỏng tiến độ 4D của ứng dụng.'));
  } else {
    intro.push(para(`Đã đính kèm ${methods.length} file phương pháp thi công (tối đa 5 file):`));
    methods.forEach((method, index) => {
      intro.push(
        new Paragraph({
          spacing: { before: 120, after: 60 },
          children: [
            new TextRun({
              text: `${index + 1}. ${method.name} (${sizeKb(method.size)})`,
              bold: true,
              font: FONT,
              size: 24,
            }),
          ],
        })
      );
      if (method.text) {
        const lines = method.text
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, 40);
        for (const line of lines) intro.push(para(line));
      } else {
        intro.push(para('Nội dung chi tiết: xem file đính kèm.', { italics: true }));
      }
    });
  }

  intro.push(
    heading('4. KHỐI LƯỢNG THEO LOẠI CẤU KIỆN'),
    makeTable(
      ['IfcClass', 'Số lượng', 'Thể tích (m³)', 'Diện tích (m²)', 'Thép (kg)', 'Thép (kN)'],
      quantities.byType.map((row) => [
        row.ifcType,
        formatNumberVi(row.count, 0),
        formatNumberVi(row.volume),
        formatNumberVi(row.area),
        formatNumberVi(row.steelKg),
        formatNumberVi(row.steelKn),
      ]),
      ['left', 'right', 'right', 'right', 'right', 'right']
    ),
    heading('5. ĐO BÓC KHỐI LƯỢNG & DỰ TOÁN CHI TIẾT THEO MÃ HIỆU ĐỊNH MỨC'),
    makeTable(
      ['Mã hiệu ĐM', 'Tên công tác', 'ĐV', 'Khối lượng', 'Căn cứ / Diễn giải', 'Đơn giá (VNĐ)', 'Thành tiền (VNĐ)'],
      boq.map((row) => [
        row.code || row.ma,
        row.mo_ta,
        row.don_vi,
        formatNumberVi(row.khoi_luong),
        row.formulaNote || (row.isEstimated ? 'Ước tính theo hệ số' : 'Đo từ IFC'),
        formatNumberVi(row.don_gia, 0),
        formatNumberVi(row.thanh_tien, 0),
      ]),
      ['left', 'left', 'center', 'right', 'left', 'right', 'right'],
      18
    ),
    ...(summary206
      ? [
          heading('5B. TỔNG HỢP DỰ TOÁN CHI PHÍ XÂY DỰNG (NĐ 206/2026/NĐ-CP)'),
          makeTable(
            ['Khoản mục chi phí', 'Ký hiệu / Tỷ lệ', 'Giá trị (VNĐ)'],
            [
              ['Chi phí Vật liệu (VL)', 'VL', formatVnd(summary206.VL)],
              ['Chi phí Nhân công (NC)', 'NC', formatVnd(summary206.NC)],
              ['Chi phí Máy thi công (M)', 'M', formatVnd(summary206.M)],
              ['Chi phí trực tiếp (T = VL + NC + M)', 'T', formatVnd(summary206.T)],
              ['Chi phí chung', `${summary206.rates?.cpcRate ?? 0}% × T`, formatVnd(summary206.cpc)],
              ['Nhà tạm tại hiện trường', `${summary206.rates?.ntRate ?? 0}% × T`, formatVnd(summary206.nt)],
              ['Chi phí không XĐKL từ thiết kế', `${summary206.rates?.kxdRate ?? 0}% × T`, formatVnd(summary206.kxd)],
              ['Tổng chi phí gián tiếp (GT)', 'GT', formatVnd(summary206.GT)],
              ['Thu nhập chịu thuế tính trước (TL)', `${summary206.rates?.tlRate ?? 0}% × (T+GT)`, formatVnd(summary206.TL)],
              ['Chi phí xây dựng trước thuế', 'T + GT + TL', formatVnd(summary206.G_truoc_thue)],
              ['Thuế GTGT', `${summary206.rates?.vatRate ?? 8}%`, formatVnd(summary206.GTGT)],
              ['TỔNG CHI PHÍ XÂY DỰNG SAU THUẾ (G_xd)', 'T + GT + TL + GTGT', formatVnd(summary206.G_xd)],
            ],
            ['left', 'center', 'right'],
            19
          ),
        ]
      : [])
  );

  const elRowsForWord = elementQtoDetails.length > 0
    ? elementQtoDetails.map((row) => [
        row.index,
        row.ifcLabel || row.ifcType,
        row.name || '(không tên)',
        row.storey || '—',
        row.mainCode || '—',
        formatNumberVi(row.netVolume),
        formatNumberVi(row.netArea),
        formatNumberVi(row.formworkM2),
        formatNumberVi(row.formwork100m2, 4),
        formatNumberVi(row.steelKg),
        formatNumberVi(row.totalCost, 0),
      ])
    : elementEstimates.map((row) => [
        row.index,
        row.ifcType,
        row.name || '(không tên)',
        row.storey || '—',
        row.work,
        formatNumberVi(row.volume),
        formatNumberVi(row.area),
        '—',
        '—',
        formatNumberVi(row.steelKg),
        formatNumberVi(row.cost, 0),
      ]);

  const detail = [
    heading('6. BẢNG KHỐI LƯỢNG & VÁN KHUÔN CHI TIẾT TỪNG CẤU KIỆN'),
    para(
      hasRealRebar
        ? `Chi tiết từng cấu kiện (Cột, Dầm, Sàn, Móng, Tường...): thể tích bê tông (m³), diện tích bề mặt (m²), ván khuôn riêng của cấu kiện (m² & 100m²); cốt thép đo trực tiếp từ ${formatNumberVi(realRebarCount, 0)} thanh IfcReinforcingBar.`
        : 'Chi tiết từng cấu kiện (Cột, Dầm, Sàn, Móng, Tường...): thể tích (m³), diện tích (m²), ván khuôn riêng của từng cấu kiện (m² & 100m²) và thép ước tính theo hệ số.'
    ),
    makeTable(
      ['STT', 'Loại', 'Tên cấu kiện', 'Tầng', 'Mã ĐM', 'V (m³)', 'S (m²)', 'VK (m²)', 'VK (100m²)', 'Thép (kg)', 'Thành tiền (đ)'],
      elRowsForWord,
      ['right', 'left', 'left', 'left', 'center', 'right', 'right', 'right', 'right', 'right', 'right'],
      15
    ),
    new Paragraph({
      spacing: { before: 160, after: 120 },
      alignment: AlignmentType.RIGHT,
      children: [
        new TextRun({
          text: `Tổng chi phí trực tiếp cấu kiện: ${formatVnd((elementQtoDetails.length > 0 ? elementQtoDetails : elementEstimates).reduce((sum, row) => sum + (row.totalCost ?? row.cost ?? 0), 0))}`,
          bold: true,
          font: FONT,
          size: 24,
        }),
      ],
    }),
  ];

  const tail = [];

  if (schedule) {
    tail.push(heading('7. TIẾN ĐỘ THI CÔNG'));
    tail.push(
      para(
        `Tiến độ dự kiến từ ${schedule.projectStart} đến ${schedule.projectEnd}, tổng ${formatNumberVi(
          schedule.totalDays,
          0
        )} ngày lịch (không thi công Thứ 7, Chủ nhật). Tại ngày ${currentDate}: ${progress.done}/${
          progress.total
        } công tác hoàn thành, ${progress.active} công tác đang thi công, tiến độ tổng ${formatNumberVi(
          progress.progress * 100,
          1
        )}%.`
      )
    );
    tail.push(
      makeTable(
        ['STT', 'Công tác', 'Tầng', 'Bắt đầu', 'Kết thúc', 'Ngày', 'Khối lượng', 'ĐV', 'Trạng thái'],
        schedule.tasks.map((task, index) => {
          const status = taskStatus(task, currentDate);
          const percent = Math.round(taskProgress(task, currentDate) * 100);
          return [
            index + 1,
            task.name,
            task.storey || '—',
            task.start,
            task.end,
            task.durationDays,
            task.quantity === null || task.quantity === undefined || task.quantity === ''
              ? '-'
              : formatNumberVi(task.quantity),
            task.unit || '-',
            `${STATUS_LABEL[status]} (${percent}%)`,
          ];
        }),
        ['right', 'left', 'left', 'center', 'center', 'right', 'right', 'center', 'left']
      )
    );
  }

  tail.push(heading('8. DỰ TOÁN TỔNG HỢP'));
  tail.push(
    makeTable(
      ['Mã', 'Mô tả', 'ĐVT', 'Khối lượng', 'Đơn giá (VNĐ)', 'Thành tiền (VNĐ)'],
      boq.map((row) => [
        row.ma,
        row.mo_ta,
        row.don_vi,
        formatNumberVi(row.khoi_luong),
        formatNumberVi(row.don_gia, 0),
        formatNumberVi(row.thanh_tien, 0),
      ]),
      ['left', 'left', 'center', 'right', 'right', 'right']
    )
  );
  tail.push(
    new Paragraph({
      spacing: { before: 160, after: 120 },
      alignment: AlignmentType.RIGHT,
      children: [new TextRun({ text: `Tổng cộng: ${formatVnd(total)}`, bold: true, font: FONT, size: 24 })],
    })
  );

  tail.push(heading('9. GHI CHÚ'));
  tail.push(bullet('Khối lượng và dự toán mang tính tham khảo, cần kiểm tra lại theo hồ sơ thiết kế và định mức áp dụng.'));
  tail.push(bullet('Khối lượng thép là ước lượng theo hệ số, không thay thế bảng thống kê thép chi tiết.'));
  tail.push(bullet('Tiến độ sử dụng năng suất mặc định; có thể hiệu chỉnh năng suất và ngày bắt đầu trong ứng dụng.'));
  tail.push(bullet('Phương pháp thi công do người dùng đính kèm; nội dung file .doc/.pdf được giữ nguyên trong thư mục dữ liệu.'));
  tail.push(bullet('Báo cáo được lập tự động từ mô hình IFC, không thay thế hồ sơ thuyết minh được duyệt.'));

  return new Document({
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 24 },
        },
      },
    },
    sections: [
      { properties: PORTRAIT, children: intro },
      { properties: LANDSCAPE, children: detail },
      { properties: PORTRAIT, children: tail },
    ],
  });
}

/** Tạo buffer .docx từ dữ liệu báo cáo. */
export async function buildWordReport(data) {
  const document = buildWordDocument(data);
  return Packer.toBuffer(document);
}

/**
 * Ghi file thuyết minh .docx vào thư mục output (mặc định bim tc/output).
 * @returns {Promise<{docxFile:string, docxPath:string, generatedAt:string}>}
 */
export async function writeWordReport(data, outDir = OUTPUT_DIR) {
  fs.mkdirSync(outDir, { recursive: true });
  const generatedAt = data.generatedAt || new Date().toLocaleString('vi-VN');
  const buffer = await buildWordReport({ ...data, generatedAt });
  const base = sanitizeBaseName(data.fileName);
  const docxFile = `${base}-thuyet-minh-${timestampNow()}.docx`;
  const docxPath = path.join(outDir, docxFile);
  fs.writeFileSync(docxPath, buffer);
  return { docxFile, docxPath, generatedAt };
}
