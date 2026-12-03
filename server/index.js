// Server Express: lưu file IFC tải lên, tính khối lượng - dự toán, xuất báo cáo MD/Excel.
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import XLSX from 'xlsx';
import {
  BCF_FILE,
  BCF_SNAPSHOT_DIR,
  DATA_DIR,
  METHODS_DIR,
  METHODS_FILE,
  OUTPUT_DIR,
  RATE_FILE,
  ROOT_DIR,
  SAMPLE_IFC,
  SCHEDULE_FILE,
  UPLOAD_DIR,
  PORT,
} from './config.js';
import { buildElementEstimates, computeQuantities, buildBOQ, sumBOQ } from './quantities.js';
import { buildWorkbookPreview, writeReportFiles } from './report.js';
import { buildWordReport, writeWordReport } from './wordReport.js';
import { docxToHtml } from './docxPreview.js';
import { addMethods, listMethods, MAX_METHODS, METHOD_EXTENSIONS, readMethodText, removeMethod } from './methods.js';
import {
  addDays,
  buildAutoSchedule,
  combinedScheduleRange,
  parseIsoDate,
  taskProgress,
  toIsoDate,
  todayIso,
} from '../client/src/core/schedule.js';
import { buildImportedSchedule, SCHEDULE_IMPORT_EXTENSIONS } from './scheduleImport.js';
import { runNaturalLanguageQuery } from './nlQuery.js';
import {
  buildBcfTopic,
  exportBcfZip,
  importBcfZip,
  readTopics,
  writeTopics,
} from './bcf.js';
import { createAuthManager } from './auth.js';
import {
  buildQtoAndBoq,
  importPricesFromBuffer,
  loadEstimateConfig,
  loadNorms,
  loadPrices,
  saveEstimateConfig,
  saveNorms,
  savePrices,
} from './estimation.js';

for (const dir of [UPLOAD_DIR, DATA_DIR, METHODS_DIR, OUTPUT_DIR, BCF_SNAPSHOT_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const SHARE_DIR = path.join(DATA_DIR, 'shares');
const WORKSPACE_FILE = path.join(DATA_DIR, 'active_workspace.json');
const DAILY_REPORTS_FILE = path.join(DATA_DIR, 'daily_reports.json');
const MODEL_STATES_DIR = path.join(DATA_DIR, 'model_states');
fs.mkdirSync(SHARE_DIR, { recursive: true });
fs.mkdirSync(MODEL_STATES_DIR, { recursive: true });

function readWorkspace() {
  try {
    if (fs.existsSync(WORKSPACE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(WORKSPACE_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {
    version: 0,
    updatedAt: null,
    updatedBy: 'Quản trị viên',
    action: 'init',
    model: null,
    schedule: null,
    scheduleSource: '',
    scheduleB: null,
    scheduleBSource: '',
    compareOpen: false,
    unbuiltMode: 'hide',
  };
}

function resolveActorName(req, auth) {
  const sess = auth.getSessionFromReq(req);
  if (sess?.fullName || sess?.username) return sess.fullName || sess.username;
  return isRemoteRequest(req) ? 'Kỹ sư Hiện trường' : 'Quản trị viên';
}

function saveModelState(uploadedName, data) {
  const safe = uploadedName ? safeFileName(uploadedName) : '';
  if (!safe) return;
  try {
    const file = path.join(MODEL_STATES_DIR, `${safe}.json`);
    let prev = {};
    if (fs.existsSync(file)) prev = JSON.parse(fs.readFileSync(file, 'utf8'));
    const next = { ...prev, ...data, uploadedName: safe, updatedAt: new Date().toISOString() };
    fs.writeFileSync(file, JSON.stringify(next), 'utf8');
  } catch {}
}

function readModelState(uploadedName) {
  const safe = uploadedName ? safeFileName(uploadedName) : '';
  if (!safe) return null;
  try {
    const file = path.join(MODEL_STATES_DIR, `${safe}.json`);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  return null;
}

function writeWorkspace(patch, actorLabel = 'Quản trị viên', action = 'update') {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const prev = readWorkspace();
  const next = {
    ...prev,
    ...patch,
    version: (Number(prev.version) || 0) + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: actorLabel || prev.updatedBy || 'Quản trị viên',
    action,
  };
  fs.writeFileSync(WORKSPACE_FILE, JSON.stringify(next), 'utf8');
  if (next.model?.uploadedName) {
    saveModelState(next.model.uploadedName, {
      fileName: next.model.fileName,
      size: next.model.size,
      schedule: next.schedule || null,
      scheduleSource: next.scheduleSource || '',
      scheduleB: next.scheduleB || null,
      scheduleBSource: next.scheduleBSource || '',
      compareOpen: Boolean(next.compareOpen),
    });
  }
  return next;
}

function readDailyReports() {
  try {
    if (fs.existsSync(DAILY_REPORTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DAILY_REPORTS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return { version: Number(parsed.version) || 1, byDate: parsed.byDate || {} };
      }
    }
  } catch {}
  return { version: 1, byDate: {} };
}

function writeDailyReports(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DAILY_REPORTS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

/** Danh sách địa chỉ IPv4 mạng LAN/Wi-Fi của máy chủ (để kỹ sư cùng mạng mở bằng điện thoại). */
export function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const it of list || []) {
      if (it.family === 'IPv4' && !it.internal && !/^169\.254\./.test(it.address)) {
        out.push({ name, address: it.address });
      }
    }
  }
  return out;
}

function isLoopback(addr) {
  const a = String(addr || '');
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

/** Yêu cầu đến từ thiết bị khác (LAN hoặc qua tunnel Internet) chứ không phải máy chủ. */
export function isRemoteRequest(req) {
  if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) return true;
  return !isLoopback(req.socket?.remoteAddress);
}

// Các route chỉ máy chủ/quản trị mới được chỉnh sửa cấu hình hệ thống (còn IFC, tiến độ chung, báo cáo ngày & BCF cho phép cả nhóm đồng bộ).
const REMOTE_WRITE_BLOCK = [
  /^\/api\/rates(\/reset)?$/,
  /^\/api\/methods/,
  /^\/api\/tunnel/,
];

// Quản lý đường hầm Internet (4G/5G) cho điện thoại ngoài công trường.
const activeTunnel = {
  proc: null,
  url: '',
  starting: null,
  error: '',
};

function stopInternetTunnel() {
  if (activeTunnel.proc) {
    try {
      activeTunnel.proc.kill();
    } catch {}
  }
  activeTunnel.proc = null;
  activeTunnel.url = '';
  activeTunnel.starting = null;
}

function startInternetTunnel(port = PORT) {
  if (activeTunnel.url && activeTunnel.proc && !activeTunnel.proc.killed) {
    return Promise.resolve({ ok: true, url: activeTunnel.url });
  }
  if (activeTunnel.starting) return activeTunnel.starting;

  activeTunnel.error = '';
  activeTunnel.starting = new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      activeTunnel.starting = null;
      resolve(res);
    };

    // Sử dụng OpenSSH có sẵn trên Windows 10/11 + khóa ed25519 cục bộ giúp kết nối nhanh (~4s) & giữ cố định tên miền *.app.lhr.life
    const sshBin = fs.existsSync('C:\\Windows\\System32\\OpenSSH\\ssh.exe')
      ? 'C:\\Windows\\System32\\OpenSSH\\ssh.exe'
      : 'ssh';
    const keygenBin = fs.existsSync('C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe')
      ? 'C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe'
      : 'ssh-keygen';
    const sshDir = path.join(os.homedir(), '.ssh');
    const tunnelKeyPath = path.join(sshDir, 'ifc_studio_ed25519');

    let useKey = fs.existsSync(tunnelKeyPath);
    if (!useKey) {
      try {
        fs.mkdirSync(sshDir, { recursive: true });
        execFileSync(keygenBin, ['-t', 'ed25519', '-N', '', '-f', tunnelKeyPath], { windowsHide: true });
        useKey = fs.existsSync(tunnelKeyPath);
      } catch {}
    }

    const sshArgs = useKey
      ? [
          '-T',
          '-i', tunnelKeyPath,
          '-o', 'IdentitiesOnly=yes',
          '-o', 'StrictHostKeyChecking=accept-new',
          '-o', 'ServerAliveInterval=30',
          '-R', `80:127.0.0.1:${port}`,
          'localhost.run',
        ]
      : [
          '-T',
          '-o', 'StrictHostKeyChecking=accept-new',
          '-o', 'PubkeyAuthentication=no',
          '-o', 'PreferredAuthentications=keyboard-interactive,password,none',
          '-o', 'ServerAliveInterval=30',
          '-R', `80:127.0.0.1:${port}`,
          'nokey@localhost.run',
        ];

    let proc;
    try {
      proc = spawn(sshBin, sshArgs, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      activeTunnel.error = err.message;
      finish({ ok: false, error: `Không chạy được SSH tunnel: ${err.message}` });
      return;
    }

    activeTunnel.proc = proc;
    let buf = '';
    const onChunk = (chunk) => {
      buf += chunk.toString('utf8');
      // Chỉ bắt đúng tên miền đường hầm thật (*.lhr.life / *.trycloudflare.com), tuyệt đối bỏ qua admin.localhost.run
      const m = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:lhr\.life|trycloudflare\.com)\b/i.exec(buf);
      if (m) {
        activeTunnel.url = m[0];
        finish({ ok: true, url: activeTunnel.url });
        return;
      }
      if (buf.length > 32768) buf = buf.slice(-8192);
    };

    proc.stdout?.on('data', onChunk);
    proc.stderr?.on('data', onChunk);
    proc.on('error', (err) => {
      activeTunnel.error = err.message;
      activeTunnel.proc = null;
      activeTunnel.url = '';
      finish({ ok: false, error: `Lỗi mở đường hầm Internet: ${err.message}` });
    });
    proc.on('exit', () => {
      activeTunnel.proc = null;
      activeTunnel.url = '';
      if (!settled) {
        finish({ ok: false, error: 'Đường hầm Internet đã đóng (kiểm tra kết nối mạng Internet của máy tính).' });
      }
    });

    setTimeout(() => {
      if (!settled) {
        finish({ ok: false, error: 'Quá thời gian chờ tạo link Internet (25s). Hãy bấm thử lại.' });
      }
    }, 25000);
  });

  return activeTunnel.starting;
}

process.on('exit', stopInternetTunnel);

const RATES_FALLBACK = {
  don_vi_tien: 'VNĐ',
  ghi_chu: 'Đơn giá tham khảo theo hạng mục xây dựng dân dụng (có thể chỉnh sửa trực tiếp trên giao diện).',
  steelRatio: {
    IFCCOLUMN: 180,
    IFCBEAM: 200,
    IFCSLAB: 120,
    IFCFOOTING: 100,
    IFCSTAIR: 130,
    IFCROOF: 80,
    IFCWALL: 25,
  },
  items: [
    { work: 'Dao_dap_mong', unit: 'm³', description: 'Đào & đắp đất hố móng công trình', unitPrice: 165000 },
    { work: 'BT_cot_thep', unit: 'm³', description: 'Bê tông thương phẩm móng, cột, dầm, sàn, cầu thang, mái', unitPrice: 1650000 },
    { work: 'Van_khuon', unit: 'm²', description: 'Gia công, lắp dựng & tháo dỡ ván khuôn kết cấu BTCT', unitPrice: 220000 },
    { work: 'Thep', unit: 'kg', description: 'Gia công, lắp dựng cốt thép kết cấu (theo hệ số kg/m³)', unitPrice: 19500 },
    { work: 'Xay_tuong', unit: 'm²', description: 'Xây tường gạch (quy đổi theo diện tích)', unitPrice: 210000 },
    { work: 'Trat_son_hoan_thien', unit: 'm²', description: 'Trát vữa & bả sơn hoàn thiện tường', unitPrice: 145000 },
    { work: 'Lat_san', unit: 'm²', description: 'Cán nền & lát gạch hoàn thiện sàn', unitPrice: 320000 },
    { work: 'Cua', unit: 'cái', description: 'Cửa đi, cửa sổ hoàn thiện đồng bộ', unitPrice: 2850000 },
  ],
};

const ratesCache = new Map();

/** Đọc bảng đơn giá trong bim tc/data (có cache theo mtimeMs); dùng mẫu nếu chưa có. */
export function loadRates(file = RATE_FILE) {
  try {
    const stat = fs.statSync(file);
    const cached = ratesCache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.data;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    ratesCache.set(file, { mtimeMs: stat.mtimeMs, data });
    return data;
  } catch {
    return RATES_FALLBACK;
  }
}

/** Chỉ giữ các trường cần cho tính khối lượng và truy vấn, tránh nhận mesh nặng từ client. */
export function slimElements(elements) {
  if (!Array.isArray(elements)) return [];
  return elements.map((el) => ({
    expressID: el.expressID,
    globalId: el.globalId || null,
    ifcType: el.ifcType || 'IFCUNKNOWN',
    name: el.name || '',
    type: el.type || '',
    material: el.material || '',
    storey: el.storey || '',
    volume: Number(el.volume) || 0,
    area: Number(el.area) || 0,
    length: Number(el.length) || 0,
    ...(Number(el.diameterMm) > 0 ? { diameterMm: Number(el.diameterMm) } : {}),
    ...(Number(el.barCount) > 0 ? { barCount: Number(el.barCount) } : {}),
    ...(Number(el.openingArea) > 0 ? { openingArea: Number(el.openingArea) } : {}),
    ...(Number(el.qtoVolume) > 0 ? { qtoVolume: Number(el.qtoVolume) } : {}),
    ...(Number(el.qtoArea) > 0 ? { qtoArea: Number(el.qtoArea) } : {}),
    ...(Number(el.qtoLength) > 0 ? { qtoLength: Number(el.qtoLength) } : {}),
  }));
}

/** Tính khối lượng (TT 36/2026) và dự toán (NĐ 206/2026 & TT 12/2021) từ payload client gửi lên. */
export function computeReportData(body, rates = loadRates(), options = {}) {
  const elements = slimElements(body.elements);
  const normsData = loadNorms();
  const pricesData = loadPrices();
  const configData = loadEstimateConfig();
  const est = buildQtoAndBoq({ elements, normsData, pricesData, configData });

  const quantities = computeQuantities(elements, { steelRatio: configData.qtoFactors?.steelRatio || rates.steelRatio });
  // Đồng bộ bảng byWork theo đơn vị chuẩn định mức (m³, 100m², tấn, m², cái) và diễn giải cách tính
  quantities.byWork = est.boq.map((b) => ({
    code: b.code,
    work: b.mo_ta,
    unit: b.don_vi,
    quantity: b.khoi_luong,
    formulaNote: b.formulaNote,
    isEstimated: b.isEstimated,
    steelKg: b.don_vi === 'tấn' ? b.khoi_luong * 1000 : 0,
    steelKn: b.don_vi === 'tấn' ? b.khoi_luong * 9.81 : 0,
  }));
  quantities.totals.concreteVolume = est.totalConcreteVol;
  if (est.hasRealRebar) {
    const realRebarTons = est.boq.filter((b) => b.don_vi === 'tấn').reduce((s, b) => s + b.khoi_luong, 0);
    quantities.totals.steelKg = realRebarTons * 1000;
    quantities.totals.steelKn = realRebarTons * 9.81;
  }

  const boq = est.boq;
  const total = est.summary206.G_xd;
  const includeEstimates = options.includeEstimates !== false;
  const elementEstimates = includeEstimates
    ? buildElementEstimates(elements, rates.items || [], configData.qtoFactors?.steelRatio || rates.steelRatio)
    : [];
  const summary = {
    elementCount: elements.length,
    totalVolume: quantities.totals.volume,
    totalConcreteVolume: est.totalConcreteVol,
    totalArea: quantities.totals.area,
    lengthUnit: body.summary?.lengthUnit || { label: 'm' },
    lengthUnitScale: body.summary?.lengthUnitScale ?? 1,
  };
  return {
    fileName: body.fileName || 'mo-hinh.ifc',
    elements,
    summary,
    quantities,
    boq,
    unitBreakdowns: est.unitBreakdowns,
    qtoByType: est.qtoByType,
    elementQtoDetails: est.elementQtoDetails,
    summary206: est.summary206,
    hasRealRebar: est.hasRealRebar,
    realRebarCount: est.realRebarCount,
    elementEstimates,
    total,
    rates,
  };
}

/** Tên file an toàn: bỏ đường dẫn, chỉ cho ký tự thường dùng. */
export function safeFileName(name) {
  return path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const base = safeFileName(file.originalname).replace(/\.ifc$/i, '');
    cb(null, `${base || 'model'}-${Date.now()}.ifc`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!/\.ifc$/i.test(file.originalname)) {
      cb(new Error('Chỉ chấp nhận file .ifc'));
      return;
    }
    cb(null, true);
  },
});

export function createApp(options = {}) {
  const methodsDir = options.methodsDir || METHODS_DIR;
  const methodsFile = options.methodsFile || METHODS_FILE;
  const bcfFile = options.bcfFile || BCF_FILE;
  const bcfSnapshotDir = options.bcfSnapshotDir || BCF_SNAPSHOT_DIR;
  fs.mkdirSync(methodsDir, { recursive: true });
  fs.mkdirSync(bcfSnapshotDir, { recursive: true });

  const methodStorage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, methodsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const base = safeFileName(file.originalname).replace(/\.[^.]+$/, '') || 'phuong-phap';
      cb(null, `${Date.now()}-${base}${ext}`);
    },
  });

  const methodUpload = multer({
    storage: methodStorage,
    limits: { fileSize: 20 * 1024 * 1024, files: MAX_METHODS },
    fileFilter: (_req, file, cb) => {
      if (!METHOD_EXTENSIONS.includes(path.extname(file.originalname).toLowerCase())) {
        cb(new Error(`Chỉ chấp nhận file: ${METHOD_EXTENSIONS.join(', ')}`));
        return;
      }
      cb(null, true);
    },
  });

  /** Chuẩn bị dữ liệu thuyết minh Word từ payload client (dùng cho xuất và xem trước). */
  function wordReportData(body) {
    const data = computeReportData(body);
    const elements = data.elements;
    const schedule =
      Array.isArray(body.schedule?.tasks) && body.schedule.tasks.length > 0
        ? body.schedule
        : buildAutoSchedule(elements, body.options || {});
    const currentDate = body.currentDate || todayIso();
    const methods = listMethods(methodsFile, methodsDir).map((item) => ({
      ...item,
      text: readMethodText(item, methodsDir),
    }));
    return {
      ...data,
      schedule,
      currentDate,
      methods,
      generatedAt: new Date().toLocaleString('vi-VN'),
    };
  }

  const IS_CLOUD = Boolean(
    process.env.RENDER ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.FLY_APP_NAME ||
      process.env.CLOUD_MODE === '1'
  );

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '100mb' }));

  // Nén Gzip tự động cho JSON response lớn (> 1 KB) để giảm băng thông truyền tải.
  app.use((req, res, next) => {
    const accept = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(accept)) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = (payload) => {
      if (res.headersSent) return origJson(payload);
      const body = JSON.stringify(payload);
      if (!body || body.length < 1024) return origJson(payload);
      try {
        const gz = zlib.gzipSync(Buffer.from(body, 'utf8'), { level: zlib.constants.Z_BEST_SPEED });
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        return res.end(gz);
      } catch {
        return origJson(payload);
      }
    };
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, baseDir: path.join(ROOT_DIR, 'bim tc') });
  });

  const auth = createAuthManager(options.dataDir || DATA_DIR);

  // API Đăng nhập / Đăng xuất / Kiểm tra phiên cho điện thoại hiện trường
  app.get('/api/auth/me', (req, res) => {
    const remote = isRemoteRequest(req) || req.headers['x-force-remote'] === '1';
    const requireLogin = auth.isRequireLogin();
    if (!remote) {
      res.json({
        ok: true,
        isLocalAdmin: true,
        isCloud: IS_CLOUD,
        requireLogin,
        needLogin: false,
        user: { username: 'admin', fullName: 'Quản trị viên (Máy chủ)', role: 'admin', roleLabel: 'Quản trị viên' },
      });
      return;
    }
    const sess = auth.getSessionFromReq(req);
    if (!sess && requireLogin) {
      res.json({ ok: true, isLocalAdmin: false, isCloud: IS_CLOUD, requireLogin: true, needLogin: true, user: null });
      return;
    }
    res.json({
      ok: true,
      isLocalAdmin: false,
      isCloud: IS_CLOUD,
      requireLogin,
      needLogin: false,
      user: sess
        ? { username: sess.username, fullName: sess.fullName, role: sess.role }
        : { username: 'khach', fullName: 'Kỹ sư Hiện trường (Khách)', role: 'viewer' },
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body || {};
    const out = auth.login(username, password, req);
    if (!out.ok) {
      res.status(401).json(out);
      return;
    }
    res.setHeader(
      'Set-Cookie',
      `ifc_token=${encodeURIComponent(out.token)}; Path=/; Max-Age=${7 * 86400}; HttpOnly; SameSite=Lax`
    );
    res.json(out);
  });

  app.post('/api/auth/logout', (req, res) => {
    auth.logout(req);
    res.setHeader('Set-Cookie', 'ifc_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
    res.json({ ok: true });
  });

  // API Quản trị Tài khoản (máy chủ localhost, hoặc tài khoản editor khi chạy trên Cloud)
  app.use('/api/admin', (req, res, next) => {
    if (!isRemoteRequest(req)) return next();
    const sess = auth.getSessionFromReq(req);
    if (IS_CLOUD && sess?.role === 'editor') return next();
    res.status(403).json({ ok: false, error: 'Chỉ Quản trị viên mới được quản lý tài khoản.' });
  });

  app.get('/api/admin/users', (_req, res) => {
    res.json(auth.getAdminOverview());
  });

  app.put('/api/admin/settings', (req, res) => {
    const requireRemoteLogin = auth.setRequireLogin(req.body?.requireRemoteLogin);
    res.json({ ok: true, requireRemoteLogin });
  });

  app.post('/api/admin/users', (req, res) => {
    try {
      const user = auth.createUser(req.body || {});
      res.json({ ok: true, user });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.put('/api/admin/users/:id', (req, res) => {
    try {
      const user = auth.updateUser(req.params.id, req.body || {});
      res.json({ ok: true, user });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.delete('/api/admin/users/:id', (req, res) => {
    try {
      auth.deleteUser(req.params.id);
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/admin/sessions/revoke', (req, res) => {
    auth.revokeSessions(req.body?.token || null);
    res.json({ ok: true });
  });

  // Kiểm soát đăng nhập & phân quyền cho mọi API dữ liệu từ thiết bị từ xa
  const fieldEditAllowed = process.env.FIELD_EDIT === '1';
  app.use('/api', (req, res, next) => {
    const remote = isRemoteRequest(req) || req.headers['x-force-remote'] === '1';
    if (!remote) return next();

    const sess = auth.getSessionFromReq(req);
    if (!sess && auth.isRequireLogin()) {
      res.status(401).json({
        ok: false,
        needLogin: true,
        error: 'Vui lòng đăng nhập tài khoản kỹ sư để truy cập dự án.',
      });
      return;
    }

    if (fieldEditAllowed || req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }

    const role = sess?.role || 'viewer';
    const fullPath = `/api${req.path}`;
    // Cho phép tài khoản con đã đăng nhập (hoặc truy cập mở khi tắt đăng nhập) cùng lưu IFC, nhập/sửa tiến độ chung, báo cáo ngày & BCF
    if (
      /^\/api\/(upload|share|schedule|workspace|daily-reports|bcf|quantities|cashflow|query|preview|report)/.test(fullPath) ||
      fullPath === '/api/schedule/generate' ||
      fullPath === '/api/schedule/import'
    ) {
      return next();
    }
    if (role === 'editor' && !/^\/api\/tunnel/.test(fullPath)) {
      return next();
    }

    if (req.method === 'PUT' || req.method === 'DELETE' || REMOTE_WRITE_BLOCK.some((re) => re.test(fullPath))) {
      res.status(403).json({
        ok: false,
        error: 'Tài khoản của bạn ở chế độ Chỉ xem hiện trường, không có quyền chỉnh sửa dữ liệu gốc.',
      });
      return;
    }
    next();
  });

  // Thông tin mạng để tạo link chia sẻ cho điện thoại.
  app.get('/api/network', (req, res) => {
    const cloudUrl = IS_CLOUD && req.get('host') ? `${req.protocol}://${req.get('host')}` : '';
    const pub = process.env.PUBLIC_URL || cloudUrl || activeTunnel.url || '';
    res.json({
      ok: true,
      port: PORT,
      isCloud: IS_CLOUD,
      remote: isRemoteRequest(req),
      lan: lanAddresses().map((it) => ({ ...it, url: `http://${it.address}:${PORT}` })),
      publicUrl: pub,
      tunnelActive: Boolean(activeTunnel.url),
    });
  });

  app.post('/api/tunnel/start', async (req, res) => {
    if (isRemoteRequest(req)) {
      res.status(403).json({ ok: false, error: 'Chỉ máy chủ mới được bật đường hầm Internet.' });
      return;
    }
    const result = await startInternetTunnel(PORT);
    res.status(result.ok ? 200 : 502).json(result);
  });

  app.post('/api/tunnel/stop', (req, res) => {
    if (isRemoteRequest(req)) {
      res.status(403).json({ ok: false, error: 'Chỉ máy chủ mới được tắt đường hầm Internet.' });
      return;
    }
    stopInternetTunnel();
    res.json({ ok: true });
  });

  // Tạo link chia sẻ: lưu ảnh chụp phiên (mô hình đã tải lên server + tiến độ A/B + cài đặt).
  app.post('/api/share', (req, res) => {
    try {
      const payload = req.body?.payload;
      const uploadedName = payload?.model?.uploadedName ? safeFileName(payload.model.uploadedName) : '';
      if (!uploadedName || !fs.existsSync(path.join(UPLOAD_DIR, uploadedName))) {
        res.status(400).json({ ok: false, error: 'Mô hình chưa được lưu trên máy chủ (bim tc/uploads). Hãy mở lại file .ifc khi server đang chạy.' });
        return;
      }
      const id = crypto.randomBytes(9).toString('base64url');
      const record = {
        id,
        createdAt: new Date().toISOString(),
        title: String(req.body?.title || payload.model.fileName || 'Dự án IFC').slice(0, 120),
        payload: { ...payload, model: { ...payload.model, uploadedName, bytes: null, included: false } },
      };
      fs.writeFileSync(path.join(SHARE_DIR, `${id}.json`), JSON.stringify(record), 'utf8');
      res.json({ ok: true, id, title: record.title });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  // Danh sách các file .ifc hiện có trên máy chủ (để chọn/đổi nhanh trên điện thoại hoặc máy tính).
  app.get('/api/models', (_req, res) => {
    try {
      const ws = readWorkspace();
      const activeUploaded = ws?.model?.uploadedName ? safeFileName(ws.model.uploadedName) : '';
      const shareByUpload = new Map();
      const shareFiles = fs
        .readdirSync(SHARE_DIR)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          const full = path.join(SHARE_DIR, f);
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const s of shareFiles) {
        try {
          const rec = JSON.parse(fs.readFileSync(s.full, 'utf8'));
          const up = rec?.payload?.model?.uploadedName ? safeFileName(rec.payload.model.uploadedName) : '';
          if (up && !shareByUpload.has(up)) {
            shareByUpload.set(up, { id: rec.id, title: rec.title, createdAt: rec.createdAt });
          }
        } catch {}
      }

      const models = [];
      const uploads = fs
        .readdirSync(UPLOAD_DIR)
        .filter((f) => f.toLowerCase().endsWith('.ifc'))
        .map((f) => {
          const full = path.join(UPLOAD_DIR, f);
          const st = fs.statSync(full);
          const sh = shareByUpload.get(f);
          const mState = readModelState(f);
          return {
            name: f,
            fileName: mState?.fileName || sh?.title || f.replace(/-\d+(?:-\d+)?\.ifc$/i, '.ifc'),
            size: st.size,
            mtimeMs: st.mtimeMs,
            mtime: new Date(st.mtimeMs).toISOString(),
            shareId: sh?.id || null,
            hasSavedSchedule: Boolean(mState?.schedule?.tasks?.length),
            isActiveWorkspace: Boolean(activeUploaded && activeUploaded === f),
            isSample: false,
          };
        })
        .sort((a, b) => (a.isActiveWorkspace === b.isActiveWorkspace ? b.mtimeMs - a.mtimeMs : a.isActiveWorkspace ? -1 : 1));
      models.push(...uploads);

      if (fs.existsSync(SAMPLE_IFC)) {
        const st = fs.statSync(SAMPLE_IFC);
        const sName = path.basename(SAMPLE_IFC);
        if (!models.some((m) => m.name === sName)) {
          models.push({
            name: sName,
            fileName: `${sName} (Công trình mẫu)`,
            size: st.size,
            mtimeMs: st.mtimeMs,
            mtime: new Date(st.mtimeMs).toISOString(),
            shareId: null,
            hasSavedSchedule: false,
            isActiveWorkspace: Boolean(activeUploaded && activeUploaded === sName),
            isSample: true,
          });
        }
      }

      res.json({ ok: true, models, activeModel: activeUploaded || null, workspaceVersion: ws?.version || 0 });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.get('/api/models/:name/state', (req, res) => {
    const name = safeFileName(req.params.name);
    const mState = readModelState(name);
    res.json({ ok: true, state: mState || null });
  });

  // Kiểm tra nhanh phiên bản đồng bộ giữa Admin & các tài khoản con
  app.get('/api/workspace/version', (_req, res) => {
    const ws = readWorkspace();
    res.json({
      ok: true,
      version: Number(ws.version) || 0,
      updatedAt: ws.updatedAt || null,
      updatedBy: ws.updatedBy || 'Quản trị viên',
      action: ws.action || 'init',
      uploadedName: ws.model?.uploadedName || null,
      fileName: ws.model?.fileName || null,
    });
  });

  app.get('/api/workspace/active', (_req, res) => {
    const ws = readWorkspace();
    res.json({ ok: true, workspace: ws, dailyReports: readDailyReports() });
  });

  app.post('/api/workspace/active', (req, res) => {
    try {
      const body = req.body || {};
      const actor = resolveActorName(req, auth);
      const patch = {};
      if (body.model !== undefined) {
        if (body.model === null) {
          patch.model = null;
        } else {
          const uploadedName = body.model.uploadedName ? safeFileName(body.model.uploadedName) : '';
          const existsInUpload = uploadedName && fs.existsSync(path.join(UPLOAD_DIR, uploadedName));
          const existsSample = uploadedName && uploadedName === path.basename(SAMPLE_IFC) && fs.existsSync(SAMPLE_IFC);
          if (!existsInUpload && !existsSample) {
            res.status(400).json({ ok: false, error: 'File IFC chưa được lưu trên máy chủ.' });
            return;
          }
          patch.model = {
            fileName: String(body.model.fileName || uploadedName),
            uploadedName,
            size: Number(body.model.size) || 0,
          };
        }
      }
      const prevWs = readWorkspace();
      if (body.schedule !== undefined) {
        if (body.schedule && Array.isArray(body.schedule.tasks) && body.schedule.tasks.length > 0) {
          patch.schedule = body.schedule;
          fs.mkdirSync(DATA_DIR, { recursive: true });
          fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(body.schedule, null, 2), 'utf8');
        } else if (body.clearSchedule === true) {
          patch.schedule = null;
        } else if (patch.model?.uploadedName) {
          const samePrev = prevWs?.model?.uploadedName === patch.model.uploadedName;
          const mSaved = readModelState(patch.model.uploadedName);
          if (samePrev && prevWs?.schedule?.tasks?.length) {
            patch.schedule = prevWs.schedule;
            if (!body.scheduleSource && prevWs.scheduleSource) patch.scheduleSource = prevWs.scheduleSource;
          } else if (mSaved?.schedule?.tasks?.length) {
            patch.schedule = mSaved.schedule;
            if (!body.scheduleSource && mSaved.scheduleSource) patch.scheduleSource = mSaved.scheduleSource;
          } else {
            patch.schedule = null;
          }
        }
      }
      if (body.scheduleSource !== undefined && patch.scheduleSource === undefined) {
        patch.scheduleSource = String(body.scheduleSource || '');
      }
      if (body.scheduleB !== undefined) patch.scheduleB = body.scheduleB;
      if (body.scheduleBSource !== undefined) patch.scheduleBSource = String(body.scheduleBSource || '');
      if (body.compareOpen !== undefined) patch.compareOpen = Boolean(body.compareOpen);
      if (body.unbuiltMode !== undefined) patch.unbuiltMode = String(body.unbuiltMode || 'hide');

      const ws = writeWorkspace(patch, actor, String(body.action || (patch.model ? 'model' : 'schedule')));
      res.json({ ok: true, workspace: ws });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  // Báo cáo tiến độ thực tế theo ngày so với biểu đồ Gantt kế hoạch
  app.get('/api/daily-reports', (_req, res) => {
    res.json({ ok: true, ...readDailyReports() });
  });

  app.post('/api/daily-reports', (req, res) => {
    try {
      const body = req.body || {};
      const date = String(body.date || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        res.status(400).json({ ok: false, error: 'Ngày báo cáo phải có định dạng YYYY-MM-DD.' });
        return;
      }
      const actor = resolveActorName(req, auth);
      const nowIso = new Date().toISOString();
      const store = readDailyReports();
      const prevDay = store.byDate[date] || { date, entries: {}, summaryNote: '' };
      const nextEntries = { ...(prevDay.entries || {}) };
      if (body.entries && typeof body.entries === 'object') {
        for (const [taskId, entry] of Object.entries(body.entries)) {
          if (!entry || typeof entry !== 'object') continue;
          const pct = Math.max(0, Math.min(100, Number(entry.actualPct)));
          const w = Number(entry.actualWorkers);
          const rl = ['auto', 'green', 'yellow', 'red'].includes(entry.riskLevel) ? entry.riskLevel : 'auto';
          nextEntries[String(taskId)] = {
            actualPct: Number.isFinite(pct) ? Math.round(pct * 10) / 10 : 0,
            actualWorkers: Number.isFinite(w) && w >= 0 ? Math.round(w) : 0,
            riskLevel: rl,
            location: String(entry.location || '').slice(0, 160),
            reason: String(entry.reason || '').slice(0, 400),
            remedy: String(entry.remedy || '').slice(0, 400),
            includeInReport: entry.includeInReport !== false,
            note: String(entry.note || '').slice(0, 400),
            updatedBy: actor,
            updatedAt: nowIso,
          };
        }
      }
      const dayRec = {
        date,
        area: body.area !== undefined ? String(body.area || '').slice(0, 200) : prevDay.area || '',
        engineer: body.engineer !== undefined ? String(body.engineer || '').slice(0, 120) : prevDay.engineer || actor,
        weather: body.weather !== undefined ? String(body.weather || '').slice(0, 160) : prevDay.weather || '',
        totalActualWorkers:
          body.totalActualWorkers !== undefined && Number.isFinite(Number(body.totalActualWorkers))
            ? Math.max(0, Math.round(Number(body.totalActualWorkers)))
            : prevDay.totalActualWorkers ?? null,
        tomorrowPlan: body.tomorrowPlan !== undefined ? String(body.tomorrowPlan || '').slice(0, 2000) : prevDay.tomorrowPlan || '',
        urgentSupport: body.urgentSupport !== undefined ? String(body.urgentSupport || '').slice(0, 2000) : prevDay.urgentSupport || '',
        zaloText: body.zaloText !== undefined ? String(body.zaloText || '').slice(0, 6000) : prevDay.zaloText || '',
        summaryNote: body.summaryNote !== undefined ? String(body.summaryNote || '').slice(0, 1000) : prevDay.summaryNote || '',
        updatedBy: actor,
        updatedAt: nowIso,
        entries: nextEntries,
      };
      store.version = (Number(store.version) || 1) + 1;
      store.byDate[date] = dayRec;
      writeDailyReports(store);
      const ws = writeWorkspace({}, actor, 'daily');
      res.json({ ok: true, report: dayRec, allReports: store, workspaceVersion: ws.version });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/daily-reports/export', (req, res) => {
    try {
      const body = req.body || {};
      const date = String(body.date || todayIso()).slice(0, 10);
      const fileName = String(body.fileName || 'Du_an_IFC');
      const rows = Array.isArray(body.rows) ? body.rows : [];
      const summary = body.summary || {};

      const sheetData = [
        ['BÁO CÁO TIẾN ĐỘ THỰC TẾ THEO NGÀY SO VỚI BIỂU ĐỒ GANTT'],
        ['Dự án:', fileName, 'Ngày báo cáo:', date, 'Khu vực/Tầng:', summary.area || '', 'KS:', summary.engineer || resolveActorName(req, auth)],
        ['Thời tiết:', summary.weather || '', 'Quân số TT/KH:', `${summary.actualWorkers || 0}/${summary.planWorkers || 0}`, 'Kế hoạch Gantt (%):', `${Number(summary.planPct || 0).toFixed(1)}%`, 'Thực tế (%):', `${Number(summary.actualPct || 0).toFixed(1)}%`],
        ['Kế hoạch ngày mai:', summary.tomorrowPlan || '', 'Cần BCH hỗ trợ gấp:', summary.urgentSupport || ''],
        [],
        ['Mã CT', 'Công việc - Vị trí', 'Đường găng', 'Bắt đầu', 'Kết thúc', 'KH Gantt (%)', 'Thực tế (%)', 'Lệch (%)', 'Đánh giá', 'NC KH', 'NC TT', 'Nguyên nhân', 'Biện pháp bù', 'Cập nhật bởi'],
        ...rows.map((r) => [
          r.id || '',
          r.location ? `${r.name || ''} - ${r.location}` : r.name || '',
          r.isCritical ? 'Đường găng' : '',
          r.start || '',
          r.end || '',
          Number(r.planPct || 0),
          Number(r.actualPct || 0),
          Number(r.variancePct || 0),
          r.statusLabel || '',
          Number(r.planWorkers || 0),
          Number(r.actualWorkers || 0),
          r.reason || r.note || '',
          r.remedy || '',
          r.updatedBy || '',
        ]),
      ];

      const wb = XLSX.utils.book_new();
      const wsSheet = XLSX.utils.aoa_to_sheet(sheetData);
      wsSheet['!cols'] = [
        { wch: 10 },
        { wch: 36 },
        { wch: 12 },
        { wch: 12 },
        { wch: 12 },
        { wch: 13 },
        { wch: 13 },
        { wch: 11 },
        { wch: 18 },
        { wch: 9 },
        { wch: 9 },
        { wch: 28 },
        { wch: 28 },
        { wch: 18 },
      ];
      XLSX.utils.book_append_sheet(wb, wsSheet, 'BaoCaoNgayVsGantt');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="Bao_cao_ngay_${date}.xlsx"`);
      res.send(buf);
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  // Lấy phiên đồng bộ mới nhất: ưu tiên active_workspace.json (file Admin/nhóm đang mở) trước các bản chụp cũ.
  app.get('/api/share/latest', (_req, res) => {
    try {
      const ws = readWorkspace();
      const wsUp = ws?.model?.uploadedName ? safeFileName(ws.model.uploadedName) : '';
      const wsExists =
        wsUp &&
        (fs.existsSync(path.join(UPLOAD_DIR, wsUp)) ||
          (wsUp === path.basename(SAMPLE_IFC) && fs.existsSync(SAMPLE_IFC)));
      if (wsExists) {
        const fileOnDisk = fs.existsSync(path.join(UPLOAD_DIR, wsUp)) ? path.join(UPLOAD_DIR, wsUp) : SAMPLE_IFC;
        const st = fs.statSync(fileOnDisk);
        let schedA = ws.schedule || null;
        if (!schedA && fs.existsSync(SCHEDULE_FILE)) {
          try {
            schedA = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
          } catch {}
        }
        res.json({
          ok: true,
          id: 'workspace',
          workspaceVersion: Number(ws.version) || 1,
          createdAt: ws.updatedAt || new Date(st.mtimeMs).toISOString(),
          updatedBy: ws.updatedBy || 'Quản trị viên',
          title: ws.model.fileName || wsUp,
          payload: {
            format: 'ifc-bimsession',
            version: 1,
            savedAt: ws.updatedAt || new Date().toISOString(),
            settings: {
              unbuiltMode: ws.unbuiltMode || 'hide',
              simDay: 0,
              compareOpen: Boolean(ws.compareOpen),
            },
            schedules: {
              a: schedA,
              b: ws.scheduleB || null,
              aSource: ws.scheduleSource || (schedA ? 'Tiến độ đồng bộ nhóm' : ''),
              bSource: ws.scheduleBSource || '',
            },
            model: {
              fileName: ws.model.fileName || wsUp,
              uploadedName: wsUp,
              size: ws.model.size || st.size,
              included: false,
              omitted: false,
              reason: 'stored',
              bytes: null,
            },
          },
        });
        return;
      }

      const shareFiles = fs
        .readdirSync(SHARE_DIR)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          const full = path.join(SHARE_DIR, f);
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      for (const item of shareFiles) {
        try {
          const rec = JSON.parse(fs.readFileSync(item.full, 'utf8'));
          const up = rec?.payload?.model?.uploadedName ? safeFileName(rec.payload.model.uploadedName) : '';
          if (up && fs.existsSync(path.join(UPLOAD_DIR, up))) {
            res.json({ ok: true, ...rec });
            return;
          }
        } catch {}
      }

      // Fallback: lấy file .ifc mới nhất trong UPLOAD_DIR + tiến độ lưu trong tien_do.json
      const uploads = fs
        .readdirSync(UPLOAD_DIR)
        .filter((f) => f.toLowerCase().endsWith('.ifc'))
        .map((f) => {
          const full = path.join(UPLOAD_DIR, f);
          const st = fs.statSync(full);
          return { name: f, size: st.size, mtimeMs: st.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      if (uploads.length > 0) {
        const latestIfc = uploads[0];
        let schedA = null;
        try {
          if (fs.existsSync(SCHEDULE_FILE)) {
            schedA = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
          }
        } catch {}
        const cleanTitle = latestIfc.name.replace(/-\d+\.ifc$/i, '.ifc');
        res.json({
          ok: true,
          id: 'latest',
          createdAt: new Date(latestIfc.mtimeMs).toISOString(),
          title: cleanTitle,
          payload: {
            format: 'ifc-bimsession',
            version: 1,
            savedAt: new Date().toISOString(),
            settings: { unbuiltMode: 'ghost', simDay: 0, compareOpen: false },
            schedules: {
              a: schedA,
              b: null,
              aSource:
                schedA?.scheduleSource ||
                (schedA?.fileName
                  ? `Nguồn: ${schedA.fileName} · ${schedA.tasks?.length || 0} công tác`
                  : schedA
                  ? `Nguồn: tiến độ trên máy chủ · ${schedA.tasks?.length || 0} công tác`
                  : ''),
              bSource: '',
            },
            model: {
              fileName: cleanTitle,
              uploadedName: latestIfc.name,
              size: latestIfc.size,
              included: false,
              omitted: false,
              reason: 'stored',
              bytes: null,
            },
          },
        });
        return;
      }

      if (fs.existsSync(SAMPLE_IFC)) {
        const st = fs.statSync(SAMPLE_IFC);
        const sName = path.basename(SAMPLE_IFC);
        res.json({
          ok: true,
          id: 'sample',
          createdAt: new Date(st.mtimeMs).toISOString(),
          title: sName,
          payload: {
            format: 'ifc-bimsession',
            version: 1,
            savedAt: new Date().toISOString(),
            settings: { unbuiltMode: 'ghost', simDay: 0, compareOpen: false },
            schedules: { a: null, b: null, aSource: '', bSource: '' },
            model: {
              fileName: sName,
              uploadedName: sName,
              size: st.size,
              included: false,
              omitted: false,
              reason: 'stored',
              bytes: null,
            },
          },
        });
        return;
      }

      res.json({ ok: true, empty: true, title: '', payload: null });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.get('/api/share/:id', (req, res) => {
    const id = String(req.params.id || '').replace(/[^A-Za-z0-9_-]/g, '');
    const file = path.join(SHARE_DIR, `${id}.json`);
    if (!id || !fs.existsSync(file)) {
      res.status(404).json({ ok: false, error: 'Link chia sẻ không tồn tại hoặc đã bị xóa.' });
      return;
    }
    try {
      res.json({ ok: true, ...JSON.parse(fs.readFileSync(file, 'utf8')) });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.get('/api/rates', (_req, res) => {
    res.json(loadRates());
  });

  app.put('/api/rates', (req, res) => {
    try {
      const body = req.body || {};
      const items = Array.isArray(body.items)
        ? body.items
            .filter((it) => it && String(it.work || '').trim())
            .map((it) => ({
              work: String(it.work).trim(),
              unit: String(it.unit || '').trim() || 'đv',
              description: String(it.description || it.work).trim(),
              unitPrice: Math.max(0, Number(it.unitPrice) || 0),
              ...(Number(it.customQuantity) > 0 ? { customQuantity: Number(it.customQuantity) } : {}),
            }))
        : RATES_FALLBACK.items;
      const steelRatio = {};
      for (const [k, v] of Object.entries(body.steelRatio || RATES_FALLBACK.steelRatio)) {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) steelRatio[String(k).toUpperCase().trim()] = n;
      }
      const nextRates = {
        don_vi_tien: String(body.don_vi_tien || 'VNĐ').trim() || 'VNĐ',
        ghi_chu: String(body.ghi_chu ?? '').trim(),
        steelRatio,
        items,
      };
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(RATE_FILE, JSON.stringify(nextRates, null, 2), 'utf8');
      ratesCache.clear();
      res.json({ ok: true, rates: nextRates });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/rates/reset', (_req, res) => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(RATE_FILE, JSON.stringify(RATES_FALLBACK, null, 2), 'utf8');
      ratesCache.clear();
      res.json({ ok: true, rates: RATES_FALLBACK });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/upload', (req, res) => {
    upload.single('file')(req, res, (error) => {
      if (error) {
        res.status(400).json({ ok: false, error: error.message });
        return;
      }
      if (!req.file) {
        res.status(400).json({ ok: false, error: 'Không có file được gửi lên.' });
        return;
      }
      res.json({ ok: true, file: req.file.filename, size: req.file.size });
    });
  });

  app.post('/api/quantities', (req, res) => {
    try {
      const body = req.body || {};
      const slim = body.slim === true || req.query.slim === '1';
      const data = computeReportData(body, loadRates(), { includeEstimates: !slim });
      res.json({
        fileName: data.fileName,
        summary: data.summary,
        quantities: data.quantities,
        ...(slim ? {} : { elementEstimates: data.elementEstimates }),
        boq: data.boq,
        unitBreakdowns: data.unitBreakdowns,
        qtoByType: data.qtoByType,
        elementQtoDetails: data.elementQtoDetails,
        summary206: data.summary206,
        hasRealRebar: data.hasRealRebar,
        realRebarCount: data.realRebarCount,
        total: data.total,
        currency: data.rates.don_vi_tien || 'VNĐ',
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  // API Quản lý Định mức (TT 12/2021 & 09/2024), Bảng giá Sở Xây dựng (prices.json) & Cấu hình NĐ 206/2026
  app.get('/api/estimation/state', (_req, res) => {
    res.json({
      ok: true,
      norms: loadNorms(),
      prices: loadPrices(),
      config: loadEstimateConfig(),
    });
  });

  app.put('/api/estimation/config', (req, res) => {
    try {
      const next = saveEstimateConfig(req.body || {});
      res.json({ ok: true, config: next });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.put('/api/estimation/norms/mapping', (req, res) => {
    try {
      const cur = loadNorms();
      cur.ifcMapping = { ...cur.ifcMapping, ...(req.body?.ifcMapping || {}) };
      saveNorms(cur);
      res.json({ ok: true, norms: cur });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.put('/api/estimation/prices', (req, res) => {
    try {
      const cur = loadPrices();
      const body = req.body || {};
      if (body.activeRegion && cur.regions?.[body.activeRegion]) {
        cur.activeRegion = body.activeRegion;
      }
      if (typeof body.announcementRef === 'string') {
        cur.announcementRef = body.announcementRef.trim();
      }
      if (Array.isArray(body.items)) {
        cur.items = body.items.map((it) => ({
          id: String(it.id || '').trim(),
          type: ['VL', 'NC', 'M'].includes(String(it.type || '').toUpperCase()) ? String(it.type).toUpperCase() : 'VL',
          name: String(it.name || '').trim(),
          unit: String(it.unit || '').trim() || 'đv',
          price: Math.max(0, Number(it.price) || 0),
        })).filter((it) => it.id && it.name);
      }
      savePrices(cur);
      res.json({ ok: true, prices: cur });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  const priceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
  app.post('/api/estimation/prices/import', priceUpload.single('file'), (req, res) => {
    try {
      if (!req.file?.buffer) throw new Error('Chưa chọn file Excel hoặc CSV bảng giá.');
      const cur = loadPrices();
      const result = importPricesFromBuffer(req.file.buffer, cur);
      savePrices(result.prices);
      res.json({ ok: true, ...result });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.get('/api/estimation/prices/template', (_req, res) => {
    const prices = loadPrices();
    const lines = ['\ufeffMã,Loại,Tên vật tư / Nhân công / Ca máy,Đơn vị,Đơn giá'];
    for (const it of prices.items || []) {
      lines.push(`${it.id},${it.type},"${String(it.name || '').replace(/"/g, '""')}",${it.unit},${it.price}`);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-bang-gia-sxd.csv"');
    res.send(lines.join('\n'));
  });

  app.post('/api/cashflow', (req, res) => {
    try {
      const body = req.body || {};
      const rates = loadRates();
      const data = computeReportData(body, rates, { includeEstimates: true });
      const costById = new Map(
        data.elementQtoDetails?.length
          ? data.elementQtoDetails.map((e) => [Number(e.expressID), e.totalCost])
          : data.elementEstimates.map((e) => [Number(e.expressID), e.cost])
      );
      const scheduleA = body.schedule?.tasks?.length ? body.schedule : null;
      const scheduleB = body.scheduleB?.tasks?.length ? body.scheduleB : null;
      const range = combinedScheduleRange([scheduleA, scheduleB]);

      if (!range || !scheduleA) {
        res.json({
          ok: true,
          currency: rates.don_vi_tien || 'VNĐ',
          totalBudget: Math.round(data.total),
          range: null,
          dates: [],
          planA: null,
          planB: null,
        });
        return;
      }

      function computeScheduleCurve(sched, dates) {
        if (!sched?.tasks?.length) return null;
        const refCount = new Map();
        for (const t of sched.tasks) {
          for (const id of t.elementIDs || []) {
            const k = Number(id);
            refCount.set(k, (refCount.get(k) || 0) + 1);
          }
        }
        const taskCosts = sched.tasks.map((t) => {
          let c = 0;
          for (const id of t.elementIDs || []) {
            const k = Number(id);
            const share = (costById.get(k) || 0) / (refCount.get(k) || 1);
            c += share;
          }
          return { id: t.id, name: t.name, start: t.start, end: t.end, cost: Math.round(c) };
        });

        let scheduledTotal = taskCosts.reduce((s, t) => s + t.cost, 0);
        // Nếu tiến độ chưa gán hết cấu kiện (hoặc toàn bộ tổng dự toán > tổng gán), phân bổ phần chênh lệch theo thời lượng để S-Curve khớp 100% dự toán
        const unallocated = Math.max(0, data.total - scheduledTotal);
        if (unallocated > 0 && sched.tasks.length > 0) {
          const totalDur = sched.tasks.reduce((s, t) => s + (Number(t.durationDays) || 1), 0) || 1;
          sched.tasks.forEach((t, idx) => {
            taskCosts[idx].cost = Math.round(taskCosts[idx].cost + unallocated * ((Number(t.durationDays) || 1) / totalDur));
          });
          scheduledTotal = taskCosts.reduce((s, t) => s + t.cost, 0);
        }

        const cumulative = dates.map((dIso) => {
          let sum = 0;
          sched.tasks.forEach((t, idx) => {
            sum += taskCosts[idx].cost * taskProgress(t, dIso);
          });
          return Math.round(sum);
        });

        const daily = cumulative.map((v, i) => (i === 0 ? v : Math.max(0, v - cumulative[i - 1])));
        return { totalCost: Math.round(scheduledTotal), cumulative, daily, taskCosts };
      }

      const startDt = parseIsoDate(range.start);
      const dates = [];
      for (let d = 0; d <= range.totalDays; d += 1) {
        dates.push(toIsoDate(addDays(startDt, d)));
      }

      const planA = computeScheduleCurve(scheduleA, dates);
      const planB = computeScheduleCurve(scheduleB, dates);

      // Gom kỳ giải ngân: theo tuần nếu dự án <= 60 ngày, ngược lại theo tháng YYYY-MM
      const byWeek = dates.length <= 60;
      const periodMap = new Map();
      dates.forEach((dIso, idx) => {
        const key = byWeek ? `Tuần ${Math.floor(idx / 7) + 1} (${dates[Math.floor(idx / 7) * 7]?.slice(5)})` : dIso.slice(0, 7);
        let p = periodMap.get(key);
        if (!p) {
          p = { label: key, a: 0, b: 0 };
          periodMap.set(key, p);
        }
        p.a += planA ? planA.daily[idx] : 0;
        p.b += planB ? planB.daily[idx] : 0;
      });

      res.json({
        ok: true,
        currency: rates.don_vi_tien || 'VNĐ',
        totalBudget: Math.round(data.total),
        range,
        dates,
        periodMode: byWeek ? 'week' : 'month',
        periods: [...periodMap.values()],
        planA,
        planB,
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/report', (req, res) => {
    try {
      const body = req.body || {};
      const data = computeReportData(body, loadRates(), { includeEstimates: false });
      const saved = writeReportFiles(data, OUTPUT_DIR, { formats: body.formats });
      const download = {};
      if (saved.mdFile) download.md = `/api/download/${encodeURIComponent(saved.mdFile)}`;
      if (saved.xlsxFile) download.xlsx = `/api/download/${encodeURIComponent(saved.xlsxFile)}`;
      if (saved.jsonFile) download.json = `/api/download/${encodeURIComponent(saved.jsonFile)}`;
      res.json({ ok: true, ...saved, outputDir: OUTPUT_DIR, download });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/preview/excel', (req, res) => {
    try {
      const data = computeReportData(req.body || {}, loadRates(), { includeEstimates: false });
      const sheets = buildWorkbookPreview({
        ...data,
        generatedAt: new Date().toLocaleString('vi-VN'),
      });
      res.json({ ok: true, fileName: data.fileName, sheets });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/preview/word', async (req, res) => {
    try {
      const data = wordReportData(req.body || {});
      const buffer = await buildWordReport(data);
      res.json({
        ok: true,
        fileName: data.fileName,
        generatedAt: data.generatedAt,
        html: docxToHtml(buffer),
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.get('/api/methods', (_req, res) => {
    res.json({ ok: true, max: MAX_METHODS, methods: listMethods(methodsFile, methodsDir) });
  });

  app.post('/api/methods', (req, res) => {
    methodUpload.array('files', MAX_METHODS)(req, res, (error) => {
      if (error) {
        res.status(400).json({ ok: false, error: error.message });
        return;
      }
      const files = req.files || [];
      if (!files.length) {
        res.status(400).json({ ok: false, error: 'Không có file phương pháp được gửi lên.' });
        return;
      }
      try {
        const result = addMethods(
          files.map((file) => ({ file: file.filename, name: file.originalname, size: file.size })),
          methodsFile,
          methodsDir
        );
        res.json({ ok: true, max: MAX_METHODS, ...result });
      } catch (err) {
        for (const file of files) fs.rmSync(path.join(methodsDir, file.filename), { force: true });
        res.status(400).json({ ok: false, error: err.message });
      }
    });
  });

  app.delete('/api/methods/:file', (req, res) => {
    const removed = removeMethod(req.params.file, methodsFile, methodsDir);
    if (!removed) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy file phương pháp.' });
      return;
    }
    res.json({ ok: true, methods: listMethods(methodsFile, methodsDir) });
  });

  app.get('/api/schedule', (_req, res) => {
    try {
      const schedule = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
      res.json(schedule);
    } catch {
      res.status(404).json({ ok: false, error: 'Chưa có tiến độ được lưu.' });
    }
  });

  app.post('/api/schedule', (req, res) => {
    try {
      const schedule = req.body || {};
      if (!Array.isArray(schedule.tasks) || schedule.tasks.length === 0) {
        res.status(400).json({ ok: false, error: 'Tiến độ phải có danh sách công tác.' });
        return;
      }
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(schedule, null, 2), 'utf8');
      const actor = resolveActorName(req, auth);
      const srcText = String(schedule.scheduleSource || '').trim() ||
        (schedule.fileName
          ? `Nguồn: ${schedule.fileName} · ${schedule.tasks.length} công tác`
          : `Tiến độ đồng bộ (${schedule.tasks.length} công tác)`);
      const ws = writeWorkspace(
        {
          schedule,
          scheduleSource: srcText,
        },
        actor,
        'schedule'
      );
      res.json({ ok: true, file: 'tien_do.json', taskCount: schedule.tasks.length, workspaceVersion: ws.version });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/schedule/generate', (req, res) => {
    try {
      const body = req.body || {};
      const elements = slimElements(body.elements);
      if (elements.length === 0) {
        res.status(400).json({ ok: false, error: 'Không có cấu kiện để lập tiến độ.' });
        return;
      }
      const schedule = buildAutoSchedule(elements, body.options || {});
      const save = body.save !== false && body.options?.save !== false;
      let wsVersion = null;
      if (save) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(schedule, null, 2), 'utf8');
        const ws = writeWorkspace(
          {
            schedule,
            scheduleSource: `Nguồn: tự động từ mô hình · ${schedule.tasks.length} công tác`,
          },
          resolveActorName(req, auth),
          'schedule'
        );
        wsVersion = ws.version;
      }
      res.json({ ...schedule, saved: save, ...(save ? { savedTo: SCHEDULE_FILE, workspaceVersion: wsVersion } : {}) });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  const scheduleImportUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!SCHEDULE_IMPORT_EXTENSIONS.includes(ext)) {
        cb(new Error(`Chỉ nhận file tiến độ: ${SCHEDULE_IMPORT_EXTENSIONS.join(', ')}`));
        return;
      }
      cb(null, true);
    },
  });

  app.post('/api/schedule/import', (req, res) => {
    scheduleImportUpload.single('file')(req, res, async (error) => {
      if (error) {
        res.status(400).json({ ok: false, error: error.message });
        return;
      }
      if (!req.file) {
        res.status(400).json({ ok: false, error: 'Chưa chọn file tiến độ.' });
        return;
      }
      try {
        let elements = [];
        if (req.body?.elements) elements = JSON.parse(req.body.elements);
        if (!Array.isArray(elements)) throw new Error('Dữ liệu cấu kiện không hợp lệ.');
        const result = await buildImportedSchedule(req.file.buffer, req.file.originalname, elements);
        res.json({ ok: true, schedule: result.schedule, mapping: result.mapping });
      } catch (err) {
        res.status(400).json({ ok: false, error: err.message });
      }
    });
  });

  app.get('/api/schedule/template', (_req, res) => {
    const csv = [
      'ID,Name,Start,Finish,DurationDays,IfcStorey,IfcClass,Progress',
      'T01,"Chuẩn bị mặt bằng",2026-12-01,2026-12-03,3,,,',
      'T02,"Cột tầng 1",2026-12-04,2026-12-05,2,00_TANG_01,IfcColumn,',
      'T03,"Sàn tầng 1",2026-12-06,2026-12-07,2,00_TANG_01,IfcSlab,50%',
    ].join('\r\n');
    res.setHeader('Content-Disposition', 'attachment; filename="tien_do_mau.csv"');
    res.type('text/csv; charset=utf-8').send(`﻿${csv}`);
  });

  app.post('/api/report/word', async (req, res) => {
    try {
      const data = wordReportData(req.body || {});
      const saved = await writeWordReport(data, OUTPUT_DIR);
      res.json({
        ok: true,
        ...saved,
        outputDir: OUTPUT_DIR,
        download: { docx: `/api/download/${encodeURIComponent(saved.docxFile)}` },
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/query', (req, res) => {
    try {
      const body = req.body || {};
      const elements = slimElements(body.elements);
      const result = runNaturalLanguageQuery(body.query, elements, { rates: loadRates() });
      res.json(result);
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  const bcfImportUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (!/\.(bcfzip|bcf|zip)$/i.test(file.originalname)) {
        cb(new Error('Chỉ chấp nhận file .bcfzip, .bcf hoặc .zip'));
        return;
      }
      cb(null, true);
    },
  });

  app.get('/api/bcf/topics', (_req, res) => {
    res.json({ ok: true, topics: readTopics(bcfFile) });
  });

  app.post('/api/bcf/topics', (req, res) => {
    try {
      const topic = buildBcfTopic(req.body || {}, bcfSnapshotDir);
      const topics = readTopics(bcfFile);
      topics.unshift(topic);
      writeTopics(bcfFile, topics);
      res.status(201).json({ ok: true, topic, topics });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.patch('/api/bcf/topics/:guid', (req, res) => {
    const topics = readTopics(bcfFile);
    const idx = topics.findIndex((t) => t.guid === req.params.guid);
    if (idx < 0) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy BCF topic.' });
      return;
    }
    const patch = req.body || {};
    const allowed = ['title', 'description', 'topicType', 'topicStatus', 'priority', 'assignedTo'];
    for (const key of allowed) {
      if (patch[key] !== undefined) topics[idx][key] = String(patch[key]).trim();
    }
    topics[idx].modifiedDate = new Date().toISOString();
    writeTopics(bcfFile, topics);
    res.json({ ok: true, topic: topics[idx], topics });
  });

  app.delete('/api/bcf/topics/:guid', (req, res) => {
    const topics = readTopics(bcfFile);
    const target = topics.find((t) => t.guid === req.params.guid);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy BCF topic.' });
      return;
    }
    if (target.snapshotFile) {
      fs.rmSync(path.join(bcfSnapshotDir, path.basename(target.snapshotFile)), { force: true });
    }
    const remaining = topics.filter((t) => t.guid !== req.params.guid);
    writeTopics(bcfFile, remaining);
    res.json({ ok: true, topics: remaining });
  });

  app.post('/api/bcf/topics/:guid/comments', (req, res) => {
    const topics = readTopics(bcfFile);
    const topic = topics.find((t) => t.guid === req.params.guid);
    if (!topic) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy BCF topic.' });
      return;
    }
    const text = String(req.body?.comment || '').trim();
    if (!text) {
      res.status(400).json({ ok: false, error: 'Nội dung bình luận không được rỗng.' });
      return;
    }
    const comment = {
      guid: crypto.randomUUID(),
      date: new Date().toISOString(),
      author: String(req.body?.author || 'Kỹ sư BIM').trim(),
      comment: text,
    };
    topic.comments = Array.isArray(topic.comments) ? [...topic.comments, comment] : [comment];
    topic.modifiedDate = comment.date;
    writeTopics(bcfFile, topics);
    res.status(201).json({ ok: true, comment, topic, topics });
  });

  app.get('/api/bcf/export', (req, res) => {
    try {
      let topics = readTopics(bcfFile);
      if (req.query.guid) {
        const guids = new Set(String(req.query.guid).split(',').map((s) => s.trim()));
        topics = topics.filter((t) => guids.has(t.guid));
      }
      if (topics.length === 0) {
        res.status(400).json({ ok: false, error: 'Chưa có BCF topic nào để xuất .bcfzip.' });
        return;
      }
      const zipBuffer = exportBcfZip(topics, bcfSnapshotDir);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="ifc-issues-${stamp}.bcfzip"`);
      res.send(zipBuffer);
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/bcf/import', (req, res) => {
    bcfImportUpload.single('file')(req, res, (error) => {
      if (error) {
        res.status(400).json({ ok: false, error: error.message });
        return;
      }
      if (!req.file) {
        res.status(400).json({ ok: false, error: 'Chưa chọn file .bcfzip để nhập.' });
        return;
      }
      try {
        const imported = importBcfZip(req.file.buffer, bcfSnapshotDir);
        const existing = readTopics(bcfFile);
        const byGuid = new Map(existing.map((t) => [t.guid, t]));
        for (const t of imported) byGuid.set(t.guid, t);
        const merged = [...byGuid.values()];
        writeTopics(bcfFile, merged);
        res.json({ ok: true, importedCount: imported.length, imported, topics: merged });
      } catch (err) {
        res.status(400).json({ ok: false, error: err.message });
      }
    });
  });

  app.get('/api/bcf/snapshots/:file', (req, res) => {
    const file = safeFileName(req.params.file);
    const full = path.join(bcfSnapshotDir, file);
    if (!full.startsWith(bcfSnapshotDir) || !fs.existsSync(full)) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy ảnh snapshot.' });
      return;
    }
    res.sendFile(full);
  });

  app.get('/api/download/:name', (req, res) => {
    const name = safeFileName(req.params.name);
    const filePath = path.join(OUTPUT_DIR, name);
    if (!filePath.startsWith(OUTPUT_DIR) || !fs.existsSync(filePath)) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy file báo cáo.' });
      return;
    }
    res.download(filePath, name);
  });

  // Nạp lại file IFC đã lưu (khôi phục phiên / link chia sẻ điện thoại). Nén gzip để tải nhanh qua 4G.
  const modelGzipCache = new Map();
  app.get('/api/model/:name', (req, res) => {
    const name = safeFileName(req.params.name);
    let filePath = path.join(UPLOAD_DIR, name);
    if (!filePath.startsWith(UPLOAD_DIR) || !fs.existsSync(filePath)) {
      if (name === path.basename(SAMPLE_IFC) && fs.existsSync(SAMPLE_IFC)) {
        filePath = SAMPLE_IFC;
      } else {
        res.status(404).json({ ok: false, error: 'Không tìm thấy file mô hình đã lưu.' });
        return;
      }
    }
    const accept = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(accept)) {
      res.sendFile(filePath);
      return;
    }
    try {
      const stat = fs.statSync(filePath);
      let entry = modelGzipCache.get(filePath);
      if (!entry || entry.mtimeMs !== stat.mtimeMs) {
        entry = { mtimeMs: stat.mtimeMs, gz: zlib.gzipSync(fs.readFileSync(filePath), { level: 6 }) };
        modelGzipCache.set(filePath, entry);
        if (modelGzipCache.size > 6) modelGzipCache.delete(modelGzipCache.keys().next().value);
      }
      res.status(200);
      res.setHeader('Content-Type', 'application/octet-stream');
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Content-Length', String(entry.gz.length));
      res.send(entry.gz);
    } catch {
      res.sendFile(filePath);
    }
  });

  const distDir = path.join(ROOT_DIR, 'dist');
  if (fs.existsSync(distDir)) {
    const staticGzipCache = new Map();
    const MIME_BY_EXT = {
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.wasm': 'application/wasm',
      '.html': 'text/html; charset=utf-8',
    };
    const HASHED_ASSET_RE = /-[A-Za-z0-9_-]{8}\.(?:js|css|wasm)$/;

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const accept = String(req.headers['accept-encoding'] || '');
      if (!/\bgzip\b/i.test(accept)) return next();

      const relPath = req.path === '/' ? '/index.html' : req.path;
      const ext = path.extname(relPath).toLowerCase();
      if (!MIME_BY_EXT[ext]) return next();

      const fullPath = path.resolve(distDir, `.${relPath}`);
      if (!fullPath.startsWith(distDir)) return next();

      let stat;
      try {
        stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size < 1024) return next();
      } catch {
        return next();
      }

      const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}-gz"`;
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');

      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }

      let entry = staticGzipCache.get(fullPath);
      if (!entry || entry.mtimeMs !== stat.mtimeMs) {
        const raw = fs.readFileSync(fullPath);
        const gz = zlib.gzipSync(raw, { level: 6 });
        entry = { mtimeMs: stat.mtimeMs, gz };
        staticGzipCache.set(fullPath, entry);
      }

      res.setHeader('Content-Type', MIME_BY_EXT[ext]);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', String(entry.gz.length));
      if (req.method === 'HEAD') res.end();
      else res.end(entry.gz);
    });

    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (HASHED_ASSET_RE.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          }
        },
      })
    );
  }

  return app;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const app = createApp();
  const HOST = process.env.HOST || '0.0.0.0';
  app.listen(PORT, HOST, () => {
    console.log(`Server IFC 4D/5D: http://127.0.0.1:${PORT}`);
    for (const it of lanAddresses()) {
      console.log(`  Điện thoại cùng Wi-Fi/LAN mở: http://${it.address}:${PORT}  (${it.name})`);
    }
    console.log(`Dữ liệu và báo cáo: ${path.join(ROOT_DIR, 'bim tc')}`);
  });
}
