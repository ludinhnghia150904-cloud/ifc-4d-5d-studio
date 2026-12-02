// Chuẩn BCF 2.1 (BIM Collaboration Format .bcfzip): lưu trữ, đọc/ghi ZIP + XML + snapshot.
// Thuần Node.js (dùng node:zlib & node:crypto), không cần cài thêm dependency ngoài.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

// ---------------- CRC32 & ZIP (PKZIP Store/Deflate) ----------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Đóng gói danh sách file thành Buffer .zip/.bcfzip chuẩn.
 * @param {Array<{name:string, data:Buffer|string}>} entries
 * @returns {Buffer}
 */
export function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(String(entry.name).replace(/\\/g, '/'), 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8');
    const compressed = zlib.deflateRawSync(raw);
    const useDeflate = compressed.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : raw;
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x5421, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, payload);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x5421, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

/**
 * Giải nén file ZIP/.bcfzip thành Map<entryName, Buffer>.
 * Hỗ trợ Store (0) và Deflate (8).
 */
export function parseZipBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error('File ZIP/BCF không hợp lệ.');
  }

  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Không tìm thấy cấu trúc ZIP (EOCD).');

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const files = new Map();

  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > buffer.length || buffer.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('Central Directory ZIP bị lỗi.');
    }
    const method = buffer.readUInt16LE(ptr + 10);
    const compSize = buffer.readUInt32LE(ptr + 20);
    const nameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    const localHeaderOffset = buffer.readUInt32LE(ptr + 42);
    const name = buffer.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8').replace(/\\/g, '/');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compData = buffer.subarray(dataStart, dataStart + compSize);

    let out;
    if (method === 0) {
      out = Buffer.from(compData);
    } else if (method === 8) {
      out = zlib.inflateRawSync(compData);
    } else {
      throw new Error(`Không hỗ trợ thuật toán nén ZIP #${method} cho ${name}`);
    }
    files.set(name, out);
  }
  return files;
}

// ---------------- XML Helpers ----------------
function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(str) {
  return String(str ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTagText(xml, tagName) {
  const m = xml.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i'));
  return m ? unescapeXml(m[1].trim()) : '';
}

function extractAttr(tagString, attrName) {
  const m = tagString.match(new RegExp(`${attrName}=["']([^"']*)["']`, 'i'));
  return m ? unescapeXml(m[1]) : '';
}

function extractVec3(xml, parentTag) {
  const block = xml.match(new RegExp(`<${parentTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${parentTag}>`, 'i'));
  if (!block) return null;
  const x = Number(extractTagText(block[1], 'X'));
  const y = Number(extractTagText(block[1], 'Y'));
  const z = Number(extractTagText(block[1], 'Z'));
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

// Chuyển đổi hệ tọa độ Three.js (Y-up) <-> BCF/IFC (Z-up)
export function threeToBcfVec([x, y, z]) {
  return [Number(x) || 0, -(Number(z) || 0), Number(y) || 0];
}

export function bcfToThreeVec([x, y, z]) {
  return [Number(x) || 0, Number(z) || 0, -(Number(y) || 0)];
}

function normalizeVec([x, y, z]) {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

// ---------------- Topic Store ----------------
export function readTopics(bcfFile) {
  try {
    const raw = JSON.parse(fs.readFileSync(bcfFile, 'utf8'));
    return Array.isArray(raw.topics) ? raw.topics : [];
  } catch {
    return [];
  }
}

export function writeTopics(bcfFile, topics) {
  fs.mkdirSync(path.dirname(bcfFile), { recursive: true });
  fs.writeFileSync(bcfFile, JSON.stringify({ version: '2.1', updatedAt: new Date().toISOString(), topics }, null, 2), 'utf8');
}

export function saveSnapshotDataUrl(dataUrl, snapshotDir, guid) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
  if (!match) return null;
  const ext = match[1].toLowerCase() === 'png' ? 'png' : 'jpg';
  const fileName = `${guid}.${ext}`;
  fs.mkdirSync(snapshotDir, { recursive: true });
  fs.writeFileSync(path.join(snapshotDir, fileName), Buffer.from(match[2], 'base64'));
  return fileName;
}

export function buildBcfTopic(payload, snapshotDir) {
  const guid = payload.guid || crypto.randomUUID();
  const now = new Date().toISOString();
  const snapshotFile = payload.snapshotDataUrl
    ? saveSnapshotDataUrl(payload.snapshotDataUrl, snapshotDir, guid)
    : payload.snapshotFile || null;

  const comments = Array.isArray(payload.comments)
    ? payload.comments
    : payload.comment
      ? [{ guid: crypto.randomUUID(), date: now, author: payload.author || 'Kỹ sư BIM', comment: String(payload.comment) }]
      : [];

  return {
    guid,
    viewpointGuid: payload.viewpointGuid || crypto.randomUUID(),
    title: String(payload.title || 'Ghi chú hiện trường').trim(),
    description: String(payload.description || '').trim(),
    topicType: payload.topicType || 'Error',
    topicStatus: payload.topicStatus || 'Open',
    priority: payload.priority || 'Normal',
    author: String(payload.author || 'Kỹ sư BIM').trim(),
    assignedTo: String(payload.assignedTo || '').trim(),
    modelName: String(payload.modelName || '').trim(),
    ifcProjectGuid: String(payload.ifcProjectGuid || '').trim(),
    elementGlobalIds: [...new Set((payload.elementGlobalIds || []).filter(Boolean).map(String))],
    elementNames: Array.isArray(payload.elementNames) ? payload.elementNames.slice(0, 30) : [],
    camera: payload.camera || null,
    snapshotFile,
    creationDate: payload.creationDate || now,
    modifiedDate: now,
    comments,
  };
}

// ---------------- Export BCF 2.1 (.bcfzip) ----------------
function buildViewpointXml(topic) {
  const vpGuid = escapeXml(topic.viewpointGuid || crypto.randomUUID());
  const guids = topic.elementGlobalIds || [];

  const selectionXml = guids.length
    ? `<Selection>\n${guids.map((g) => `      <Component IfcGuid="${escapeXml(g)}" />`).join('\n')}\n    </Selection>`
    : '';

  let camXml = '';
  if (topic.camera && Array.isArray(topic.camera.position) && Array.isArray(topic.camera.target)) {
    const pos = threeToBcfVec(topic.camera.position);
    const tgt = threeToBcfVec(topic.camera.target);
    const dir = normalizeVec([tgt[0] - pos[0], tgt[1] - pos[1], tgt[2] - pos[2]]);
    const up = Array.isArray(topic.camera.up) ? normalizeVec(threeToBcfVec(topic.camera.up)) : [0, 0, 1];
    const fov = Number(topic.camera.fov) || 45;
    camXml = `
  <PerspectiveCamera>
    <CameraViewPoint>
      <X>${pos[0].toFixed(4)}</X>
      <Y>${pos[1].toFixed(4)}</Y>
      <Z>${pos[2].toFixed(4)}</Z>
    </CameraViewPoint>
    <CameraDirection>
      <X>${dir[0].toFixed(6)}</X>
      <Y>${dir[1].toFixed(6)}</Y>
      <Z>${dir[2].toFixed(6)}</Z>
    </CameraDirection>
    <CameraUpVector>
      <X>${up[0].toFixed(6)}</X>
      <Y>${up[1].toFixed(6)}</Y>
      <Z>${up[2].toFixed(6)}</Z>
    </CameraUpVector>
    <FieldOfView>${fov}</FieldOfView>
  </PerspectiveCamera>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<VisualizationInfo Guid="${vpGuid}">
  <Components>
    <ViewSetupHints SpacesVisible="false" SpaceBoundariesVisible="false" OpeningsVisible="false" />
    ${selectionXml}
    <Visibility DefaultVisibility="true" />
  </Components>${camXml}
</VisualizationInfo>
`;
}

function buildMarkupXml(topic, index, hasSnapshot) {
  const vpFile = 'viewpoint.bcfv';
  const snapFile = hasSnapshot ? 'snapshot.png' : '';
  const projectAttr = topic.ifcProjectGuid ? ` IfcProject="${escapeXml(topic.ifcProjectGuid)}"` : '';
  const commentsXml = (topic.comments || [])
    .map(
      (c) => `  <Comment Guid="${escapeXml(c.guid || crypto.randomUUID())}">
    <Date>${escapeXml(c.date || topic.creationDate)}</Date>
    <Author>${escapeXml(c.author || topic.author || 'BIM User')}</Author>
    <Comment>${escapeXml(c.comment || '')}</Comment>
    <Viewpoint Guid="${escapeXml(topic.viewpointGuid)}" />
  </Comment>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Markup>
  <Header>
    <File${projectAttr}>
      <Filename>${escapeXml(topic.modelName || 'model.ifc')}</Filename>
      <Date>${escapeXml(topic.creationDate)}</Date>
    </File>
  </Header>
  <Topic Guid="${escapeXml(topic.guid)}" TopicType="${escapeXml(topic.topicType)}" TopicStatus="${escapeXml(topic.topicStatus)}">
    <Title>${escapeXml(topic.title)}</Title>
    <Priority>${escapeXml(topic.priority || 'Normal')}</Priority>
    <Index>${index}</Index>
    <CreationDate>${escapeXml(topic.creationDate)}</CreationDate>
    <CreationAuthor>${escapeXml(topic.author || 'BIM User')}</CreationAuthor>
    <ModifiedDate>${escapeXml(topic.modifiedDate || topic.creationDate)}</ModifiedDate>
    ${topic.assignedTo ? `<AssignedTo>${escapeXml(topic.assignedTo)}</AssignedTo>` : ''}
    <Description>${escapeXml(topic.description || '')}</Description>
  </Topic>
${commentsXml}
  <Viewpoints Guid="${escapeXml(topic.viewpointGuid)}">
    <Viewpoint>${vpFile}</Viewpoint>
    ${snapFile ? `<Snapshot>${snapFile}</Snapshot>` : ''}
  </Viewpoints>
</Markup>
`;
}

export function exportBcfZip(topics, snapshotDir) {
  const entries = [
    {
      name: 'bcf.version',
      data: `<?xml version="1.0" encoding="UTF-8"?>\n<Version VersionId="2.1">\n  <DetailedVersion>2.1</DetailedVersion>\n</Version>\n`,
    },
  ];

  topics.forEach((topic, idx) => {
    const prefix = topic.guid;
    let snapBuf = null;
    if (topic.snapshotFile) {
      const snapPath = path.join(snapshotDir, path.basename(topic.snapshotFile));
      if (fs.existsSync(snapPath)) snapBuf = fs.readFileSync(snapPath);
    }
    entries.push({ name: `${prefix}/markup.bcf`, data: buildMarkupXml(topic, idx + 1, Boolean(snapBuf)) });
    entries.push({ name: `${prefix}/viewpoint.bcfv`, data: buildViewpointXml(topic) });
    if (snapBuf) entries.push({ name: `${prefix}/snapshot.png`, data: snapBuf });
  });

  return createZipBuffer(entries);
}

// ---------------- Import BCF 2.1 (.bcfzip) ----------------
export function importBcfZip(zipBuffer, snapshotDir) {
  const files = parseZipBuffer(zipBuffer);
  const topicDirs = new Set();
  for (const name of files.keys()) {
    const parts = name.split('/');
    if (parts.length >= 2 && /markup\.bcf$/i.test(parts[1])) {
      topicDirs.add(parts[0]);
    }
  }
  if (topicDirs.size === 0) {
    throw new Error('File .bcfzip không chứa topic (markup.bcf) nào hợp lệ.');
  }

  const imported = [];
  for (const dir of topicDirs) {
    const markupXml = files.get(`${dir}/markup.bcf`)?.toString('utf8') || '';
    const topicTagMatch = markupXml.match(/<Topic\b([^>]*)>/i);
    const topicAttrStr = topicTagMatch ? topicTagMatch[1] : '';
    const guid = extractAttr(topicAttrStr, 'Guid') || dir || crypto.randomUUID();
    const topicType = extractAttr(topicAttrStr, 'TopicType') || 'Info';
    const topicStatus = extractAttr(topicAttrStr, 'TopicStatus') || 'Open';

    const headerFileMatch = markupXml.match(/<File\b([^>]*)>/i);
    const ifcProjectGuid = headerFileMatch ? extractAttr(headerFileMatch[1], 'IfcProject') : '';
    const modelName = extractTagText(markupXml, 'Filename');

    const title = extractTagText(markupXml, 'Title') || `BCF Topic ${guid.slice(0, 8)}`;
    const description = extractTagText(markupXml, 'Description');
    const priority = extractTagText(markupXml, 'Priority') || 'Normal';
    const author = extractTagText(markupXml, 'CreationAuthor') || 'External BIM';
    const assignedTo = extractTagText(markupXml, 'AssignedTo');
    const creationDate = extractTagText(markupXml, 'CreationDate') || new Date().toISOString();

    const comments = [];
    for (const cm of markupXml.matchAll(/<Comment\b([^>]*)>([\s\S]*?)<\/Comment>/gi)) {
      comments.push({
        guid: extractAttr(cm[1], 'Guid') || crypto.randomUUID(),
        date: extractTagText(cm[2], 'Date') || creationDate,
        author: extractTagText(cm[2], 'Author') || author,
        comment: extractTagText(cm[2], 'Comment'),
      });
    }

    // Tìm tên viewpoint & snapshot (fallback về viewpoint.bcfv / snapshot.png)
    const vpRefName = extractTagText(markupXml, 'Viewpoint') || 'viewpoint.bcfv';
    const snapRefName = extractTagText(markupXml, 'Snapshot') || 'snapshot.png';
    const vpEntry = files.get(`${dir}/${vpRefName}`) || files.get(`${dir}/viewpoint.bcfv`);
    const snapEntry = files.get(`${dir}/${snapRefName}`) || files.get(`${dir}/snapshot.png`);

    let viewpointGuid = crypto.randomUUID();
    let elementGlobalIds = [];
    let camera = null;

    if (vpEntry) {
      const vpXml = vpEntry.toString('utf8');
      const vpRoot = vpXml.match(/<VisualizationInfo\b([^>]*)>/i);
      if (vpRoot) viewpointGuid = extractAttr(vpRoot[1], 'Guid') || viewpointGuid;

      const selMatch = vpXml.match(/<Selection>([\s\S]*?)<\/Selection>/i);
      if (selMatch) {
        for (const comp of selMatch[1].matchAll(/<Component\b([^>]*)\/?>/gi)) {
          const ifcGuid = extractAttr(comp[1], 'IfcGuid');
          if (ifcGuid) elementGlobalIds.push(ifcGuid);
        }
      }

      const camPosBcf = extractVec3(vpXml, 'CameraViewPoint');
      const camDirBcf = extractVec3(vpXml, 'CameraDirection');
      const camUpBcf = extractVec3(vpXml, 'CameraUpVector');
      const fov = Number(extractTagText(vpXml, 'FieldOfView')) || 45;

      if (camPosBcf && camDirBcf) {
        const dirNorm = normalizeVec(camDirBcf);
        const tgtBcf = [camPosBcf[0] + dirNorm[0] * 10, camPosBcf[1] + dirNorm[1] * 10, camPosBcf[2] + dirNorm[2] * 10];
        camera = {
          position: bcfToThreeVec(camPosBcf),
          target: bcfToThreeVec(tgtBcf),
          up: camUpBcf ? normalizeVec(bcfToThreeVec(camUpBcf)) : [0, 1, 0],
          fov,
        };
      }
    }

    let snapshotFile = null;
    if (snapEntry) {
      const ext = /\.jpe?g$/i.test(snapRefName) ? 'jpg' : 'png';
      snapshotFile = `${guid}.${ext}`;
      fs.mkdirSync(snapshotDir, { recursive: true });
      fs.writeFileSync(path.join(snapshotDir, snapshotFile), snapEntry);
    }

    imported.push({
      guid,
      viewpointGuid,
      title,
      description,
      topicType,
      topicStatus,
      priority,
      author,
      assignedTo,
      modelName,
      ifcProjectGuid,
      elementGlobalIds: [...new Set(elementGlobalIds)],
      elementNames: [],
      camera,
      snapshotFile,
      creationDate,
      modifiedDate: new Date().toISOString(),
      comments,
    });
  }

  return imported;
}
