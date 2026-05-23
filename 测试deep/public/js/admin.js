async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...options
  });
  if (url.includes('/export')) {
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || '导出失败');
    }
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

let currentOrders = [];

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function showAdmin() {
  document.getElementById('loginSection').style.display = 'none';
  document.getElementById('adminPanel').style.display = 'block';
}

function showLogin() {
  document.getElementById('loginSection').style.display = 'block';
  document.getElementById('adminPanel').style.display = 'none';
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  });
});

document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('loginError');
  errEl.textContent = '';
  try {
    const data = await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({
        username: document.getElementById('adminUser').value.trim(),
        password: document.getElementById('adminPass').value
      })
    });
    if (data.role !== 'admin') {
      await api('/api/logout', { method: 'POST' });
      throw new Error('非管理员账号');
    }
    document.getElementById('adminName').textContent = data.username;
    showAdmin();
    loadAll();
  } catch (err) {
    errEl.textContent = err.message;
  }
});

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' });
  showLogin();
});

async function loadStats() {
  const stats = await api('/api/admin/stats');
  document.getElementById('statsGrid').innerHTML = `
    <div class="stat-card"><div class="num">${stats.total_orders}</div><div class="label">总订单数</div></div>
    <div class="stat-card"><div class="num">${stats.today_orders}</div><div class="label">今日订单</div></div>
    <div class="stat-card"><div class="num">${stats.total_users}</div><div class="label">用户总数</div></div>
    <div class="stat-card"><div class="num">${stats.active_users}</div><div class="label">正常用户</div></div>
  `;
}

async function loadAnnouncement() {
  const ann = await api('/api/announcement');
  document.getElementById('announcementEdit').value = ann.content || '';
}

document.getElementById('saveAnnouncement').addEventListener('click', async () => {
  await api('/api/admin/announcement', {
    method: 'PUT',
    body: JSON.stringify({ content: document.getElementById('announcementEdit').value })
  });
  document.getElementById('annMsg').textContent = '公告已保存';
  setTimeout(() => { document.getElementById('annMsg').textContent = ''; }, 2000);
});

async function loadOrders() {
  const date = document.getElementById('orderDate').value || todayStr();
  currentOrders = await api('/api/admin/orders?date=' + date);
  const tbody = document.getElementById('ordersTable');
  if (!currentOrders.length) {
    tbody.innerHTML = '<tr><td colspan="11" style="text-align:center;color:#999">暂无订单</td></tr>';
    return;
  }
  tbody.innerHTML = currentOrders.map((o) => `<tr>
    <td><input type="checkbox" class="order-check" value="${o.id}"></td>
    <td>${o.id}</td><td>${o.username}</td><td>${o.school_name}</td>
    <td>${o.other_school_name}</td><td>${o.run_type}</td>
    <td>${o.start_time}-${o.end_time}</td><td>${o.weekly_days}</td>
    <td>${o.unit_price}</td><td>${o.kilometers}</td><td>${o.total_amount}</td>
  </tr>`).join('');
}

document.getElementById('orderDate').value = todayStr();
document.getElementById('loadOrders').addEventListener('click', loadOrders);

document.getElementById('selectAll').addEventListener('change', (e) => {
  document.querySelectorAll('.order-check').forEach((cb) => { cb.checked = e.target.checked; });
});

async function downloadExport(url) {
  const res = await api(url);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'orders_export.csv';
  a.click();
}

document.getElementById('exportAll').addEventListener('click', () => {
  const date = document.getElementById('orderDate').value || todayStr();
  downloadExport('/api/admin/orders/export?date=' + date);
});

document.getElementById('exportSelected').addEventListener('click', () => {
  const ids = [...document.querySelectorAll('.order-check:checked')].map((cb) => cb.value);
  if (!ids.length) { alert('请先选择要导出的订单'); return; }
  downloadExport('/api/admin/orders/export?ids=' + ids.join(','));
});

async function loadUsers() {
  const users = await api('/api/admin/users');
  const tbody = document.getElementById('usersTable');
  tbody.innerHTML = users.map((u) => `<tr>
    <td>${u.id}</td><td>${u.username}</td><td>${u.balance}</td>
    <td>${u.banned ? '<span class="badge ban">已封禁</span>' : '<span class="badge ok">正常</span>'}</td>
    <td>
      <button class="btn small" onclick="showTrans(${u.id},'${u.username}')">消费记录</button>
      <button class="btn small" onclick="balanceOp(${u.id},'充值')">充值</button>
      <button class="btn small" onclick="balanceOp(${u.id},'扣款')">扣款</button>
      <button class="btn small" onclick="toggleBan(${u.id},${!u.banned})">${u.banned ? '解封' : '封号'}</button>
      <button class="btn small" onclick="resetPwd(${u.id})">改密</button>
    </td>
  </tr>`).join('');
}

window.showTrans = async (id, name) => {
  document.getElementById('transPanel').style.display = 'block';
  document.getElementById('transUser').textContent = name;
  const list = await api('/api/admin/users/' + id + '/transactions');
  document.getElementById('transTable').innerHTML = list.length ? list.map((t) => `<tr>
    <td>${new Date(t.created_at).toLocaleString()}</td>
    <td>${t.type}</td><td>${t.amount}</td><td>${t.balance_after}</td><td>${t.remark}</td>
  </tr>`).join('') : '<tr><td colspan="5" style="text-align:center">无记录</td></tr>';
};

window.balanceOp = async (id, type) => {
  const amount = prompt(`请输入${type}金额:`);
  if (!amount || isNaN(amount) || Number(amount) <= 0) return;
  const remark = prompt('备注(可选):') || '';
  try {
    await api('/api/admin/users/' + id + '/balance', {
      method: 'POST',
      body: JSON.stringify({ type, amount: Number(amount), remark })
    });
    document.getElementById('userMsg').textContent = `${type}成功`;
    loadUsers();
    loadStats();
  } catch (err) { alert(err.message); }
};

window.toggleBan = async (id, banned) => {
  if (!confirm(banned ? '确定封禁该用户?' : '确定解封该用户?')) return;
  await api('/api/admin/users/' + id, { method: 'PUT', body: JSON.stringify({ banned }) });
  loadUsers();
  loadStats();
};

window.resetPwd = async (id) => {
  const password = prompt('请输入新密码:');
  if (!password) return;
  await api('/api/admin/users/' + id, { method: 'PUT', body: JSON.stringify({ password }) });
  alert('密码已修改');
};

document.getElementById('addUser').addEventListener('click', async () => {
  const username = document.getElementById('newUsername').value.trim();
  const password = document.getElementById('newPassword').value;
  const balance = Number(document.getElementById('newBalance').value) || 0;
  if (!username || !password) { alert('请填写用户名和密码'); return; }
  try {
    await api('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ username, password, balance })
    });
    document.getElementById('newUsername').value = '';
    document.getElementById('newPassword').value = '';
    document.getElementById('newBalance').value = '0';
    document.getElementById('userMsg').textContent = '用户添加成功';
    loadUsers();
    loadStats();
  } catch (err) { alert(err.message); }
});

async function loadSchools() {
  const schools = await api('/api/admin/schools');
  document.getElementById('schoolsTable').innerHTML = schools.map((s) => `<tr>
    <td>${s.id}</td>
    <td><input value="${s.name}" id="sname-${s.id}" style="border:1px solid #ddd;padding:0.3rem;border-radius:4px"></td>
    <td><input type="number" step="0.1" value="${s.morning_price}" id="sm-${s.id}" style="width:80px;border:1px solid #ddd;padding:0.3rem;border-radius:4px"></td>
    <td><input type="number" step="0.1" value="${s.evening_price}" id="se-${s.id}" style="width:80px;border:1px solid #ddd;padding:0.3rem;border-radius:4px"></td>
    <td>
      <button class="btn small" onclick="saveSchool(${s.id})">保存</button>
      <button class="btn small danger" onclick="delSchool(${s.id})">删除</button>
    </td>
  </tr>`).join('');
}

window.saveSchool = async (id) => {
  await api('/api/admin/schools/' + id, {
    method: 'PUT',
    body: JSON.stringify({
      name: document.getElementById('sname-' + id).value.trim(),
      morning_price: Number(document.getElementById('sm-' + id).value),
      evening_price: Number(document.getElementById('se-' + id).value)
    })
  });
  document.getElementById('schoolMsg').textContent = '学校信息已更新';
  loadSchools();
};

window.delSchool = async (id) => {
  if (!confirm('确定删除该学校?')) return;
  await api('/api/admin/schools/' + id, { method: 'DELETE' });
  loadSchools();
};

document.getElementById('addSchool').addEventListener('click', async () => {
  const name = document.getElementById('newSchoolName').value.trim();
  const morning_price = Number(document.getElementById('newMorningPrice').value);
  const evening_price = Number(document.getElementById('newEveningPrice').value);
  if (!name) { alert('请填写学校名称'); return; }
  try {
    await api('/api/admin/schools', {
      method: 'POST',
      body: JSON.stringify({ name, morning_price, evening_price })
    });
    document.getElementById('newSchoolName').value = '';
    document.getElementById('newMorningPrice').value = '';
    document.getElementById('newEveningPrice').value = '';
    document.getElementById('schoolMsg').textContent = '学校添加成功';
    loadSchools();
  } catch (err) { alert(err.message); }
});

async function loadAll() {
  await loadStats();
  await loadAnnouncement();
  await loadOrders();
  await loadUsers();
  await loadSchools();
}

async function init() {
  try {
    const me = await api('/api/me');
    if (me.role === 'admin') {
      document.getElementById('adminName').textContent = me.username;
      showAdmin();
      loadAll();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

init();
