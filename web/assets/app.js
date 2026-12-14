/* ══════════════════════════════════════════════════════════════
   Ego Loop 控制台前端
   原则：页面只呈现服务端返回的原始状态，不在前端「修饰」数据，
        避免出现「页面好看但证据对不上」的情况。
   ══════════════════════════════════════════════════════════════ */

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
};
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const hhmmss = (iso) => (iso ? new Date(iso).toLocaleTimeString('zh-CN', { hour12: false }) : '—');
const round = (n, d = 1) => (Number.isFinite(n) ? Number(n).toFixed(d).replace(/\.0+$/, '') : '—');

let state = null;
let busy = false;

async function api(path, body, method) {
  const res = await fetch(path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) throw Object.assign(new Error(json.message || `HTTP ${res.status}`), { payload: json });
  return json;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._tid);
  t._tid = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ────────────────────────────── 顶栏 ────────────────────────────── */
function tickClock() {
  $('#clock').textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
}
setInterval(tickClock, 1000);
tickClock();

/* ────────────────────────────── 视图切换 ────────────────────────────── */
const loaded = new Set();
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
    const v = btn.dataset.view;
    document.querySelectorAll('.view').forEach((s) => s.classList.toggle('active', s.id === `view-${v}`));
    if (!loaded.has(v)) {
      loaded.add(v);
      if (v === 'weeks') renderWeeks();
      if (v === 'tests') renderTests();
      if (v === 'docs') renderDocList();
      if (v === 'defense') renderDefense();
    }
  });
});

// 支持 #weeks / #tests / #docs / #defense 直达，便于截图与课堂演示定位
if (['weeks', 'tests', 'docs', 'defense'].includes(location.hash.slice(1))) {
  const target = document.querySelector(`.tab[data-view="${location.hash.slice(1)}"]`);
  if (target) setTimeout(() => target.click(), 50);
}

/* ────────────────────────────── 指标行 ────────────────────────────── */
function renderStats(s) {
  const m = s.metrics || {};
  const cmds = m.commands || {};
  const online = s.device?.online;
  const okSensors = (s.sensors || []).filter((x) => x.freshness.state === 'ok').length;
  const fbChannels = m.feedback?.channel_count ?? 0;

  const cards = [
    {
      cls: online ? 'green' : 'amber',
      k: '设备链路',
      v: online ? '在线' : '离线',
      s: online ? `RSSI ${s.device?.rssi ?? '—'} dBm · 固件 ${esc(s.device?.fw_version)}` : '本地仍可用，联网能力不可用',
    },
    {
      cls: '',
      k: '有效观测',
      v: `${okSensors}<small>/6</small>`,
      s: `累计 ${m.observations ?? 0} 条 · 补传 ${m.backfill ?? 0} 条`,
    },
    {
      cls: 'violet',
      k: '任务成功率',
      v: cmds.success_rate === null || cmds.success_rate === undefined ? '—' : `${(cmds.success_rate * 100).toFixed(0)}<small>%</small>`,
      s: `样本 ${cmds.counted_for_success ?? 0} · 取消不计入分母`,
    },
    {
      cls: 'amber',
      k: '端到端时延',
      v: `${round(cmds.latency_ms?.p50 ?? null, 0)}<small>ms</small>`,
      s: `p95 ${round(cmds.latency_ms?.p95 ?? null, 0)}ms · 反馈通道 ${fbChannels} 类`,
    },
  ];

  const row = $('#statrow');
  row.innerHTML = '';
  for (const c of cards) {
    row.append(
      el(
        'div',
        `stat ${c.cls}`,
        `<div class="k">${esc(c.k)}</div><div class="v">${c.v}</div><div class="s">${c.s}</div>`
      )
    );
  }
}

/* ────────────────────────────── 传感矩阵 ────────────────────────────── */
function renderSensors(s) {
  const box = $('#sensors');
  box.innerHTML = '';
  for (const x of s.sensors || []) {
    const st = x.freshness.state;
    const row = el('div', `sensor ${st}`);
    const pct =
      x.last && x.last.value_json?.temp_c !== undefined
        ? Math.min(100, Math.max(0, ((x.last.value_json.temp_c - 10) / 30) * 100))
        : x.last && typeof x.last.value === 'number'
          ? Math.min(100, Math.max(0, (x.last.value / (x.source === 'light' ? 2000 : 60)) * 100))
          : 0;
    row.innerHTML = `
      <div class="name">${esc(x.label)}</div>
      <div>
        <div class="val">${esc(x.display)}</div>
        <div class="meter"><i style="width:${pct}%"></i></div>
      </div>
      <div class="badge ${st}">${esc(x.freshness.label)}</div>`;
    if (x.last) {
      row.title = `record_id: ${x.last.record_id}\n采集: ${x.last.captured_at}\n来源: ${x.last.data_origin} / ${x.last.time_quality}`;
    }
    box.append(row);
  }

  const cf = $('#conflicts');
  cf.innerHTML = '';
  for (const c of (s.conflicts || []).slice(0, 3)) {
    cf.append(el('div', 'conflict', `<b>${esc(c.type)}</b> · ${esc(c.label)}<br/><span class="muted">处理：${esc(c.resolution)}</span>`));
  }
  $('#originTag').textContent = `source: ${Object.entries(s.metrics?.origins || {}).map(([k, v]) => `${k} ${v}`).join(' / ') || 'synthetic'}`;
  $('#rulesTag').textContent = s.layers?.L3_context?.rules_version || 'rules';
  renderSpark(s);
}

/** 最近若干条环境光观测的迷你折线：一眼看出采集节奏与断点 */
function renderSpark(s) {
  const box = $('#spark');
  const pts = (s.layers?.L1_raw?.items || [])
    .filter((o) => o.source === 'light' && typeof o.value === 'number')
    .slice(0, 24)
    .reverse();
  if (pts.length < 2) {
    box.innerHTML = '<div class="empty">采集节奏：数据不足</div>';
    return;
  }
  const W = 300;
  const H = 52;
  const vals = pts.map((p) => p.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const x = (i) => (i / (pts.length - 1)) * W;
  const y = (v) => H - 6 - ((v - min) / span) * (H - 14);
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const area = `0,${H} ${line} ${W},${H}`;
  const gaps = pts
    .map((p, i) => (p.delivery === 'backfill' ? `<circle cx="${x(i).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="2.4" fill="var(--violet)"/>` : ''))
    .join('');
  box.innerHTML = `
    <div class="lab"><span>采集节奏 · 环境光</span><span>${pts.length} 点 · ${Math.round(min)}—${Math.round(max)} lux</span></div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="rgba(34,211,238,.35)"/>
          <stop offset="100%" stop-color="rgba(34,211,238,0)"/>
        </linearGradient>
      </defs>
      <polygon points="${area}" fill="url(#sg)"/>
      <polyline points="${line}" fill="none" stroke="#22d3ee" stroke-width="1.4" stroke-linejoin="round"/>
      ${gaps}
    </svg>`;
}

/* ────────────────────────────── 任务 ────────────────────────────── */
const STEPS = ['queued', 'accepted', 'device_received', 'completed'];
const STEP_LABEL = { queued: '创建', accepted: '受理', device_received: '设备收到', completed: '完成' };

function renderTasks(s) {
  const box = $('#tasks');
  box.innerHTML = '';
  const cmds = s.commands || [];
  if (!cmds.length) {
    box.append(el('div', 'muted', '暂无任务。点下方操作台的「远程采集」发起一次。'));
    return;
  }
  for (const c of cmds) {
    const visited = new Set((c.events || []).map((e) => e.state));
    const dead = ['failed', 'expired', 'cancelled'].includes(c.state);
    const t = el('div', 'task');
    const steps = STEPS.map((st) => {
      const done = visited.has(st);
      const isDead = dead && st === 'completed';
      return `<div class="tl-step ${done ? 'done' : ''} ${isDead ? 'dead' : ''}">
        <span class="tl-dot"></span><span class="tl-bar"></span></div>`;
    }).join('');
    const labels = `<div class="tl-labels">${STEPS.map((st) => `<span>${STEP_LABEL[st]}</span>`).join('')}</div>`;
    const dur = c.timeline?.total_ms;
    t.innerHTML = `
      <div class="task-top">
        <div>
          <div class="task-act">${esc(c.action)}</div>
          <div class="task-id">${esc(c.request_id)} · ${dur !== undefined ? dur + 'ms' : '进行中'}</div>
        </div>
        <span class="state ${c.state}">${esc(c.state)}</span>
      </div>
      <div class="timeline">${steps}</div>
      ${labels}
      ${
        c.result
          ? `<div class="task-result">${esc(JSON.stringify(c.result))}</div>`
          : c.error_code
            ? `<div class="task-result">error: ${esc(c.error_code)} ${esc(c.error_msg || '')}</div>`
            : ''
      }`;
    if (['queued', 'accepted', 'device_received'].includes(c.state)) {
      const btn = el('button', 'ghost', '取消');
      btn.style.marginTop = '6px';
      btn.onclick = async () => {
        try {
          await api(`/api/commands/${c.request_id}/cancel`, { reason: 'Web 手动取消' });
          toast('已取消，迟到结果将被抑制');
          refresh();
        } catch (e) {
          toast(e.message);
        }
      };
      t.append(btn);
    }
    box.append(t);
  }
}

/* ────────────────────────────── 视觉 ────────────────────────────── */
function renderVision(s) {
  const box = $('#vision');
  const logs = s.vision_logs || [];
  const last = logs[0];
  if (!last) {
    box.innerHTML = `<div class="frame empty">尚未取帧</div>
      <div class="hint">点「按需快照」生成一帧并推理。当前模型：${esc(s.thresholds ? '' : '')}stub（未接真实模型）</div>`;
    return;
  }
  const pct = Math.round((last.score ?? 0) * 100);
  box.innerHTML = `
    <div class="frame">
      ${last.image_ref ? `<img src="${esc(last.image_ref)}" alt="环境快照" />` : ''}
      <div class="scan"></div>
    </div>
    <div class="score-row">
      <span>${esc(last.label ?? '—')}</span>
      <div class="score-bar"><i class="${esc(last.status === 'rejected' ? 'rejected' : last.band === 'clarify' ? 'clarify' : 'accept')}" style="width:${pct}%"></i></div>
      <span class="score-num">${pct}%</span>
    </div>
    <div class="vision-actions">
      <button class="ghost" id="btnReinfer">重新推理</button>
      <button class="ghost" id="btnCorrect">纠正标签</button>
    </div>
    <div class="explain">${esc(
      last.band === 'accept'
        ? `置信度 ${last.score} ≥ ${s.thresholds?.accept}，采纳并允许触发动作`
        : last.band === 'clarify'
          ? `置信度 ${last.score} 落在 ${s.thresholds?.reject}~${s.thresholds?.accept}，转澄清，不自动动作`
          : `置信度 ${last.score} < ${s.thresholds?.reject}，拒识，要求重采`
    )}<br/><span class="muted">score_type: ${esc(last.score_type || '—')} · 模型 ${esc(last.model_version || '—')} · ${last.latency_ms}ms</span></div>`;

  $('#btnReinfer')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/vision/infer', {});
      toast(r.ok ? `推理完成：${r.label} (${r.score})` : r.message);
      refresh();
    } catch (e) {
      toast(e.message);
    }
  });
  $('#btnCorrect')?.addEventListener('click', async () => {
    const v = prompt('这个结果实际是什么？（例如：有人 / 无人 / 杯子）', last.label || '');
    if (!v) return;
    try {
      const r = await api('/api/vision/correct', { log_id: last.id, correct_label: v, note: 'Web 端纠正' });
      toast(`已纠正：${r.previous} → ${r.corrected_to}`);
      refresh();
    } catch (e) {
      toast(e.message);
    }
  });
}

/* ────────────────────────────── 三层数据 ────────────────────────────── */
function renderLayers(s) {
  const box = $('#layers');
  const L = s.layers || {};
  const ctx = L.L3_context || {};
  const raw = (L.L1_raw?.items || []).slice(0, 6);
  box.innerHTML = `
    <div class="layer">
      <div class="layer-head"><span>L1 原始观测 <b>${L.L1_raw?.count ?? 0}</b> 条</span><span>不可修改 · 带来源与时间质量</span></div>
      <div class="layer-body">
        ${raw
          .map(
            (o) =>
              `<span class="chip" title="${esc(o.record_id)}\n${esc(o.captured_at)}">${esc(o.source)}<span class="mono">${esc(o.data_origin)}${o.delivery === 'backfill' ? '·补传' : ''}</span></span>`
          )
          .join('')}
        ${raw.length ? '' : '<span class="chip dim">暂无观测</span>'}
      </div>
    </div>
    <div class="layer">
      <div class="layer-head"><span>L2 派生状态 <b>${L.L2_derived?.length ?? 0}</b> 项</span><span>规则可追溯</span></div>
      <div class="layer-body">
        ${
          (L.L2_derived || [])
            .map(
              (d) =>
                `<span class="chip ${d.usable ? 'good' : 'warn'}" title="规则 ${esc(d.rule)}\n证据 ${esc((d.evidence || []).join(', '))}">${esc(d.label)} ${esc(d.value)}${d.caveat ? ' · ' + esc(d.caveat) : ''}</span>`
            )
            .join('') || '<span class="chip dim">暂无可派生结论</span>'
        }
      </div>
    </div>
    <div class="layer">
      <div class="layer-head"><span>L3 交互上下文</span><span>step: <b>${esc(ctx.step || 'idle')}</b></span></div>
      <div class="layer-body">
        <span class="chip">task ${esc(ctx.task_id || '—')}</span>
        <span class="chip">有效期至 ${esc((ctx.valid_until || '').slice(11, 19))}Z</span>
        <span class="chip ${ctx.pending_confirm ? 'warn' : 'dim'}">${
          ctx.pending_confirm ? `待确认 ${esc(ctx.pending_confirm.label)} (${ctx.pending_confirm.score})` : '无待确认项'
        }</span>
        <span class="chip">偏好 ${Object.keys(ctx.preferences || {}).length} 项</span>
      </div>
    </div>`;
}

/* ────────────────────────────── 观测流 / 反馈 ────────────────────────────── */
function renderObs(s) {
  const box = $('#obsflow');
  box.innerHTML = '';
  const items = s.layers?.L1_raw?.items || [];
  if (!items.length) {
    box.append(el('div', 'muted', '暂无观测数据，请先运行设备代理或点「读传感器」。'));
    return;
  }
  for (const o of items) {
    const v =
      o.value && typeof o.value === 'object'
        ? o.value.temp_c !== undefined
          ? `${round(o.value.temp_c, 1)}°C / ${round(o.value.humidity, 0)}%`
          : o.value.tilt_deg !== undefined
            ? `倾角 ${round(o.value.tilt_deg, 1)}°`
            : o.value.label
              ? `${o.value.label} ${o.value.score ?? ''}`
              : o.value.scene_label
                ? o.value.scene_label
                : JSON.stringify(o.value).slice(0, 26)
        : o.value !== null && o.value !== undefined
          ? `${round(o.value, 1)} ${o.unit || ''}`
          : o.status;
    box.append(
      el(
        'div',
        `obsrow ${o.data_origin}`,
        `<span class="t">${hhmmss(o.captured_at)}</span>
         <span class="src">${esc(o.source)} ${o.delivery === 'backfill' ? '<span class="bf">补传</span>' : ''}</span>
         <span class="v">${esc(v)}</span>`
      )
    );
  }
}

function renderFeedback(s) {
  const box = $('#feedback');
  box.innerHTML = '';
  const list = s.feedback || [];
  if (!list.length) {
    box.append(el('div', 'muted', '暂无反馈动作。'));
    return;
  }
  const chName = { screen: 'screen', led: 'led', buzzer: 'buzzer', vibration: 'vibra', speech: 'speech' };
  for (const f of list.slice(0, 16)) {
    const isLed = f.channel === 'led' && /^#[0-9a-f]{6}$/i.test(f.message || '');
    const effect = (f.pattern || '').split('/')[0];
    const body = isLed
      ? `<span class="msg"><i class="leddot" style="background:${esc(f.message)}"></i>${esc(effect)} ${esc(f.message)}</span>`
      : `<span class="msg" title="${esc(f.pattern || '')} ${esc(f.suppress_reason || '')}">${esc(f.message || f.pattern || '')}</span>`;
    box.append(
      el(
        'div',
        `fb ${f.suppressed ? 'suppressed' : ''}`,
        `<span class="ch">${chName[f.channel] || esc(f.channel)}</span>${body}
         <span class="at">${hhmmss(f.at)}</span>`
      )
    );
  }
}

/* ────────────────────────────── 操作台 ────────────────────────────── */
const ACTION_LABEL = {
  capture_snapshot: ['按需快照', 'capture_snapshot'],
  read_sensors: ['读传感器', 'read_sensors'],
  set_led: ['灯光反馈', 'set_led'],
  beep: ['蜂鸣提示', 'beep'],
  stop_all: ['停止全部', 'stop_all'],
};

function renderActions(s) {
  const box = $('#actions');
  if (box.dataset.built) return;
  box.dataset.built = '1';
  const mk = (key, cls = '') => {
    const [label, act] = ACTION_LABEL[key];
    const b = el('button', `act ${cls}`, `${label}<small>${act}</small>`);
    b.onclick = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await api('/api/commands', { action: key });
        toast(r.deduped ? `已合并重复请求（${r.dedupe_reason}）` : `已下发 ${r.command.request_id}`);
        refresh();
      } catch (e) {
        toast(e.payload?.message || e.message);
      } finally {
        busy = false;
      }
    };
    return b;
  };
  box.append(mk('capture_snapshot'), mk('read_sensors'), mk('set_led'), mk('beep'), mk('stop_all', 'wide'));

  const offline = el('button', 'act wide danger', '离线/恢复演练<small>断网 → 本地缓存 → 补传</small>');
  let isOffline = false;
  offline.onclick = async () => {
    isOffline = !isOffline;
    await api('/api/sim/device', { online: !isOffline });
    toast(isOffline ? '已标记离线：本地缓存，恢复后补传' : '已恢复在线');
    refresh();
  };
  box.append(offline);

  const remind = el('button', 'act wide', '触发一次主动提醒<small>60s 内重复不打扰</small>');
  remind.onclick = async () => {
    const r = await api('/api/reminder/trigger', { message: '检测到环境变化，请确认' });
    toast(`提醒已发出，抑制 ${r.suppressed_count} 条重复通道`);
    refresh();
  };
  box.append(remind);

  // 真实图像质量门控：上传 PNG → imgstat-v1，不依赖摄像头
  const analyze = el('button', 'act wide', '分析真实图像<small>PNG → 画面可用性 / 遮挡</small>');
  analyze.style.gridColumn = '1 / -1';
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'image/png';
  file.style.display = 'none';
  analyze.onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) {
      toast('图片超过 8MB，请先压缩');
      file.value = '';
      return;
    }
    try {
      const b64 = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = reject;
        fr.readAsDataURL(f);
      });
      const r = await api('/api/vision/analyze', { image_base64: b64, note: `Web 上传：${f.name}` });
      toast(`${r.quality_label_cn} · 质量分 ${r.score}（${r.score_type}）`);
      refresh();
    } catch (e) {
      toast(e.payload?.message || e.message);
    } finally {
      file.value = '';
    }
  };
  box.append(analyze, file);
}

/* ────────────────────────────── 对话 ────────────────────────────── */
function pushMsg(role, text, meta) {
  const log = $('#chatlog');
  const m = el('div', `msg ${role}`, esc(text) + (meta ? `<span class="meta">${esc(meta)}</span>` : ''));
  log.append(m);
  log.scrollTop = log.scrollHeight;
}

$('#chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  pushMsg('user', text);
  try {
    const r = await api('/api/chat', { text });
    pushMsg('bot', r.reply, `${r.intent} · conf ${r.confidence} · ${r.decision}${r.request_id ? ' · ' + r.request_id : ''}`);
    if (r.tools_called?.length) pushMsg('sys', `tools: ${r.tools_called.join(', ')}`);
  } catch (err) {
    pushMsg('sys', `请求失败：${err.message}`);
  }
  refresh();
});

$('#btnVoice').addEventListener('click', () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    toast('此浏览器不支持语音识别，已退回文字输入（不伪造语音能力）');
    return;
  }
  const rec = new SR();
  rec.lang = 'zh-CN';
  rec.interimResults = false;
  const btn = $('#btnVoice');
  btn.classList.add('rec');
  btn.textContent = '聆听中';
  rec.onresult = async (ev) => {
    const text = ev.results[0][0].transcript;
    pushMsg('user', `[语音] ${text}`);
    const r = await api('/api/chat', { text, mode: 'voice' });
    pushMsg('bot', r.reply, `voice · ${r.intent} · ${r.decision}`);
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(r.reply);
      u.lang = 'zh-CN';
      speechSynthesis.speak(u);
    }
    refresh();
  };
  rec.onerror = () => toast('语音识别失败，请改用文字');
  rec.onend = () => {
    btn.classList.remove('rec');
    btn.textContent = '语音';
  };
  rec.start();
});

$('#netToggle').addEventListener('change', async (e) => {
  await api('/api/sim/device', { online: e.target.checked });
  toast(e.target.checked ? '设备在线' : '设备离线（本地缓存）');
  refresh();
});

$('#btnRefresh').addEventListener('click', refresh);

/* ────────────────────────────── 18 周 ────────────────────────────── */
const UNITS = [
  { no: 'U1', name: '最小交互闭环与设备反馈', range: [1, 3] },
  { no: 'U2', name: '自然语言与语音任务交互', range: [4, 6] },
  { no: 'U3', name: '视觉感知与事件反馈', range: [7, 9] },
  { no: 'U4', name: '多源状态与主动交互', range: [10, 12] },
  { no: 'U5', name: '端云协同与异常恢复', range: [13, 15] },
  { no: 'U6', name: '技术体验测试与原型迭代', range: [16, 18] },
];

async function renderWeeks() {
  const box = $('#units');
  box.innerHTML = '<div class="muted">正在读取 docs/weeks …</div>';
  let docs = [];
  try {
    const r = await api('/api/docs');
    docs = (r.docs || []).filter((d) => d.group === 'weeks');
  } catch (e) {
    box.innerHTML = `<div class="muted">读取失败：${esc(e.message)}</div>`;
    return;
  }
  const byWeek = {};
  await Promise.all(
    docs.map(async (d) => {
      const n = Number((d.slug.match(/w(\d+)/) || [])[1]);
      if (!n) return;
      try {
        const c = await api(`/api/docs/${d.slug}`);
        const doc = new DOMParser().parseFromString(c.html, 'text/html');
        const h1 = doc.querySelector('h1')?.textContent || d.title;
        const firstP = doc.querySelector('p')?.textContent || '';
        byWeek[n] = { slug: d.slug, title: h1, summary: firstP, chars: c.chars };
      } catch {
        byWeek[n] = { slug: d.slug, title: d.title, summary: '', chars: d.chars };
      }
    })
  );

  box.innerHTML = '';
  for (const u of UNITS) {
    const sec = el('section', 'unit');
    sec.innerHTML = `<div class="unit-head">
        <span class="no">${u.no}</span>
        <h3>${esc(u.name)}</h3>
        <span class="wk">第 ${u.range[0]}—${u.range[1]} 周</span>
      </div><div class="weekgrid"></div>`;
    const grid = sec.querySelector('.weekgrid');
    for (let w = u.range[0]; w <= u.range[1]; w++) {
      const info = byWeek[w];
      const card = el('article', 'week');
      card.innerHTML = `
        <div class="week-top"><span class="week-no">W${String(w).padStart(2, '0')}</span>${info ? '<span class="done"></span>' : ''}</div>
        <h4>${esc(info?.title?.replace(/^第\s*\d+\s*周[：:\s]*/, '') || `第 ${w} 周`)}</h4>
        <p>${esc((info?.summary || '文档待补').slice(0, 62))}</p>`;
      if (info) {
        card.onclick = () => {
          document.querySelector('.tab[data-view="docs"]').click();
          setTimeout(() => openDoc(info.slug), 60);
        };
      }
      grid.append(card);
    }
    box.append(sec);
  }
}

/* ────────────────────────────── 测试 ────────────────────────────── */
async function renderTests() {
  const box = $('#tests');
  const bar = $('#testbar');
  box.innerHTML = '<div class="muted">正在读取 evidence/ …</div>';
  let ev;
  try {
    ev = await api('/api/evidence');
  } catch (e) {
    box.innerHTML = `<div class="muted">读取失败：${esc(e.message)}</div>`;
    return;
  }
  const latest = ev.latest;
  if (!latest) {
    box.innerHTML =
      '<div class="muted">尚未生成测试记录。运行 <code>npm test</code>（server 目录）后刷新本页。</div>';
    return;
  }
  const cases = latest.cases || [];
  const pass = cases.filter((c) => c.status === 'pass').length;
  const fail = cases.length - pass;

  bar.innerHTML = `
    <div class="stat green"><div class="k">通过</div><div class="v">${pass}<small>/${cases.length}</small></div><div class="s">run ${esc(latest.run_id || '')}</div></div>
    <div class="stat ${fail ? 'amber' : 'green'}"><div class="k">失败</div><div class="v">${fail}</div><div class="s">${fail ? '见下方用例' : '全部通过'}</div></div>
    <div class="stat violet"><div class="k">耗时</div><div class="v">${round((latest.duration_ms || 0) / 1000, 1)}<small>s</small></div><div class="s">${esc((latest.started_at || '').slice(11, 19))}Z 开始</div></div>
    <div class="stat"><div class="k">原始记录</div><div class="v">${(ev.runs || []).length}<small> 份</small></div><div class="s">evidence/raw/</div></div>
    <div class="stat amber"><div class="k">环境</div><div class="v" style="font-size:15px">${esc(latest.env?.node || 'node')}</div><div class="s">${esc(latest.env?.platform || '')}</div></div>`;

  box.innerHTML = '';
  for (const c of cases) {
    box.append(
      el(
        'article',
        `test ${c.status === 'pass' ? 'pass' : 'fail'}`,
        `<div class="test-top"><span class="test-id">${esc(c.id)}</span>
           <span class="tag ${c.status === 'pass' ? 'green' : 'red'}">${c.status === 'pass' ? 'PASS' : 'FAIL'}</span></div>
         <h4>${esc(c.title)}</h4>
         <div class="detail">${c.detail || ''}</div>
         <div class="ev">${esc(c.evidence || '')}</div>`
      )
    );
  }
}

/* ────────────────────────────── 文档 ────────────────────────────── */
let docIndex = [];

async function renderDocList() {
  const box = $('#doclist');
  box.innerHTML = '<div class="muted" style="padding:8px">读取中…</div>';
  const r = await api('/api/docs');
  docIndex = r.docs || [];
  const groups = {};
  for (const d of docIndex) (groups[d.group] ||= []).push(d);
  box.innerHTML = '';
  const order = ['root', 'weeks', 'user-tests'];
  const label = { root: '交付文档', weeks: '18 周逐周记录', 'user-tests': '用户测试记录' };
  for (const g of order) {
    if (!groups[g]) continue;
    box.append(el('div', 'docgroup', label[g] || g));
    for (const d of groups[g]) {
      const b = el('button', 'docitem', esc(d.title));
      b.dataset.slug = d.slug;
      b.onclick = () => openDoc(d.slug);
      box.append(b);
    }
  }
  if (docIndex.length) openDoc(docIndex.find((d) => d.group === 'root')?.slug || docIndex[0].slug);
}

async function openDoc(slug) {
  document.querySelectorAll('.docitem').forEach((b) => b.classList.toggle('active', b.dataset.slug === slug));
  const body = $('#docbody');
  body.innerHTML = '<p class="muted">加载中…</p>';
  try {
    const d = await api(`/api/docs/${slug}`);
    body.innerHTML = d.html || '<p class="muted">空文档</p>';
    body.scrollTop = 0;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) {
    body.innerHTML = `<p class="muted">读取失败：${esc(e.message)}</p>`;
  }
}

async function renderDefense() {
  const body = $('#defenseBody');
  body.innerHTML = '<p class="muted">加载中…</p>';
  try {
    const d = await api('/api/docs/08-答辩讲稿与自评');
    body.innerHTML = d.html;
  } catch (e) {
    body.innerHTML = `<p class="muted">读取失败：${esc(e.message)}</p>`;
  }
}

/* ────────────────────────────── 主刷新 ────────────────────────────── */
async function refresh() {
  try {
    state = await api('/api/state');
  } catch (e) {
    $('#devicePill').className = 'pill offline';
    $('#deviceState').textContent = '服务不可达';
    return;
  }
  const dev = state.device || {};
  const pill = $('#devicePill');
  pill.className = `pill ${dev.online ? 'online' : 'offline'}`;
  $('#deviceName').textContent = dev.name || dev.device_id || '设备';
  $('#deviceState').textContent = dev.online ? '在线' : '离线';
  $('#netToggle').checked = !!dev.online;

  renderStats(state);
  renderSensors(state);
  renderTasks(state);
  renderVision(state);
  renderLayers(state);
  renderObs(state);
  renderFeedback(state);
  renderActions(state);
}

document.querySelectorAll('#chatSuggest [data-q]').forEach((b) => {
  b.addEventListener('click', () => {
    $('#chatInput').value = b.dataset.q;
    $('#chatForm').requestSubmit();
  });
});

refresh();
setInterval(refresh, 2200);

pushMsg('sys', '控制台就绪 · 数据来自本地服务 /api/state');
