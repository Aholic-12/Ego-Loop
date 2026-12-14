/* ══════════════════════════════════════════════════════════════
   作业档案页 · 只做三件事：读文件、按单元排周次、把证据摊开
   数据源：/api/workflow · /api/evidence · /api/docs
   ══════════════════════════════════════════════════════════════ */

const REPO = 'https://github.com/Aholic-12/Ego-Loop';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path) {
  const res = await fetch(path, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return res.json();
}

/* 六个单元的课程要求 ↔ 实现 ↔ 证据（与 docs/ 中记录一致） */
const UNIT_MAP = {
  U1: {
    req: '打通板端采集—服务端存储—页面展示的最小链路，并让远程指令有执行结果与实体反馈。',
    impl: '传感采集带单位、采集时间与来源；request_id 四阶段命令状态机；按键触发与 LED / 蜂鸣 / 振动配方。',
    ev: ['server/src/domain/observation.js', 'server/src/domain/command.js', 'server/src/domain/feedback.js', 'board/main.py', 'T01 · T06'],
  },
  U2: {
    req: '用自然语言发起查询与采集，语音与文字双入口，能澄清、能停止。',
    impl: '受限工具 NLU 只映射白名单动作；置信度不足先澄清；取消为终态，迟到回执抑制。',
    ev: ['server/src/domain/nlu.js', 'server/src/index.js', 'web/assets/app.js', 'T02 · T03'],
  },
  U3: {
    req: '按需取帧、理解画面、把推理结果变成可理解反馈，并用视觉事件触发一次主动询问。',
    impl: 'capture / infer / correct 三接口；质量门控阈值 0.45–0.65；真实 PNG 像素统计 imgstat-v1。',
    ev: ['server/src/domain/vision.js', 'server/src/domain/image.js', 'docs/11-真实图像与主机遥测说明.md', 'T04 · T07'],
  },
  U4: {
    req: '区分传感器观测与当前状态，组织交互上下文，让用户纠错影响后续提醒。',
    impl: 'L1—L4 四层模型；staleMs 新鲜度阈值表；冲突检测转追问；偏好与纠错落库、可恢复默认。',
    ev: ['server/src/domain/context.js', 'server/src/domain/metrics.js', 'docs/02-接口与状态说明.md', 'T08'],
  },
  U5: {
    req: '说明运行位置与断网可用能力，断网明确告知、恢复后补传，处理重复、迟到与过期任务。',
    impl: '能力表与离线标记；补传保留 captured_at 并标 backfill；去重窗口、TTL 与取消优先级。',
    ev: ['server/src/domain/command.js', '/api/capabilities · /api/gaps', 'docs/06-安全检查与能力边界.md', 'T05 · T09 · T10'],
  },
  U6: {
    req: '用任务与运行数据检验体验，完成一处可回归的改进与个人迁移，现场验收。',
    impl: 'T01—T12 自动化用例与原始记录落盘；指标与延迟表；问题—证据—修改—回归四列对照。',
    ev: ['server/test/run-tests.mjs', 'docs/07-问题归因与迭代记录.md', 'docs/12-迭代记录.md', 'T11 · T12'],
  },
};

const STATUS_CN = { done: '已完成', partial: '待补验', pending: '待现场' };

const state = { wf: null, ev: null, docs: [], filter: 'all', q: '', open: new Set() };

/* ───────────────────────── 01 单元对照 ───────────────────────── */
function renderUnits() {
  const rows = (state.wf?.units || [])
    .map((u) => {
      const m = UNIT_MAP[u.no] || {};
      const [a, b] = u.weeks;
      const weeks = a === b ? `W${String(a).padStart(2, '0')}` : `W${String(a).padStart(2, '0')}—W${String(b).padStart(2, '0')}`;
      return `<tr>
        <td><span class="u-no">${esc(u.no)}</span><span class="u-weeks">${weeks} · ${u.theory}+${u.practice} 学时</span></td>
        <td>${esc(m.req || u.name)}</td>
        <td>${esc(m.impl || '')}</td>
        <td class="ev">${(m.ev || []).map((e) => esc(e)).join('<br>')}</td>
      </tr>`;
    })
    .join('');
  $('#unitRows').innerHTML = rows || '<tr><td colspan="4" class="muted">未找到单元定义。</td></tr>';
}

/* ───────────────────────── 02 18 周 ───────────────────────── */
function weekQ(w) {
  return [w.n, w.title, w.goal, (w.tasks || []).join(' '), (w.deliverables || []).join(' '), (w.evidence || []).join(' '), (w.tests || []).join(' ')]
    .join(' ')
    .toLowerCase();
}

function weekNode(w) {
  const no = String(w.n).padStart(2, '0');
  const open = state.open.has(w.n) ? ' open' : '';
  return `<article class="wk${open}" data-n="${w.n}" data-status="${esc(w.status)}"
      data-q="${esc(weekQ(w))}">
    <button class="wk-head" type="button" aria-expanded="${state.open.has(w.n)}">
      <span class="wk-n">W${no}</span>
      <span class="wk-main"><b>${esc(w.title)}</b><em>${esc(w.goal)}</em></span>
      <span class="wk-tags">
        <span class="pill ${esc(w.status)}">${STATUS_CN[w.status] || w.status}</span>
        ${(w.tests || []).length ? `<span class="pill ghost">${esc(w.tests.join(' '))}</span>` : ''}
      </span>
      <span class="wk-chev">+</span>
    </button>
    <div class="wk-body">
      <div class="wk-cols">
        <div class="wk-col">
          <h4>本周任务</h4>
          <ul>${(w.tasks || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
        </div>
        <div class="wk-col">
          <h4>交付文件</h4>
          ${(w.deliverables || []).map((d) => `<span class="file">${esc(d)}</span>`).join('')}
        </div>
        <div class="wk-col">
          <h4>证据与测试</h4>
          ${(w.evidence || []).map((e) => `<span class="file">${esc(e)}</span>`).join('')}
        </div>
      </div>
      <div class="wk-meta">
        <span>学时 <b>${w.th}+${w.pr}</b></span>
        <span>核验方式 <b>${esc(w.verify)}</b></span>
        <span>提交 <b>${esc(w.commit || '—')}</b></span>
        ${w.note ? `<span class="note">${esc(w.note)}</span>` : ''}
      </div>
    </div>
  </article>`;
}

function renderWeeks() {
  const wf = state.wf;
  if (!wf) return;
  const box = $('#wkUnits');
  const q = state.q.trim().toLowerCase();

  const groups = (wf.units || []).map((u) => {
    const weeks = (wf.weeks || []).filter((w) => w.unit === u.no);
    const [a, b] = u.weeks;
    return { u, weeks };
  });

  let html = '';
  let shown = 0;
  for (const { u, weeks } of groups) {
    const items = weeks.filter(
      (w) => (state.filter === 'all' || w.status === state.filter) && (!q || weekQ(w).includes(q))
    );
    if (!items.length) continue;
    shown += items.length;
    html += `<section class="unit">
      <div class="unit-head">
        <span class="u-badge">${esc(u.no)}</span>
        <h3>${esc(u.name)}</h3>
        <span class="u-meta">W${String(u.weeks[0]).padStart(2, '0')}—W${String(u.weeks[1]).padStart(2, '0')} · ${u.theory + u.practice} 学时 · ${weeks.length} 周</span>
      </div>
      ${items.map(weekNode).join('')}
    </section>`;
  }
  box.innerHTML = html || '<div class="muted pad">没有匹配的周次，换个关键词或切回「全部」。</div>';
  $('#wkProgress').setAttribute('data-shown', String(shown));
}

function renderChips() {
  const c = state.wf?.counts || {};
  const total = state.wf?.total_weeks || 18;
  const map = { all: total, done: c.done || 0, partial: c.partial || 0, pending: c.pending || 0 };
  $$('#wkChips .chip').forEach((b) => {
    const n = map[b.dataset.f] ?? 0;
    const label = b.textContent.replace(/\s*\d+$/, '').trim();
    b.innerHTML = `${label} <b>${n}</b>`;
    b.classList.toggle('on', b.dataset.f === state.filter);
  });
  const bar = $('#wkProgress');
  const seg = (cls, n) => (n > 0 ? `<i class="${cls}" style="flex:${n}"></i>` : '');
  bar.innerHTML = seg('p-done', map.done) + seg('p-partial', map.partial) + seg('p-pending', map.pending);
}

/* ───────────────────────── 03 证据链 ───────────────────────── */
function renderEvidence() {
  const latest = state.ev?.latest;
  if (!latest) {
    $('#evStats').innerHTML = '<div class="ev"><span>状态</span><b>—</b><em>尚未生成测试记录</em></div>';
    $('#testRows').innerHTML = '<tr><td colspan="4" class="muted">运行 <code>npm test</code> 后刷新本页。</td></tr>';
    return;
  }
  const cases = latest.cases || [];
  const pass = cases.filter((c) => c.status === 'pass').length;
  const fail = cases.length - pass;
  const dur = ((latest.duration_ms || 0) / 1000).toFixed(1);

  $('#evStats').innerHTML = `
    <div class="ev green"><span>通过</span><b>${pass}<small style="font-size:15px;color:#948d7f">/${cases.length}</small></b><em>run ${esc(latest.run_id || '')}</em></div>
    <div class="ev ${fail ? 'red' : 'green'}"><span>失败</span><b>${fail}</b><em>${fail ? '见下表' : '全部通过'}</em></div>
    <div class="ev"><span>总耗时</span><b>${dur}<small style="font-size:15px;color:#948d7f">s</small></b><em>${esc((latest.started_at || '').slice(11, 19))}Z 开始</em></div>
    <div class="ev"><span>原始记录</span><b>${(state.ev.runs || []).length}</b><em>evidence/ 目录</em></div>
    <div class="ev"><span>运行环境</span><b style="font-size:16px;font-family:var(--mono)">${esc(latest.env?.node || 'node')}</b><em>${esc(latest.env?.platform || '')}</em></div>`;

  $('#testRows').innerHTML = cases
    .map(
      (c) => `<tr>
        <td><span class="tid">${esc(c.id)}</span></td>
        <td>${esc(c.title)}</td>
        <td><span class="${c.status === 'pass' ? 'pass' : 'fail'}">${c.status === 'pass' ? 'PASS' : 'FAIL'}</span></td>
        <td class="raw">${esc(c.evidence || '—')}</td>
      </tr>`
    )
    .join('');

  const t = $('#slTests');
  if (t) t.textContent = String(cases.length);
}

/* ───────────────────────── 04 文档 ───────────────────────── */
const GROUP_CN = { root: '交付文档', weeks: '18 周逐周记录', 'user-tests': '用户测试记录' };

/* 列表里的短标签：01 / W07 / R1，避免与标题重复 */
function shortLabel(d) {
  const name = d.slug.split('/').pop();
  if (d.group === 'weeks') return name.toUpperCase().replace(/^W0?(\d)$/, 'W0$1');
  if (d.group === 'user-tests') return name.replace(/^round/, 'R');
  return (name.match(/^(\d+)/) || [name.slice(0, 2)])[0];
}

function renderDocs() {
  const docs = state.docs || [];
  $('#docCount').textContent = `${docs.length} 份 Markdown`;
  const groups = {};
  for (const d of docs) (groups[d.group] ||= []).push(d);

  let html = '';
  for (const g of ['root', 'weeks', 'user-tests']) {
    const list = groups[g];
    if (!list) continue;
    html += `<div class="docgroup"><h4>${GROUP_CN[g] || g} · ${list.length}</h4>`;
    html += list
      .map(
        (d) => `<button class="docitem" type="button" data-slug="${esc(d.slug)}" data-title="${esc(d.title)}">
          <span class="d-slug">${esc(shortLabel(d))}</span>
          <span class="d-title">${esc(d.title)}</span>
          <span class="d-size">${(d.chars / 1000).toFixed(1)}k</span>
          <span class="d-ext">阅读 →</span>
        </button>`
      )
      .join('');
    html += '</div>';
  }
  $('#docGrid').innerHTML = html || '<div class="muted pad">未找到文档。</div>';
}

async function openDoc(slug, title) {
  const drawer = $('#drawer');
  $('#drawerKicker').textContent = `docs/${slug}.md`;
  $('#drawerTitle').textContent = title || slug;
  $('#drawerBody').innerHTML = '<p class="muted">读取中…</p>';
  $('#drawerRaw').href = `${REPO}/blob/main/docs/${slug}.md`;
  drawer.hidden = false;
  document.body.style.overflow = 'hidden';
  try {
    const d = await api(`/api/docs/${encodeURIComponent(slug)}`);
    $('#drawerBody').innerHTML = d.html || `<p class="muted">${esc(d.error || '空文档')}</p>`;
    $('#drawerBody').scrollTop = 0;
  } catch (e) {
    $('#drawerBody').innerHTML = `<p class="muted">读取失败：${esc(e.message)}</p>`;
  }
}

function closeDrawer() {
  $('#drawer').hidden = true;
  document.body.style.overflow = '';
}

/* ───────────────────────── 顶栏与统计 ───────────────────────── */
function renderStats() {
  const wf = state.wf;
  if (!wf) return;
  const commits = new Set((wf.weeks || []).map((w) => w.commit).filter(Boolean));
  const sl = $$('#statline .sl b');
  if (sl[0]) sl[0].textContent = String(wf.total_weeks || 18);
  if (sl[1]) sl[1].textContent = String(wf.hours?.total || wf.hours_sum?.total || 72);
  if (sl[2]) sl[2].textContent = String((wf.units || []).length || 6);
  if (sl[5]) sl[5].textContent = String(wf.commits_total || commits.size || 12);
  $('#slDocs').textContent = String((state.docs || []).filter((d) => d.group === 'root').length || 12);
  if (wf.updated_at) $('#metaDate').textContent = wf.updated_at;
}

/* 目录高亮 */
function initSpy() {
  const links = $$('#tocLinks a');
  const secs = links.map((a) => document.getElementById(a.dataset.sec)).filter(Boolean);
  const io = new IntersectionObserver(
    (ents) => {
      for (const e of ents) {
        if (!e.isIntersecting) continue;
        links.forEach((a) => a.classList.toggle('on', a.dataset.sec === e.target.id));
      }
    },
    { rootMargin: '-15% 0px -70% 0px', threshold: 0 }
  );
  secs.forEach((s) => io.observe(s));
}

/* ───────────────────────── 事件 ───────────────────────── */
function initEvents() {
  $('#wkChips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    state.filter = b.dataset.f;
    renderChips();
    renderWeeks();
  });

  let timer;
  $('#wkQ').addEventListener('input', (e) => {
    clearTimeout(timer);
    const v = e.target.value;
    timer = setTimeout(() => {
      state.q = v;
      renderWeeks();
    }, 140);
  });

  $('#btnExpand').addEventListener('click', (e) => {
    const allOpen = $$('.wk').every((w) => w.classList.contains('open'));
    if (allOpen) {
      state.open.clear();
      $$('.wk').forEach((w) => {
        w.classList.remove('open');
        $('.wk-head', w)?.setAttribute('aria-expanded', 'false');
      });
      e.target.textContent = '展开全部';
    } else {
      $$('.wk').forEach((w) => {
        w.classList.add('open');
        state.open.add(Number(w.dataset.n));
        $('.wk-head', w)?.setAttribute('aria-expanded', 'true');
      });
      e.target.textContent = '收起全部';
    }
  });

  $('#wkUnits').addEventListener('click', (e) => {
    const head = e.target.closest('.wk-head');
    if (!head) return;
    const wk = head.closest('.wk');
    const n = Number(wk.dataset.n);
    const open = wk.classList.toggle('open');
    head.setAttribute('aria-expanded', String(open));
    open ? state.open.add(n) : state.open.delete(n);
  });

  $('#docGrid').addEventListener('click', (e) => {
    const b = e.target.closest('.docitem');
    if (b) openDoc(b.dataset.slug, b.dataset.title);
  });

  $('#drawer').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeDrawer();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
  });

  $('#btnPrint').addEventListener('click', () => window.print());
}

/* ───────────────────────── 启动 ───────────────────────── */
(async function boot() {
  initEvents();
  initSpy();
  try {
    const [wf, ev, docs] = await Promise.all([
      api('/api/workflow'),
      api('/api/evidence').catch(() => ({ latest: null, runs: [] })),
      api('/api/docs').catch(() => ({ docs: [] })),
    ]);
    state.wf = wf;
    state.ev = ev;
    state.docs = docs.docs || [];
    // ?open=7 / ?open=all 便于教师直接看某几周的明细
    const open = new URLSearchParams(location.search).get('open');
    if (open === 'all') (wf.weeks || []).forEach((w) => state.open.add(w.n));
    else if (open) open.split(',').forEach((n) => state.open.add(Number(n)));
    renderStats();
    renderUnits();
    renderChips();
    renderWeeks();
    renderEvidence();
    renderDocs();
    // 支持 #doc-<slug> 直接打开某份文档，方便教师从链接跳转
    const m = location.hash.match(/^#doc-(.+)$/);
    if (m) {
      const slug = decodeURIComponent(m[1]);
      const d = state.docs.find((x) => x.slug === slug);
      openDoc(slug, d?.title || slug);
    }
    // 支持 #w07 直接展开某一周
    const wm = location.hash.match(/^#w(\d{1,2})$/);
    if (wm) {
      state.open.add(Number(wm[1]));
      renderWeeks();
      setTimeout(() => $(`#wkUnits .wk[data-n="${Number(wm[1])}"]`)?.scrollIntoView({ block: 'center' }), 120);
    }
  } catch (e) {
    console.error(e);
    $('#wkUnits').innerHTML = `<div class="muted pad">读取 workflow 失败：${esc(e.message)}。请确认服务已启动（<code>cd server &amp;&amp; npm start</code>）。</div>`;
  }
})();

