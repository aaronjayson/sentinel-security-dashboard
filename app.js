'use strict';

const $ = (id) => document.getElementById(id);
const history = { cpu: [], memory: [], labels: [], max: 36 };
let refreshTimer = null;
let lastSnapshot = null;

function setText(id, value) { const node = $(id); if (node) node.textContent = value; }
function clamp(value, min = 0, max = 100) { return Math.min(max, Math.max(min, Number(value) || 0)); }
function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${bytes.toFixed(0)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = bytes / 1024, index = 0;
  while (amount >= 1024 && index < units.length - 1) { amount /= 1024; index += 1; }
  return `${amount.toFixed(amount >= 100 ? 0 : 1)} ${units[index]}`;
}
function formatRate(value) { return formatBytes(value); }
function safeClass(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9_-]/g, ''); }
function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function setMeter(id, value) {
  const node = $(id);
  if (node) node.style.width = `${clamp(value)}%`;
}
function renderMetrics(data) {
  const m = data.metrics;
  setText('cpuValue', m.cpu_percent.toFixed(0)); setMeter('cpuBar', m.cpu_percent);
  setText('memoryValue', m.memory_percent.toFixed(0)); setMeter('memoryBar', m.memory_percent);
  setText('memoryDetail', `${m.memory_used_gb.toFixed(1)} / ${m.memory_total_gb.toFixed(1)} GB RAM`);
  setText('diskValue', m.disk_percent.toFixed(0)); setMeter('diskBar', m.disk_percent);
  setText('diskDetail', `${m.disk_used_gb.toFixed(1)} / ${m.disk_total_gb.toFixed(1)} GB used`);
  setText('connectionValue', data.connections.established);
  setText('listeningFoot', `${data.connections.listening} listening`);
  setText('downloadRate', formatRate(m.download_bps)); setText('uploadRate', formatRate(m.upload_bps));
  setText('receivedTotal', formatBytes(m.bytes_recv)); setText('sentTotal', formatBytes(m.bytes_sent));
}
function renderAlerts(alerts) {
  const list = $('alertList');
  const count = alerts.filter((item) => item.severity !== 'info').length;
  setText('alertCount', `${count} REVIEW`);
  list.innerHTML = alerts.map((item) => {
    const severity = safeClass(item.severity);
    const symbol = severity === 'warning' ? '!' : severity === 'review' ? '◇' : '✓';
    return `<div class="alert-item ${severity}"><span class="alert-symbol">${symbol}</span><div class="alert-copy"><strong>${escapeHTML(item.title)}</strong><p>${escapeHTML(item.detail)}</p></div></div>`;
  }).join('');
}
function renderConnections(connections) {
  const rows = connections.rows || [];
  setText('connectionCount', `${rows.length} records`);
  if (!rows.length) {
    $('connectionTable').innerHTML = '<tr><td colspan="4" class="empty-cell">No socket records available. Some platforms require elevated permissions for full visibility.</td></tr>';
    return;
  }
  $('connectionTable').innerHTML = rows.map((row) => {
    const state = safeClass(row.status);
    const stateClass = row.status === 'LISTEN' ? 'listen' : row.status === 'ESTABLISHED' ? '' : 'other';
    return `<tr><td><span class="process-name">${escapeHTML(row.process)}</span></td><td>${escapeHTML(row.local)}</td><td>${escapeHTML(row.remote)}</td><td><span class="state ${stateClass}" data-state="${state}">${escapeHTML(row.status)}</span></td></tr>`;
  }).join('');
}
function renderProcesses(processes) {
  const list = $('processList');
  if (!processes.length) { list.innerHTML = '<div class="empty-cell">Process details are unavailable.</div>'; return; }
  const max = Math.max(...processes.map((p) => p.memory_mb), 1);
  list.innerHTML = processes.map((p) => `<div class="process-row"><div class="name-line"><i class="process-dot"></i><strong title="${escapeHTML(p.name)}">${escapeHTML(p.name)}</strong></div><small>${p.memory_mb.toFixed(1)} MB</small><div class="process-track"><i data-width="${clamp((p.memory_mb / max) * 100)}"></i></div></div>`).join('');
  list.querySelectorAll('.process-track i').forEach((bar) => { bar.style.width = `${clamp(bar.dataset.width)}%`; });
}
function renderListeners(listeners) {
  setText('listenerCount', `${listeners.length} detected`);
  if (!listeners.length) { $('listenerGrid').innerHTML = '<div class="empty-cell">No listening sockets were visible, or access was restricted.</div>'; return; }
  $('listenerGrid').innerHTML = listeners.map((item) => {
    const exposed = item.exposure === 'All interfaces';
    return `<div class="listener-card ${exposed ? 'exposed' : ''}"><div class="port-line"><strong>:${item.port}</strong><span>${exposed ? 'ALL INTERFACES' : 'SPECIFIC'}</span></div><p>${escapeHTML(item.process)} · ${escapeHTML(item.address)}</p></div>`;
  }).join('');
}
function rememberSample(data) {
  history.cpu.push(data.metrics.cpu_percent); history.memory.push(data.metrics.memory_percent);
  history.labels.push(new Date(data.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  for (const key of ['cpu', 'memory', 'labels']) if (history[key].length > history.max) history[key].shift();
  drawChart();
}
function drawChart() {
  const canvas = $('resourceChart');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const w = rect.width, h = rect.height;
  const left = 8, right = 8, top = 8, bottom = 19;
  const plotH = h - top - bottom, plotW = w - left - right;
  ctx.clearRect(0, 0, w, h);
  ctx.font = '9px "DM Mono", monospace'; ctx.fillStyle = '#71849b'; ctx.textAlign = 'right';
  for (let value = 0; value <= 100; value += 25) {
    const y = top + plotH - (value / 100) * plotH;
    ctx.strokeStyle = '#203047'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(w - right, y); ctx.stroke();
    ctx.fillText(String(value), left - 4, y + 3);
  }
  const n = history.cpu.length;
  if (!n) return;
  const xAt = (i) => left + (n <= 1 ? plotW : (i / (history.max - 1)) * plotW);
  const drawLine = (values, color) => {
    ctx.beginPath();
    values.forEach((value, i) => { const x = xAt(i), y = top + plotH - (clamp(value) / 100) * plotH; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
  };
  drawLine(history.cpu, '#56d8e8'); drawLine(history.memory, '#a78bfa');
  ctx.textAlign = 'left'; ctx.fillStyle = '#647991';
  if (history.labels.length > 0) ctx.fillText(history.labels[0], left, h - 3);
  ctx.textAlign = 'right'; ctx.fillText(history.labels[n - 1], w - right, h - 3);
  $('chartEmpty').style.display = n >= 2 ? 'none' : 'grid';
}
function updateClock() { setText('clock', new Date().toLocaleTimeString([], { hour12: false })); }
async function refreshSnapshot() {
  const button = $('refreshButton');
  button.classList.add('busy');
  try {
    const response = await fetch('/api/snapshot', { cache: 'no-store', headers: { 'Accept': 'application/json' } });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);
    lastSnapshot = data;
    renderMetrics(data); renderAlerts(data.alerts); renderConnections(data.connections);
    renderProcesses(data.processes); renderListeners(data.listeners); rememberSample(data);
    setText('lastUpdated', `UPDATED ${new Date(data.timestamp).toLocaleTimeString()}`);
    setText('cpuFoot', `${data.host.platform} ${data.host.release}`);
  } catch (error) {
    setText('lastUpdated', `UPDATE FAILED · ${error.message}`);
  } finally {
    button.classList.remove('busy');
  }
}
$('refreshButton').addEventListener('click', refreshSnapshot);
window.addEventListener('resize', () => { if (lastSnapshot) drawChart(); });
updateClock(); setInterval(updateClock, 1000);
refreshSnapshot(); refreshTimer = setInterval(refreshSnapshot, 3000);
