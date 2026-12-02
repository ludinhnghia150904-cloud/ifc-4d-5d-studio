// Chuyển nội dung word/document.xml của file .docx thành HTML để xem trước.
// Hỗ trợ đoạn văn, tiêu đề, chữ đậm/nghiêng, bảng và ngắt trang do thư viện docx tạo.
import { extractZipEntry } from './methods.js';

const BLOCK_RE = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g;
const ROW_RE = /<w:tr\b[\s\S]*?<\/w:tr>/g;
const CELL_RE = /<w:tc\b[\s\S]*?<\/w:tc>/g;
const PARA_RE = /<w:p\b[\s\S]*?<\/w:p>/g;
const RUN_RE = /<w:r\b[\s\S]*?<\/w:r>/g;
const TEXT_RE = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;

/** Giải mã các thực thể XML thường gặp trong tài liệu Word. */
export function decodeXml(text) {
  return String(text)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

/** Thoát ký tự HTML để chèn nội dung Word vào trang xem trước an toàn. */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function textOf(xml) {
  let text = '';
  for (const match of xml.matchAll(TEXT_RE)) text += decodeXml(match[1]);
  return text;
}

function runToHtml(run) {
  let text = textOf(run);
  if (!text) {
    if (/<w:tab\b/.test(run)) return '&nbsp;&nbsp;&nbsp;&nbsp;';
    if (/<w:br\b/.test(run)) return '<br>';
    return '';
  }
  let html = escapeHtml(text);
  if (/<w:b(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(run)) html = `<strong>${html}</strong>`;
  if (/<w:i(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(run)) html = `<em>${html}</em>`;
  const size = /<w:sz\b[^>]*w:val="(\d+)"/.exec(run);
  if (size) html = `<span style="font-size:${Number(size[1]) / 2}pt">${html}</span>`;
  return html;
}

function paragraphToHtml(block) {
  const heading = /<w:pStyle\b[^>]*w:val="Heading([1-6])"/.exec(block);
  const level = heading ? Math.min(3, Number(heading[1])) : 0;
  const hasPageBreak = /<w:br\b[^>]*w:type="page"/.test(block);
  const align = /<w:jc\b[^>]*w:val="(center|right|both|justify|left)"/.exec(block);
  const alignClass = align
    ? ` class="align-${align[1] === 'both' ? 'justify' : align[1]}"`
    : '';
  let inner = '';
  for (const run of block.match(RUN_RE) || []) inner += runToHtml(run);
  inner = inner.trim();

  const tag = level > 0 ? `h${level}` : 'p';
  let html = inner ? `<${tag}${alignClass}>${inner}</${tag}>` : '<p class="empty">&nbsp;</p>';
  if (hasPageBreak) html += '<div class="page-break"></div>';
  return html;
}

function cellToHtml(cell) {
  const paragraphs = cell.match(PARA_RE) || [];
  if (paragraphs.length === 0) return escapeHtml(textOf(cell)) || '&nbsp;';
  return paragraphs
    .map((paragraph) => {
      let inner = '';
      for (const run of paragraph.match(RUN_RE) || []) inner += runToHtml(run);
      return inner.trim() || '&nbsp;';
    })
    .join('<br>');
}

function tableToHtml(block) {
  const rows = block.match(ROW_RE) || [];
  const head = [];
  const body = [];

  for (const row of rows) {
    const cells = (row.match(CELL_RE) || []).map((cell) => cellToHtml(cell));
    if (cells.length === 0) continue;
    const isHeader = /<w:tblHeader\b/.test(row);
    if (isHeader) {
      head.push(`<tr>${cells.map((cell) => `<th>${cell}</th>`).join('')}</tr>`);
    } else {
      body.push(`<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`);
    }
  }

  let html = '<table>';
  if (head.length > 0) html += `<thead>${head.join('')}</thead>`;
  if (body.length > 0) html += `<tbody>${body.join('')}</tbody>`;
  html += '</table>';
  return html;
}

/** Chuyển XML của Word thành một đoạn HTML (không gồm thẻ html/body). */
export function docxXmlToHtml(xml) {
  const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/.exec(xml);
  const body = bodyMatch ? bodyMatch[1] : xml;
  const blocks = body.match(BLOCK_RE) || [];
  return blocks
    .map((block) => (block.startsWith('<w:tbl') ? tableToHtml(block) : paragraphToHtml(block)))
    .join('\n');
}

/** Đọc file .docx (buffer) và trả về HTML xem trước. */
export function docxToHtml(buffer) {
  const xml = extractZipEntry(buffer, 'word/document.xml');
  if (!xml) throw new Error('Không đọc được nội dung word/document.xml trong file .docx.');
  return docxXmlToHtml(xml.toString('utf8'));
}
