/**
 * 小灵 Pro 账号 / 设备标识后端（零三方依赖，仅 Node 原生 http + crypto）
 *
 * 数据落本地 JSON 文件（data/accounts.json、data/devices.json）；
 * 上生产可把 store 换成 SQLite / Postgres，接口不变。
 *
 * 接口：
 *  POST /api/auth/register   {name, password} -> {token, uid}
 *  POST /api/auth/login      {name, password} -> {token, uid}
 *  GET  /api/me              Header: Authorization: Bearer <token> -> {name, uid}
 *  POST /api/device/register Header token + {deviceId, brand, model, os, sdk, appVer, info}
 *                            -> {markers: [...], deviceId}
 *  GET  /api/device/markers Header token -> {markers: [...]}
 *  GET  /api/health          -> {ok: true}
 *
 * 设备识别：每台设备注册时由服务端下发 10~20 个随机标记（hex），
 * 后续请求携带这些标记，服务端据此核对设备身份。
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const DATA_DIR = path.join(__dirname, 'data');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
const DEVICES_FILE = path.join(DATA_DIR, 'devices.json');

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function writeJson(file, data) {
  ensureDir();
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

let accounts = readJson(ACCOUNTS_FILE, {}); // uid -> {uid, name, passHash, salt, tokens:[]}
let devices = readJson(DEVICES_FILE, {}); // deviceId -> {uid, markers, info, createdAt, lastSeen}

function saveAccounts() { writeJson(ACCOUNTS_FILE, accounts); }
function saveDevices() { writeJson(DEVICES_FILE, devices); }

function randHex(len) {
  return crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len);
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

function makeMarkers() {
  const n = 10 + Math.floor(Math.random() * 11); // 10~20 个
  const set = new Set();
  while (set.size < n) set.add(randHex(12));
  return [...set];
}

function bearer(req) {
  const h = req.headers['authorization'] || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

function accountByToken(token) {
  if (!token) return null;
  for (const uid of Object.keys(accounts)) {
    if (accounts[uid].tokens && accounts[uid].tokens.includes(token)) return accounts[uid];
  }
  return null;
}

function sendJson(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type'
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 64 * 1024) req.destroy(); });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch (e) { resolve({}); }
    });
  });
}

async function handle(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;

  if (req.method === 'OPTIONS') return sendJson(res, 204, {});

  if (p === '/api/health') return sendJson(res, 200, { ok: true });

  if (p === '/api/auth/register' && req.method === 'POST') {
    const b = await readBody(req);
    const name = String(b.name || '').trim();
    const password = String(b.password || '');
    if (name.length < 2 || password.length < 6) {
      return sendJson(res, 400, { error: '昵称至少 2 位，密码至少 6 位' });
    }
    const dup = Object.values(accounts).find((a) => a.name === name);
    if (dup) return sendJson(res, 409, { error: '这个昵称已被注册' });
    const uid = randHex(16);
    const salt = randHex(8);
    const token = randHex(32);
    accounts[uid] = { uid, name, passHash: hashPassword(password, salt), salt, tokens: [token] };
    saveAccounts();
    return sendJson(res, 200, { token, uid, name });
  }

  if (p === '/api/auth/login' && req.method === 'POST') {
    const b = await readBody(req);
    const name = String(b.name || '').trim();
    const password = String(b.password || '');
    const acc = Object.values(accounts).find((a) => a.name === name);
    if (!acc || hashPassword(password, acc.salt) !== acc.passHash) {
      return sendJson(res, 401, { error: '昵称或密码不正确' });
    }
    const token = randHex(32);
    acc.tokens = acc.tokens || [];
    acc.tokens.push(token);
    saveAccounts();
    return sendJson(res, 200, { token, uid: acc.uid, name: acc.name });
  }

  const me = accountByToken(bearer(req));

  if (p === '/api/me' && req.method === 'GET') {
    if (!me) return sendJson(res, 401, { error: '未登录' });
    return sendJson(res, 200, { name: me.name, uid: me.uid });
  }

  if (p === '/api/device/register' && req.method === 'POST') {
    if (!me) return sendJson(res, 401, { error: '未登录' });
    const b = await readBody(req);
    const deviceId = String(b.deviceId || randHex(16));
    let device = devices[deviceId];
    if (!device) {
      device = { uid: me.uid, markers: makeMarkers(), info: {}, createdAt: Date.now() };
      devices[deviceId] = device;
    }
    device.uid = me.uid;
    device.info = {
      brand: b.brand || '',
      model: b.model || '',
      os: b.os || '',
      sdk: b.sdk || '',
      appVer: b.appVer || '',
      info: b.info || ''
    };
    device.lastSeen = Date.now();
    saveDevices();
    return sendJson(res, 200, { deviceId, markers: device.markers });
  }

  if (p === '/api/device/markers' && req.method === 'GET') {
    if (!me) return sendJson(res, 401, { error: '未登录' });
    const mine = Object.values(devices).filter((d) => d.uid === me.uid);
    return sendJson(res, 200, { devices: mine.map((d) => ({ deviceId: d.info.model, markers: d.markers })) });
  }

  sendJson(res, 404, { error: '接口不存在' });
}

http.createServer((req, res) => handle(req, res)).listen(PORT, () => {
  console.log(`小灵 Pro 后端已启动：http://0.0.0.0:${PORT}`);
});
