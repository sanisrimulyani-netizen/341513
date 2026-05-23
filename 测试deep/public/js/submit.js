async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

let schools = [];

function parseTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

function isMorningByEndTime(endTime) {
  const minutes = parseTimeToMinutes(endTime);
  if (minutes === null) return false;
  return minutes < 9 * 60;
}

function getSelectedSchool() {
  const id = Number(document.getElementById('schoolId').value);
  return schools.find((s) => s.id === id);
}

function updateUnitPrice() {
  const school = getSelectedSchool();
  if (!school) return;
  const runType = document.getElementById('runType').value;
  const price = runType === '晨跑' ? school.morning_price : school.evening_price;
  document.getElementById('unitPrice').value = price;
  updateTotal();
}

function syncRunTypeFromTime() {
  const endTime = document.getElementById('endTime').value;
  if (!endTime) return;
  const morning = isMorningByEndTime(endTime);
  document.getElementById('runType').value = morning ? '晨跑' : '非晨跑';
  updateUnitPrice();
}

function updateTotal() {
  const km = Number(document.getElementById('kilometers').value) || 0;
  const price = Number(document.getElementById('unitPrice').value) || 0;
  document.getElementById('totalAmount').value = Math.round(km * price * 100) / 100;
}

function toggleOtherSchool() {
  const school = getSelectedSchool();
  const input = document.getElementById('otherSchoolName');
  if (school && school.name === '其他学校') {
    input.disabled = false;
    input.required = true;
  } else {
    input.disabled = true;
    input.required = false;
    input.value = '';
  }
}

async function init() {
  try {
    const me = await api('/api/me');
    if (me.role !== 'user') {
      location.href = me.role === 'admin' ? '/admin' : '/login.html';
      return;
    }
    document.getElementById('username').textContent = me.username;
    document.getElementById('balance').textContent = me.balance;

    const ann = await api('/api/announcement');
    document.getElementById('announcement').textContent = ann.content || '暂无公告';

    schools = await api('/api/schools');
    const select = document.getElementById('schoolId');
    select.innerHTML = schools.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
    updateUnitPrice();
    toggleOtherSchool();
    loadMyOrders();
  } catch {
    location.href = '/login.html';
  }
}

async function loadMyOrders() {
  const orders = await api('/api/my-orders');
  const tbody = document.getElementById('myOrders');
  if (!orders.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#999">暂无订单</td></tr>';
    return;
  }
  tbody.innerHTML = orders.map((o) => {
    const school = schools.find((s) => s.id === o.school_id);
    const schoolName = school ? school.name : o.school_id;
    const displaySchool = schoolName === '其他学校' ? o.other_school_name : schoolName;
    return `<tr>
      <td>${o.id}</td><td>${o.submit_date}</td><td>${displaySchool}</td>
      <td>${o.run_type}</td><td>${o.start_time}-${o.end_time}</td>
      <td>${o.kilometers}</td><td>${o.total_amount}</td><td>${o.status}</td>
    </tr>`;
  }).join('');
}

document.getElementById('schoolId').addEventListener('change', () => {
  toggleOtherSchool();
  updateUnitPrice();
});

document.getElementById('runType').addEventListener('change', updateUnitPrice);
document.getElementById('endTime').addEventListener('change', syncRunTypeFromTime);
document.getElementById('kilometers').addEventListener('input', updateTotal);

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' });
  location.href = '/login.html';
});

document.getElementById('orderForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const formError = document.getElementById('formError');
  const formSuccess = document.getElementById('formSuccess');
  formError.textContent = '';
  formSuccess.textContent = '';

  const endTime = document.getElementById('endTime').value;
  const runType = document.getElementById('runType').value;
  const morning = isMorningByEndTime(endTime);

  if (runType === '非晨跑' && morning) {
    formError.textContent = '当前选择时间为晨跑，请修改时间或跑步类型！！';
    return;
  }
  if (runType === '晨跑' && !morning) {
    formError.textContent = '当前选择时间为非晨跑，请修改时间或跑步类型！！';
    return;
  }

  const school = getSelectedSchool();
  const isOther = school.name === '其他学校';
  const otherName = document.getElementById('otherSchoolName').value.trim();

  try {
    const data = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        school_id: school.id,
        other_school_name: isOther ? otherName : ' ',
        run_type: runType,
        start_time: document.getElementById('startTime').value,
        end_time: endTime,
        weekly_days: document.getElementById('weeklyDays').value.trim(),
        unit_price: Number(document.getElementById('unitPrice').value),
        kilometers: Number(document.getElementById('kilometers').value),
        total_amount: Number(document.getElementById('totalAmount').value)
      })
    });
    formSuccess.textContent = `订单提交成功！订单号 #${data.order.id}，已扣费 ${data.order.total_amount} 元`;
    document.getElementById('balance').textContent = data.balance;
    document.getElementById('orderForm').reset();
    document.getElementById('schoolId').dispatchEvent(new Event('change'));
    loadMyOrders();
  } catch (err) {
    formError.textContent = err.message;
  }
});

init();
