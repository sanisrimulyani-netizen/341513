const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { URL } = require('url');

const PORT = process.env.PORT || 8080;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');

const sessions = new Map();

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function readJson(file) {
  const p = path.join(DATA_DIR, file);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeJson(file, data) {
  const p = path.join(DATA_DIR, file);
  fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
}

function nextId(list) {
  if (!list.length) return 1;
  return Math.max(...list.map((x) => x.id)) + 1;
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(text);
}

function getCookie(req, name) {
  const cookie = req.headers.cookie || '';
  const parts = cookie.split(';').map((s) => s.trim());
  for (const part of parts) {
    const [k, ...v] = part.split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, {
    userId: user.id,
    role: user.role,
    username: user.username,
    expires: Date.now() + 24 * 60 * 60 * 1000
  });
  return token;
}

function getSession(req) {
  const token = getCookie(req, 'session');
  if (!token) return null;
  const session = sessions.get(token);
  if (!session || session.expires < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session;
}

function requireAuth(req, res, role) {
  const session = getSession(req);
  if (!session) {
    sendJson(res, 401, { error: '请先登录' });
    return null;
  }
  if (role && session.role !== role) {
    sendJson(res, 403, { error: '无权限' });
    return null;
  }
  return session;
}

function parseTimeToMinutes(timeStr) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(timeStr);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function isMorningRun(endTime) {
  const minutes = parseTimeToMinutes(endTime);
  if (minutes === null) return null;
  return minutes < 9 * 60;
}

function getUnitPrice(school, morning) {
  return morning ? school.morning_price : school.evening_price;
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function mimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml'
  };
  return map[ext] || 'application/octet-stream';
}

function serveStatic(req, res, urlPath) {
  let filePath = path.join(PUBLIC_DIR, urlPath === '/' ? 'login.html' : urlPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, 'Forbidden');
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    sendText(res, 404, 'Not Found');
    return;
  }
  const content = fs.readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': mimeType(filePath) });
  res.end(content);
}

function escapeCsv(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function exportOrdersCsv(orders, users, schools) {
  const userMap = Object.fromEntries(users.map((u) => [u.id, u.username]));
  const schoolMap = Object.fromEntries(schools.map((s) => [s.id, s.name]));
  const headers = [
    '订单ID', '提交日期', '用户名', '学校', '其他学校全名', '跑步类型',
    '开始时间', '结束时间', '每周跑步日期', '单价', '公里数', '预计消费金额', '状态'
  ];
  const rows = orders.map((o) => [
    o.id,
    o.submit_date,
    userMap[o.user_id] || o.user_id,
    schoolMap[o.school_id] || o.school_id,
    o.other_school_name,
    o.run_type,
    o.start_time,
    o.end_time,
    o.weekly_days,
    o.unit_price,
    o.kilometers,
    o.total_amount,
    o.status
  ]);
  const bom = '\uFEFF';
  return bom + [headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\r\n');
}

async function handleApi(req, res, urlPath) {
  const method = req.method;
  const session = getSession(req);

  if (method === 'POST' && urlPath === '/api/login') {
    const body = await parseBody(req);
    const users = readJson('users.json') || [];
    const user = users.find((u) => u.username === body.username);
    if (!user || user.password_hash !== hashPassword(body.password || '')) {
      return sendJson(res, 401, { error: '用户名或密码错误' });
    }
    if (user.banned) {
      return sendJson(res, 403, { error: '账号已被封禁，请联系管理员' });
    }
    const token = createSession(user);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': `session=${token}; HttpOnly; Path=/; Max-Age=86400`
    });
    return res.end(JSON.stringify({
      ok: true,
      role: user.role,
      username: user.username,
      balance: user.balance
    }));
  }

  if (method === 'POST' && urlPath === '/api/logout') {
    const token = getCookie(req, 'session');
    if (token) sessions.delete(token);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': 'session=; HttpOnly; Path=/; Max-Age=0'
    });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (method === 'GET' && urlPath === '/api/me') {
    if (!session) return sendJson(res, 401, { error: '未登录' });
    const users = readJson('users.json') || [];
    const user = users.find((u) => u.id === session.userId);
    if (!user) return sendJson(res, 401, { error: '用户不存在' });
    return sendJson(res, 200, {
      id: user.id,
      username: user.username,
      role: user.role,
      balance: user.balance,
      banned: user.banned
    });
  }

  if (method === 'GET' && urlPath === '/api/announcement') {
    const ann = readJson('announcement.json') || { content: '' };
    return sendJson(res, 200, ann);
  }

  if (method === 'GET' && urlPath === '/api/schools') {
    const schools = readJson('schools.json') || [];
    return sendJson(res, 200, schools);
  }

  if (method === 'POST' && urlPath === '/api/orders') {
    if (!session || session.role !== 'user') {
      return sendJson(res, 403, { error: '仅客户可提交订单' });
    }
    const body = await parseBody(req);
    const users = readJson('users.json') || [];
    const user = users.find((u) => u.id === session.userId);
    if (!user || user.banned) return sendJson(res, 403, { error: '账号不可用' });

    const schools = readJson('schools.json') || [];
    const school = schools.find((s) => s.id === Number(body.school_id));
    if (!school) return sendJson(res, 400, { error: '请选择有效学校' });

    const isOther = school.name === '其他学校';
    const otherName = (body.other_school_name || '').trim();
    if (isOther && !otherName) {
      return sendJson(res, 400, { error: '选择其他学校时请填写学校全名' });
    }
    if (!isOther && otherName) {
      return sendJson(res, 400, { error: '未选择其他学校时，其他学校全名请留空' });
    }

    const startTime = (body.start_time || '').trim();
    const endTime = (body.end_time || '').trim();
    if (parseTimeToMinutes(startTime) === null || parseTimeToMinutes(endTime) === null) {
      return sendJson(res, 400, { error: '跑步时间格式错误，请使用24小时制 HH:MM' });
    }
    if (parseTimeToMinutes(startTime) >= parseTimeToMinutes(endTime)) {
      return sendJson(res, 400, { error: '结束时间必须晚于开始时间' });
    }

    const morning = isMorningRun(endTime);
    const runType = morning ? '晨跑' : '非晨跑';
    const expectedPrice = getUnitPrice(school, morning);
    const selectedRunType = body.run_type;

    if (selectedRunType === '非晨跑' && morning) {
      return sendJson(res, 400, { error: '当前选择时间为晨跑，请修改时间或跑步类型！！' });
    }
    if (selectedRunType === '晨跑' && !morning) {
      return sendJson(res, 400, { error: '当前选择时间为非晨跑，请修改时间或跑步类型！！' });
    }

    const weeklyDays = (body.weekly_days || '').trim();
    if (!/^[1-7]+$/.test(weeklyDays)) {
      return sendJson(res, 400, { error: '每周跑步日期格式错误，请填写1-7的数字，如1234567' });
    }

    const kilometers = Number(body.kilometers);
    if (!kilometers || kilometers <= 0) {
      return sendJson(res, 400, { error: '请填写有效公里数' });
    }

    const unitPrice = Number(body.unit_price);
    if (Math.abs(unitPrice - expectedPrice) > 0.001) {
      return sendJson(res, 400, { error: '单价与学校及跑步类型不匹配，请刷新后重试' });
    }

    const totalAmount = Math.round(kilometers * unitPrice * 100) / 100;
    const expectedTotal = Math.round(Number(body.total_amount) * 100) / 100;
    if (Math.abs(totalAmount - expectedTotal) > 0.01) {
      return sendJson(res, 400, { error: '预计消费金额计算有误' });
    }

    if (user.balance < totalAmount) {
      return sendJson(res, 400, { error: `余额不足，当前余额 ${user.balance} 元，需要 ${totalAmount} 元` });
    }

    user.balance = Math.round((user.balance - totalAmount) * 100) / 100;
    writeJson('users.json', users);

    const orders = readJson('orders.json') || [];
    const order = {
      id: nextId(orders),
      user_id: user.id,
      school_id: school.id,
      other_school_name: isOther ? otherName : ' ',
      run_type: runType,
      start_time: startTime,
      end_time: endTime,
      weekly_days: weeklyDays,
      unit_price: unitPrice,
      kilometers,
      total_amount: totalAmount,
      submit_date: todayStr(),
      created_at: new Date().toISOString(),
      status: '已提交'
    };
    orders.push(order);
    writeJson('orders.json', orders);

    const transactions = readJson('transactions.json') || [];
    transactions.push({
      id: nextId(transactions),
      user_id: user.id,
      type: '消费',
      amount: -totalAmount,
      balance_after: user.balance,
      remark: `订单#${order.id} 代跑消费`,
      created_at: new Date().toISOString()
    });
    writeJson('transactions.json', transactions);

    return sendJson(res, 200, { ok: true, order, balance: user.balance });
  }

  if (method === 'GET' && urlPath === '/api/my-orders') {
    if (!session || session.role !== 'user') {
      return sendJson(res, 403, { error: '无权限' });
    }
    const orders = (readJson('orders.json') || []).filter((o) => o.user_id === session.userId);
    return sendJson(res, 200, orders.reverse());
  }

  // Admin APIs
  if (urlPath.startsWith('/api/admin')) {
    const admin = requireAuth(req, res, 'admin');
    if (!admin) return;

    if (method === 'GET' && urlPath === '/api/admin/stats') {
      const orders = readJson('orders.json') || [];
      const users = (readJson('users.json') || []).filter((u) => u.role === 'user');
      const todayOrders = orders.filter((o) => o.submit_date === todayStr());
      return sendJson(res, 200, {
        total_orders: orders.length,
        today_orders: todayOrders.length,
        total_users: users.length,
        active_users: users.filter((u) => !u.banned).length
      });
    }

    if (method === 'PUT' && urlPath === '/api/admin/announcement') {
      const body = await parseBody(req);
      writeJson('announcement.json', { content: body.content || '' });
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && urlPath === '/api/admin/users') {
      const users = (readJson('users.json') || []).filter((u) => u.role === 'user');
      return sendJson(res, 200, users.map(({ password_hash, ...u }) => u));
    }

    if (method === 'POST' && urlPath === '/api/admin/users') {
      const body = await parseBody(req);
      const username = (body.username || '').trim();
      const password = body.password || '';
      if (!username || !password) {
        return sendJson(res, 400, { error: '用户名和密码不能为空' });
      }
      const users = readJson('users.json') || [];
      if (users.some((u) => u.username === username)) {
        return sendJson(res, 400, { error: '用户名已存在' });
      }
      const user = {
        id: nextId(users),
        username,
        password_hash: hashPassword(password),
        role: 'user',
        balance: Number(body.balance) || 0,
        banned: false,
        created_at: new Date().toISOString()
      };
      users.push(user);
      writeJson('users.json', users);
      if (user.balance > 0) {
        const transactions = readJson('transactions.json') || [];
        transactions.push({
          id: nextId(transactions),
          user_id: user.id,
          type: '充值',
          amount: user.balance,
          balance_after: user.balance,
          remark: '开户初始充值',
          created_at: new Date().toISOString()
        });
        writeJson('transactions.json', transactions);
      }
      const { password_hash, ...safe } = user;
      return sendJson(res, 200, safe);
    }

    if (method === 'PUT' && /^\/api\/admin\/users\/\d+$/.test(urlPath)) {
      const userId = Number(urlPath.split('/').pop());
      const body = await parseBody(req);
      const users = readJson('users.json') || [];
      const user = users.find((u) => u.id === userId && u.role === 'user');
      if (!user) return sendJson(res, 404, { error: '用户不存在' });

      if (body.password) {
        user.password_hash = hashPassword(body.password);
      }
      if (typeof body.banned === 'boolean') {
        user.banned = body.banned;
      }
      writeJson('users.json', users);
      const { password_hash, ...safe } = user;
      return sendJson(res, 200, safe);
    }

    if (method === 'POST' && /^\/api\/admin\/users\/\d+\/balance$/.test(urlPath)) {
      const userId = Number(urlPath.split('/')[4]);
      const body = await parseBody(req);
      const amount = Number(body.amount);
      const type = body.type;
      if (!amount || amount <= 0) {
        return sendJson(res, 400, { error: '金额必须大于0' });
      }
      if (type !== '充值' && type !== '扣款') {
        return sendJson(res, 400, { error: '类型无效' });
      }
      const users = readJson('users.json') || [];
      const user = users.find((u) => u.id === userId && u.role === 'user');
      if (!user) return sendJson(res, 404, { error: '用户不存在' });

      if (type === '扣款' && user.balance < amount) {
        return sendJson(res, 400, { error: '余额不足，无法扣款' });
      }

      const delta = type === '充值' ? amount : -amount;
      user.balance = Math.round((user.balance + delta) * 100) / 100;
      writeJson('users.json', users);

      const transactions = readJson('transactions.json') || [];
      transactions.push({
        id: nextId(transactions),
        user_id: user.id,
        type,
        amount: delta,
        balance_after: user.balance,
        remark: body.remark || `${type}${amount}元`,
        created_at: new Date().toISOString()
      });
      writeJson('transactions.json', transactions);
      const { password_hash, ...safe } = user;
      return sendJson(res, 200, safe);
    }

    if (method === 'GET' && /^\/api\/admin\/users\/\d+\/transactions$/.test(urlPath)) {
      const userId = Number(urlPath.split('/')[4]);
      const transactions = (readJson('transactions.json') || []).filter((t) => t.user_id === userId);
      return sendJson(res, 200, transactions.reverse());
    }

    if (method === 'GET' && urlPath === '/api/admin/schools') {
      return sendJson(res, 200, readJson('schools.json') || []);
    }

    if (method === 'POST' && urlPath === '/api/admin/schools') {
      const body = await parseBody(req);
      const name = (body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: '学校名称不能为空' });
      const schools = readJson('schools.json') || [];
      const school = {
        id: nextId(schools),
        name,
        morning_price: Number(body.morning_price) || 0,
        evening_price: Number(body.evening_price) || 0
      };
      schools.push(school);
      writeJson('schools.json', schools);
      return sendJson(res, 200, school);
    }

    if (method === 'PUT' && /^\/api\/admin\/schools\/\d+$/.test(urlPath)) {
      const schoolId = Number(urlPath.split('/').pop());
      const body = await parseBody(req);
      const schools = readJson('schools.json') || [];
      const school = schools.find((s) => s.id === schoolId);
      if (!school) return sendJson(res, 404, { error: '学校不存在' });
      if (body.name) school.name = body.name.trim();
      if (body.morning_price !== undefined) school.morning_price = Number(body.morning_price);
      if (body.evening_price !== undefined) school.evening_price = Number(body.evening_price);
      writeJson('schools.json', schools);
      return sendJson(res, 200, school);
    }

    if (method === 'DELETE' && /^\/api\/admin\/schools\/\d+$/.test(urlPath)) {
      const schoolId = Number(urlPath.split('/').pop());
      let schools = readJson('schools.json') || [];
      const school = schools.find((s) => s.id === schoolId);
      if (!school) return sendJson(res, 404, { error: '学校不存在' });
      schools = schools.filter((s) => s.id !== schoolId);
      writeJson('schools.json', schools);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && urlPath === '/api/admin/orders') {
      const date = new URL(req.url, `http://localhost:${PORT}`).searchParams.get('date') || todayStr();
      const orders = (readJson('orders.json') || []).filter((o) => o.submit_date === date);
      const users = readJson('users.json') || [];
      const schools = readJson('schools.json') || [];
      const enriched = orders.map((o) => ({
        ...o,
        username: (users.find((u) => u.id === o.user_id) || {}).username,
        school_name: (schools.find((s) => s.id === o.school_id) || {}).name
      }));
      return sendJson(res, 200, enriched.reverse());
    }

    if (method === 'GET' && urlPath === '/api/admin/orders/export') {
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const date = url.searchParams.get('date') || todayStr();
      const idsParam = url.searchParams.get('ids');
      let orders = readJson('orders.json') || [];
      if (idsParam) {
        const ids = idsParam.split(',').map(Number);
        orders = orders.filter((o) => ids.includes(o.id));
      } else {
        orders = orders.filter((o) => o.submit_date === date);
      }
      const users = readJson('users.json') || [];
      const schools = readJson('schools.json') || [];
      const csv = exportOrdersCsv(orders, users, schools);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="orders_${date}.csv"`
      });
      return res.end(csv);
    }
  }

  sendJson(res, 404, { error: '接口不存在' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const urlPath = decodeURIComponent(url.pathname);

    if (urlPath.startsWith('/api/')) {
      return await handleApi(req, res, urlPath);
    }

    if (urlPath === '/admin' || urlPath === '/admin/') {
      const adminPath = path.join(PUBLIC_DIR, 'admin', 'index.html');
      const content = fs.readFileSync(adminPath);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(content);
    }

    serveStatic(req, res, urlPath);
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: '服务器错误' });
  }
});

function getLanAddresses() {
  const list = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        list.push(net.address);
      }
    }
  }
  return list;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`代跑订单系统已启动: http://localhost:${PORT}`);
  console.log('管理员账号: admin  密码: admin123');
  console.log(`管理员后台: http://localhost:${PORT}/admin`);
  const lan = getLanAddresses();
  if (lan.length) {
    console.log('\n--- 局域网分享（朋友连同一 WiFi 时可用）---');
    lan.forEach((ip) => {
      console.log(`  手机浏览器打开: http://${ip}:${PORT}`);
    });
    console.log('若朋友打不开，请右键「允许局域网访问.bat」以管理员身份运行');
  }
});
