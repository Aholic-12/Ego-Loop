/**
 * 真实图像质量门控演示（可复现）。
 *
 * 流程：截取当前桌面 → 生成遮挡对照图 → 两张真实 PNG 分别送 /api/vision/analyze
 * → 断言“可用图通过、遮挡图拒绝” → 写 evidence/real-vision.json。
 *
 * 这不是训练模型，也不冒充摄像头；输入是真实屏幕像素，算法是像素统计。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.EGOLINK_URL || 'http://localhost:8787').replace(/\/$/, '');
const DEVICE = process.env.EGOLINK_DEVICE || 'egolink-dev-01';
const FRAMES = path.join(ROOT, 'evidence', 'frames');
fs.mkdirSync(FRAMES, { recursive: true });

const live = path.join(FRAMES, 'screen-live.png');
const occ = path.join(FRAMES, 'screen-occluded.png');
const photo = path.join(FRAMES, 'photo-live.png');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`${cmd} 失败：${r.stderr || r.stdout}`);
  }
  return (r.stdout || '').trim();
}

if (process.platform === 'win32') {
  run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts/capture-screen.ps1'), '-Path', live]);
} else {
  throw new Error('当前脚本的截屏部分只实现了 Windows；其他平台请传入现成 PNG');
}
run('python', [path.join(ROOT, 'scripts/make-occluded.py'), live, occ]);
run('python', [path.join(ROOT, 'scripts/prepare-photo.py'), photo]);

async function analyze(file, label) {
  const b64 = fs.readFileSync(file).toString('base64');
  const res = await fetch(`${BASE}/api/vision/analyze`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ device_id: DEVICE, image_base64: b64, note: `真实图像演示：${label}` }),
  });
  const j = await res.json();
  if (!res.ok || j.ok === false) throw new Error(`分析失败：${JSON.stringify(j)}`);
  return { file: path.relative(ROOT, file).replace(/\\/g, '/'), ...j };
}

const results = [];
results.push(await analyze(live, '桌面实时截图'));
results.push(await analyze(occ, '中心遮挡对照图'));
results.push(await analyze(photo, '真实照片样本（系统壁纸）'));

const [a, b, c] = results;
const checks = [
  { name: '真实截图被判定可用', pass: a.label === 'usable', actual: a.label },
  { name: '遮挡图被拒绝', pass: b.valid === false, actual: b.label },
  { name: '遮挡图质量分低于可用图', pass: b.score < a.score, actual: `${b.score} < ${a.score}` },
  { name: '真实照片被判定可用', pass: c.label === 'usable', actual: c.label },
  { name: '分数类型标注为启发式', pass: a.score_type === 'heuristic_quality', actual: a.score_type },
  { name: '图像尺寸有效', pass: a.width > 100 && a.height > 100, actual: `${a.width}x${a.height}` },
];

const out = {
  run_at: new Date().toISOString(),
  env: { platform: process.platform, base: BASE, device: DEVICE },
  algorithm: 'imgstat-v1（亮度/对比度/边缘/熵/遮挡块比例）',
  honest_note: '输入为真实屏幕截图、真实照片样本与由截图加工的遮挡对照图；不是摄像头实拍，也不是训练模型精度。',
  cases: results.map((r) => ({
    input: r.file,
    image_ref: r.image_ref,
    observation_id: r.observation_id,
    label: r.label,
    quality_label_cn: r.quality_label_cn,
    score: r.score,
    score_type: r.score_type,
    metrics: r.metrics,
    explain: r.explain,
    latency_ms: r.latency_ms,
  })),
  checks,
  pass: checks.every((c) => c.pass),
};
fs.writeFileSync(path.join(ROOT, 'evidence', 'real-vision.json'), JSON.stringify(out, null, 2));

for (const c of checks) console.log(`  [${c.pass ? 'PASS' : 'FAIL'}] ${c.name}（${c.actual}）`);
console.log(`  桌面：${a.label} ${a.score} · 遮挡：${b.label} ${b.score} · 照片：${c.label} ${c.score}`);
console.log(`  证据：evidence/real-vision.json`);
process.exit(out.pass ? 0 : 1);
