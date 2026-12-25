const pages = [
  { id: 'overview', name: 'Tổng quan', icon: 'grid' },
  { id: 'explorer', name: 'API Explorer', icon: 'code' },
  { id: 'studio', name: 'Test Case Studio', icon: 'layers' },
  { id: 'dashboard', name: 'Execution Dashboard', icon: 'chart' },
  { id: 'regression', name: 'Change & Regression', icon: 'branch' },
];

// Entirely fictional, local examples for the presentation.
const operations = [
  { method: 'GET', path: '/products', name: 'Danh sách sản phẩm', response: 200, example: { products: [{ id: 1, name: 'Notebook', price: 12 }] } },
  { method: 'POST', path: '/products', name: 'Tạo sản phẩm', response: 201, example: { id: 2, name: 'Desk lamp', price: 24 } },
  { method: 'GET', path: '/products/{id}', name: 'Chi tiết sản phẩm', response: 200, example: { id: 1, name: 'Notebook', price: 12 } },
  { method: 'PATCH', path: '/products/{id}', name: 'Cập nhật sản phẩm', response: 200, example: { id: 1, name: 'Notebook', price: 15 } },
];
const cases = operations.flatMap((op, index) =>
  ['Dữ liệu hợp lệ', 'Giá trị biên', 'Trường bắt buộc'].map((label, variant) => ({
    id: 'TC-' + String(index * 3 + variant + 1).padStart(3, '0'),
    operation: op.method + ' ' + op.path,
    label,
    result: index === 3 && variant === 2 ? 'FAIL' : 'PASS',
  }))
);
let page = 'overview';
let selectedOperation = 0;
let resultFilter = 'ALL';
let comparison = 'v2';
const icon = (name) => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
const method = (name) => '<span class="method ' + name.toLowerCase() + '">' + name + '</span>';
const status = (name) => '<span class="status ' + (name === 'FAIL' ? 'fail' : '') + '">' + name + '</span>';
const go = (id, label) => '<button class="action secondary" data-page="' + id + '">' + label + icon('arrow') + '</button>';

function intro(kicker, title, description) {
  return '<div class="page-intro"><div class="eyebrow">' + kicker + '</div><h1>' + title + '</h1><p>' + description + '</p></div>';
}

function metrics() {
  const items = [
    ['API operations', '4', 'Thao tác mẫu', 'code', 'blue'],
    ['Test cases', '12', 'Kịch bản mẫu', 'layers', ''],
    ['Pass rate', '92%', '11 trên 12 kết quả', 'check', 'green'],
    ['Baselines', '1', 'Phiên bản V1', 'branch', ''],
  ];
  return '<div class="metrics">' + items.map(([label, value, caption, image, color]) =>
    '<div class="card"><div class="metric-top"><span>' + label + '</span><span class="metric-icon ' + color + '">' + icon(image) +
    '</span></div><div class="value">' + value + '</div><div class="metric-caption">' + caption + '</div></div>'
  ).join('') + '</div>';
}

function operationTable() {
  return '<div class="table-wrap"><table><thead><tr><th>Method</th><th>Endpoint</th><th>HTTP</th></tr></thead><tbody>' +
    operations.map(op => '<tr><td>' + method(op.method) + '</td><td><code>' + op.path + '</code></td><td>' + op.response + '</td></tr>').join('') +
    '</tbody></table></div>';
}

function outcomePanel() {
  return '<div class="panel"><div class="panel-header"><h3>Kết quả mẫu</h3><span class="tag">V1</span></div>' +
    '<div class="donut" role="img" aria-label="11 đạt, 1 không đạt"><div class="donut-inner"><strong>92%</strong><span>Pass rate</span></div></div>' +
    '<div class="legend"><span><i></i>11 PASS</span><span><i class="warn"></i>1 FAIL</span></div></div>';
}

function overview() {
  return '<section class="hero"><div class="hero-copy"><div class="eyebrow">AI-Powered API Testing Platform</div>' +
    '<h1>API Studio</h1><p>Khám phá quy trình từ tài liệu API đến báo cáo kiểm thử qua một không gian làm việc minh họa.</p></div>' +
    '<div class="hero-code" aria-hidden="true"><div class="code-dots"><i></i><i></i><i></i></div>' +
    '<code><span class="code-get">GET</span> /products</code><code>200 OK</code><code>{ "products": [ ... ] }</code></div></section>' +
    '<div class="section-head"><div><h2>Chỉ số tổng quan</h2><p>Ảnh chụp dữ liệu mẫu của Mini Shop.</p></div></div>' + metrics() +
    '<div class="section-head"><div><h2>Không gian API</h2><p>Các endpoint trong ví dụ Mini Shop.</p></div></div>' +
    '<div class="dashboard-grid"><div class="panel"><div class="panel-header"><h3>API Explorer</h3><span class="tag">4 endpoints</span></div>' +
    operationTable() + '<div style="margin-top:14px">' + go('explorer', 'Khám phá mẫu') + '</div></div>' + outcomePanel() + '</div>' +
    '<div class="section-head"><div><h2>Khám phá các màn hình</h2><p>Chọn một mô-đun để xem nội dung minh họa.</p></div></div>' +
    '<div class="module-cards">' + pages.slice(2).map((p, index) =>
      '<button class="card module-card" data-page="' + p.id + '"><span class="metric-icon">' + icon(p.icon) + '</span><h3>' + p.name + '</h3><p>' +
      ['Xem danh sách kịch bản mẫu.', 'Xem kết quả và tỷ lệ đạt.', 'Xem ví dụ so sánh phiên bản.'][index] +
      '</p><span class="more">Mở màn hình ' + icon('arrow') + '</span></button>'
    ).join('') + '</div>';
}

function explorer() {
  const op = operations[selectedOperation];
  return intro('Mô-đun 01', 'API Explorer', 'Xem cấu trúc endpoint và phản hồi minh họa của Mini Shop.') +
    '<div class="stack"><div class="panel"><div class="panel-header"><h3>Danh sách endpoint</h3><span class="tag">OpenAPI mẫu</span></div>' +
    operationTable() + '</div><div class="panel"><div class="toolbar"><h3>Chi tiết endpoint</h3>' +
    '<select aria-label="Chọn endpoint" id="operation-select">' + operations.map((item, index) =>
      '<option value="' + index + '" ' + (index === selectedOperation ? 'selected' : '') + '>' + item.method + ' ' + item.path + '</option>'
    ).join('') + '</select></div><p class="subtle">' + method(op.method) + ' ' + op.path + ' · ' + op.name + '</p>' +
    '<pre>' + JSON.stringify(op.example, null, 2) + '</pre></div><div class="callout">Phản hồi được soạn sẵn để minh họa. Màn hình không gửi yêu cầu đến API.</div></div>';
}

function studio() {
  const filtered = cases.filter(c => resultFilter === 'ALL' || c.result === resultFilter);
  return intro('Mô-đun 02', 'Test Case Studio', 'Duyệt các kịch bản kiểm thử minh họa và kết quả đã ghi sẵn.') +
    '<div class="panel"><div class="toolbar"><h3>Danh sách kịch bản</h3><select id="result-filter" aria-label="Lọc kết quả">' +
    ['ALL', 'PASS', 'FAIL'].map(v => '<option value="' + v + '" ' + (v === resultFilter ? 'selected' : '') + '>' + (v === 'ALL' ? 'Tất cả' : v) + '</option>').join('') +
    '</select></div><div class="table-wrap"><table><thead><tr><th>ID</th><th>Endpoint</th><th>Kịch bản</th><th>Kết quả</th></tr></thead><tbody>' +
    filtered.map(c => '<tr><td><code>' + c.id + '</code></td><td><code>' + c.operation + '</code></td><td>' + c.label + '</td><td>' + status(c.result) + '</td></tr>').join('') +
    '</tbody></table></div></div>';
}

function dashboard() {
  return intro('Mô-đun 03', 'Execution Dashboard', 'Xem báo cáo kết quả mẫu của một lượt kiểm thử.') +
    metrics() + '<div class="section-head"><div><h2>Báo cáo V1</h2><p>Dữ liệu minh họa đã được lưu sẵn.</p></div></div>' +
    '<div class="dashboard-grid"><div class="panel"><div class="panel-header"><h3>Kết quả theo endpoint</h3></div>' +
    '<div class="table-wrap"><table><thead><tr><th>Endpoint</th><th>PASS</th><th>FAIL</th></tr></thead><tbody>' +
    operations.map((op, i) => '<tr><td><code>' + op.method + ' ' + op.path + '</code></td><td>' + (i === 3 ? 2 : 3) + '</td><td>' + (i === 3 ? 1 : 0) + '</td></tr>').join('') +
    '</tbody></table></div></div>' + outcomePanel() + '</div><div style="margin-top:15px">' + go('studio', 'Xem kịch bản mẫu') + '</div>';
}

function regression() {
  const isNext = comparison === 'v2';
  return intro('Mô-đun 04', 'Change & Regression', 'Xem ví dụ theo dõi phiên bản và baseline của dự án.') +
    '<div class="stack"><div class="panel"><div class="panel-header"><h3>Baseline đã lưu</h3><span class="tag">V1</span></div>' +
    '<p class="subtle">Mini Shop · 4 endpoint · 12 kịch bản · 11 PASS</p></div>' +
    '<div class="panel"><div class="toolbar"><h3>So sánh phiên bản mẫu</h3><select id="comparison" aria-label="Chọn phiên bản">' +
    '<option value="v2" ' + (isNext ? 'selected' : '') + '>V1 → V2</option><option value="v1" ' + (!isNext ? 'selected' : '') + '>V1 → V1</option></select></div>' +
    '<div class="table-wrap"><table><thead><tr><th>Thành phần</th><th>Thay đổi mẫu</th></tr></thead><tbody>' +
    '<tr><td><code>GET /products</code></td><td>' + (isNext ? 'Thêm trường category' : 'Không thay đổi') + '</td></tr>' +
    '<tr><td><code>POST /products</code></td><td>Không thay đổi</td></tr></tbody></table></div></div>' +
    '<div class="callout">So sánh này sử dụng hai phiên bản giả lập được chuẩn bị trước.</div></div>';
}

function render() {
  document.getElementById('navigation').innerHTML = pages.map(p =>
    '<button class="nav-item ' + (p.id === page ? 'active' : '') + '" data-page="' + p.id + '" ' +
    (p.id === page ? 'aria-current="page"' : '') + '>' + icon(p.icon) + p.name + '</button>'
  ).join('');
  document.getElementById('current-page').textContent = pages.find(p => p.id === page).name;
  document.getElementById('content').innerHTML = ({ overview, explorer, studio, dashboard, regression })[page]();
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-page]');
  if (!button || !pages.some(p => p.id === button.dataset.page)) return;
  page = button.dataset.page;
  render();
  document.getElementById('content').focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
document.addEventListener('change', (event) => {
  if (event.target.id === 'operation-select') selectedOperation = Number(event.target.value);
  else if (event.target.id === 'result-filter') resultFilter = event.target.value;
  else if (event.target.id === 'comparison') comparison = event.target.value;
  else return;
  const id = event.target.id;
  render();
  document.getElementById(id)?.focus();
});
render();
