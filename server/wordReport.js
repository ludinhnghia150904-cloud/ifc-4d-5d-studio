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
    total,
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
        ['Tổng thể tích bê tông', `${formatNumberVi(quantities.totals.volume)} m³`],
        ['Tổng diện tích bề mặt', `${formatNumberVi(quantities.totals.area)} m²`],
        ['Khối lượng thép ước lượng', `${formatNumberVi(quantities.totals.steelKg)} kg`],
        ['Trọng lượng thép ước lượng', `${formatNumberVi(quantities.totals.steelKn)} kN`],
        ['Số phương pháp thi công', formatNumberVi(methods.length, 0)],
        ['Tổng dự toán', formatVnd(total)],
      ],
      ['left', 'right']
    ),

    heading('2. CƠ SỞ VÀ PHƯƠNG PHÁP TÍNH'),
    para(
      'Khối lượng được trích xuất trực tiếp từ hình học của mô hình IFC. Tọa độ đỉnh được đổi về hệ mét theo đơn vị chiều dài khai báo trong IfcUnitAssignment.'
    ),
    para(
      'Thể tích cấu kiện được tính theo định lý phân kỳ trên lưới tam giác; diện tích là tổng diện tích các tam giác bề mặt. Đơn vị thể tích là m³, diện tích là m².'
    ),
    para(
      'Khối lượng thép là giá trị ước lượng theo hệ số kg thép trên mỗi m³ bê tông của từng loại cấu kiện, dùng để tham khảo và không thay thế bảng thống kê thép chi tiết.'
    ),
    para(
      `Đơn giá sử dụng để lập dự toán: ${rates.ghi_chu || 'bảng đơn giá mẫu, cần thay bằng đơn giá thực tế của dự án.'}`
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
    heading('5. KHỐI LƯỢNG THEO CÔNG TÁC'),
    makeTable(
      ['Công tác', 'Đơn vị', 'Khối lượng', 'Thép (kg)', 'Thép (kN)'],
      quantities.byWork.map((row) => [
        row.work,
        row.unit,
        formatNumberVi(row.quantity),
        formatNumberVi(row.steelKg),
        formatNumberVi(row.steelKn),
      ]),
      ['left', 'center', 'right', 'right', 'right']
    )
  );

  const detail = [
    heading('6. BẢNG CẤU KIỆN VÀ DỰ TOÁN CHI TIẾT'),
    para(
      'Thành tiền từng cấu kiện = khối lượng công tác × đơn giá công tác + khối lượng thép ước lượng × đơn giá thép. Đơn vị: m³, m², cái, kg, VNĐ.'
    ),
    makeTable(
      ['STT', 'Tên cấu kiện', 'IfcClass', 'Tầng', 'V (m³)', 'A (m²)', 'Công tác', 'KL', 'ĐVT', 'Thép (kg)', 'Thành tiền (VNĐ)'],
      elementEstimates.map((row) => [
        row.index,
        row.name || '(không tên)',
        row.ifcType,
        row.storey || '—',
        formatNumberVi(row.volume),
        formatNumberVi(row.area),
        row.work,
        formatNumberVi(row.quantity),
        row.unit,
        formatNumberVi(row.steelKg),
        formatNumberVi(row.cost, 0),
      ]),
      ['right', 'left', 'left', 'left', 'right', 'right', 'left', 'right', 'center', 'right', 'right'],
      16
    ),
    new Paragraph({
      spacing: { before: 160, after: 120 },
      alignment: AlignmentType.RIGHT,
      children: [
        new TextRun({
          text: `Tổng dự toán chi tiết: ${formatVnd(elementEstimates.reduce((sum, row) => sum + row.cost, 0))}`,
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
