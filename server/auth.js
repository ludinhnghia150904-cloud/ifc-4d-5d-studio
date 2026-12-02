// Quản lý tài khoản kỹ sư đăng nhập từ xa, phân quyền hiện trường & nhật ký truy cập.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ROLES = {
  viewer: 'Chỉ xem hiện trường',
  bcf_reporter: 'Giám sát (Xem + Gửi lỗi BCF)',
  editor: 'Kỹ sư BIM (Xem + Sửa tiến độ & BCF)',
};

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const actual = crypto.scryptSync(String(password), salt, 32);
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function detectDeviceLabel(ua = '') {
  const s = String(ua);
  const app = /Zalo/i.test(s) ? ' (Zalo)' : /FBAN|FBAV/i.test(s) ? ' (Messenger)' : '';
  if (/iPhone/i.test(s)) return `iPhone${app}`;
  if (/iPad/i.test(s)) return `iPad${app}`;
  if (/Android/i.test(s)) return `Android${app}`;
  if (/Windows/i.test(s)) return `Windows PC${app}`;
  if (/Macintosh/i.test(s)) return `Mac${app}`;
  return `Trình duyệt${app}`;
}

export function createAuthManager(dataDir) {
  const authFile = path.join(dataDir, 'users.json');
  const sessions = new Map(); // token -> { token, userId, username, fullName, role, ip, device, createdAt }

  function defaultStore() {
    const def = hashPassword('123456');
    const adm = hashPassword('admin123');
    return {
      requireRemoteLogin: true,
      users: [
        {
          id: 'u-default-admin',
          username: 'admin',
          fullName: 'Quản trị BIM',
          role: 'editor',
          active: true,
          salt: adm.salt,
          hash: adm.hash,
          createdAt: new Date().toISOString(),
          lastLoginAt: null,
          loginCount: 0,
        },
        {
          id: 'u-default-kysu',
          username: 'kysu',
          fullName: 'Kỹ sư Hiện trường',
          role: 'viewer',
          active: true,
          salt: def.salt,
          hash: def.hash,
          createdAt: new Date().toISOString(),
          lastLoginAt: null,
          loginCount: 0,
        },
      ],
      logs: [],
    };
  }

  function readStore() {
    try {
      if (fs.existsSync(authFile)) {
        const parsed = JSON.parse(fs.readFileSync(authFile, 'utf8'));
        if (parsed && Array.isArray(parsed.users)) {
          return {
            requireRemoteLogin: parsed.requireRemoteLogin !== false,
            users: parsed.users,
            logs: Array.isArray(parsed.logs) ? parsed.logs : [],
          };
        }
      }
    } catch {}
    const init = defaultStore();
    writeStore(init);
    return init;
  }

  function writeStore(store) {
    fs.mkdirSync(path.dirname(authFile), { recursive: true });
    fs.writeFileSync(authFile, JSON.stringify(store, null, 2), 'utf8');
  }

  function sanitizeUser(u) {
    return {
      id: u.id,
      username: u.username,
      fullName: u.fullName,
      role: ROLES[u.role] ? u.role : 'viewer',
      roleLabel: ROLES[u.role] || ROLES.viewer,
      active: u.active !== false,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt || null,
      loginCount: u.loginCount || 0,
    };
  }

  function parseTokenFromReq(req) {
    const authHeader = String(req.headers.authorization || '');
    if (/^Bearer\s+/i.test(authHeader)) {
      return authHeader.replace(/^Bearer\s+/i, '').trim();
    }
    if (req.headers['x-auth-token']) {
      return String(req.headers['x-auth-token']).trim();
    }
    const cookieHeader = String(req.headers.cookie || '');
    for (const part of cookieHeader.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'ifc_token') return decodeURIComponent(rest.join('='));
    }
    if (req.query?.token) return String(req.query.token).trim();
    return '';
  }

  function getSessionFromReq(req) {
    const token = parseTokenFromReq(req);
    if (!token) return null;
    const sess = sessions.get(token);
    if (!sess) return null;
    // Kiểm tra tài khoản còn tồn tại và đang mở không
    const store = readStore();
    const u = store.users.find((x) => x.id === sess.userId);
    if (!u || u.active === false) {
      sessions.delete(token);
      return null;
    }
    sess.role = u.role;
    sess.fullName = u.fullName;
    return sess;
  }

  function login(username, password, req) {
    const cleanUser = String(username || '').trim().toLowerCase();
    const store = readStore();
    const u = store.users.find((x) => String(x.username || '').toLowerCase() === cleanUser);
    if (!u) {
      return { ok: false, error: 'Sai tên đăng nhập hoặc mật khẩu.' };
    }
    if (u.active === false) {
      return { ok: false, error: 'Tài khoản này đang bị tạm khóa bởi Quản trị viên.' };
    }
    if (!verifyPassword(String(password || ''), u.salt, u.hash)) {
      return { ok: false, error: 'Sai tên đăng nhập hoặc mật khẩu.' };
    }

    const token = crypto.randomBytes(24).toString('base64url');
    const ip =
      String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '')
        .split(',')[0]
        .replace(/^::ffff:/, '')
        .trim() || 'unknown';
    const device = detectDeviceLabel(req.headers['user-agent']);
    const now = new Date().toISOString();

    u.lastLoginAt = now;
    u.loginCount = (u.loginCount || 0) + 1;
    store.logs.unshift({
      time: now,
      username: u.username,
      fullName: u.fullName,
      role: u.role,
      device,
      ip,
    });
    if (store.logs.length > 60) store.logs.length = 60;
    writeStore(store);

    const session = {
      token,
      userId: u.id,
      username: u.username,
      fullName: u.fullName,
      role: u.role,
      device,
      ip,
      createdAt: now,
    };
    sessions.set(token, session);
    return { ok: true, token, user: sanitizeUser(u) };
  }

  function logout(req) {
    const token = parseTokenFromReq(req);
    if (token) sessions.delete(token);
  }

  function getAdminOverview() {
    const store = readStore();
    return {
      ok: true,
      requireRemoteLogin: store.requireRemoteLogin !== false,
      roles: ROLES,
      users: store.users.map(sanitizeUser),
      activeSessions: [...sessions.values()].map((s) => ({
        tokenPrefix: s.token.slice(0, 8),
        token: s.token,
        username: s.username,
        fullName: s.fullName,
        role: s.role,
        device: s.device,
        ip: s.ip,
        createdAt: s.createdAt,
      })),
      logs: store.logs.slice(0, 30),
    };
  }

  function setRequireLogin(flag) {
    const store = readStore();
    store.requireRemoteLogin = Boolean(flag);
    writeStore(store);
    return store.requireRemoteLogin;
  }

  function createUser({ username, password, fullName, role }) {
    const cleanUser = String(username || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '');
    if (!cleanUser || cleanUser.length < 2) {
      throw new Error('Tên đăng nhập cần ít nhất 2 ký tự (không khoảng trắng).');
    }
    if (!password || String(password).length < 4) {
      throw new Error('Mật khẩu cần ít nhất 4 ký tự.');
    }
    const store = readStore();
    if (store.users.some((x) => x.username.toLowerCase() === cleanUser)) {
      throw new Error(`Tài khoản "${cleanUser}" đã tồn tại.`);
    }
    const { salt, hash } = hashPassword(password);
    const validRole = ROLES[role] ? role : 'viewer';
    const nextUser = {
      id: `u-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      username: cleanUser,
      fullName: String(fullName || cleanUser).trim(),
      role: validRole,
      active: true,
      salt,
      hash,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      loginCount: 0,
    };
    store.users.push(nextUser);
    writeStore(store);
    return sanitizeUser(nextUser);
  }

  function updateUser(id, patch = {}) {
    const store = readStore();
    const u = store.users.find((x) => x.id === id);
    if (!u) throw new Error('Không tìm thấy tài khoản.');
    if (patch.fullName !== undefined) u.fullName = String(patch.fullName || u.username).trim();
    if (patch.role !== undefined && ROLES[patch.role]) u.role = patch.role;
    if (patch.active !== undefined) {
      u.active = Boolean(patch.active);
      if (!u.active) {
        for (const [tk, s] of sessions) {
          if (s.userId === u.id) sessions.delete(tk);
        }
      }
    }
    if (patch.password !== undefined && String(patch.password).trim() !== '') {
      if (String(patch.password).length < 4) throw new Error('Mật khẩu mới cần ít nhất 4 ký tự.');
      const { salt, hash } = hashPassword(patch.password);
      u.salt = salt;
      u.hash = hash;
    }
    writeStore(store);
    return sanitizeUser(u);
  }

  function deleteUser(id) {
    const store = readStore();
    const before = store.users.length;
    store.users = store.users.filter((x) => x.id !== id);
    if (store.users.length === before) throw new Error('Không tìm thấy tài khoản để xóa.');
    for (const [tk, s] of sessions) {
      if (s.userId === id) sessions.delete(tk);
    }
    writeStore(store);
  }

  function revokeSessions(token = null) {
    if (token) sessions.delete(token);
    else sessions.clear();
  }

  return {
    isRequireLogin: () => readStore().requireRemoteLogin !== false,
    getSessionFromReq,
    login,
    logout,
    getAdminOverview,
    setRequireLogin,
    createUser,
    updateUser,
    deleteUser,
    revokeSessions,
  };
}
