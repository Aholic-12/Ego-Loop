/**
 * 真实图像质量基线（无第三方依赖）。
 *
 * 为什么需要它：课程第 8 周的共同保底任务是「画面可用性 / 遮挡识别」。
 * 之前用 stub 只验证了链路，没有真实像素分析。本模块直接解码 PNG，
 * 计算亮度、对比度、边缘密度、颜色丰富度与遮挡比例，输出可解释的质量结论。
 *
 * 诚实边界：
 *   - 这是启发式图像统计，不是训练好的视觉模型，score_type=heuristic_quality；
 *   - 分数未做数据集校准，不得表述为「准确率」；
 *   - 真实摄像头接入后，可把同一算法作为「画面可用性」前置门控，再交给检测模型。
 */
import zlib from 'node:zlib';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** 解码 8bit、非隔行的 RGB/RGBA PNG。返回 {width,height,channels,data} */
export function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33) throw new Error('不是有效的 PNG 数据');
  if (!buf.subarray(0, 8).equals(PNG_SIG)) throw new Error('PNG 签名不匹配');

  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];

  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (!width || !height) throw new Error('PNG 缺少 IHDR');
  if (bitDepth !== 8) throw new Error(`暂只支持 8bit PNG，当前 ${bitDepth}bit`);
  if (interlace !== 0) throw new Error('暂不支持隔行 PNG');
  if (colorType !== 2 && colorType !== 6) {
    throw new Error(`暂只支持 RGB/RGBA PNG，当前 colorType=${colorType}`);
  }
  if (width * height > 16_000_000) throw new Error('图像过大，最多 1600 万像素');

  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(height * stride);
  let pos = 0;

  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;

    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) v += paeth(a, b, c);
      cur[x] = v & 0xff;
    }
  }

  return { width, height, channels, data: out };
}

/** 用 32 桶直方图估算分位数，避免对 200 万像素排序。 */
function percentileFromHist(hist, total, p) {
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= target) return i * 8 + 4;
  }
  return 255;
}

/**
 * 画面可用性分析。
 * 返回 label: usable / occluded / too_dark / overexposed / low_detail
 * score 为质量分（0—1），仅用于门控，不是分类概率。
 */
export function analyzeImage(buffer) {
  const t0 = Date.now();
  const img = decodePng(buffer);
  const { width, height, channels, data } = img;
  const total = width * height;

  const luma = new Uint8Array(total);
  const hist = new Uint32Array(32);
  let sum = 0;
  let dark = 0;
  let bright = 0;
  let colorfulness = 0;

  for (let i = 0, p = 0; i < total; i++, p += channels) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = (r * 299 + g * 587 + b * 114) / 1000;
    luma[i] = y;
    sum += y;
    hist[Math.min(31, y >> 3)]++;
    if (y < 25) dark++;
    if (y > 245) bright++;
    colorfulness += (Math.abs(r - g) + Math.abs(g - b)) / 2;
  }

  const mean = sum / total;
  let varSum = 0;
  for (let i = 0; i < total; i++) {
    const d = luma[i] - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / total);

  // 边缘密度：与右/下邻居的亮度差超过 24 视为边缘
  let edges = 0;
  let edgeSamples = 0;
  const step = total > 2_000_000 ? 2 : 1;
  for (let y = 0; y < height - 1; y += step) {
    for (let x = 0; x < width - 1; x += step) {
      const i = y * width + x;
      const dx = Math.abs(luma[i] - luma[i + 1]);
      const dy = Math.abs(luma[i] - luma[i + width]);
      if (dx > 24 || dy > 24) edges++;
      edgeSamples++;
    }
  }
  const edgeDensity = edgeSamples ? edges / edgeSamples : 0;

  let entropy = 0;
  for (let i = 0; i < 32; i++) {
    const p = hist[i] / total;
    if (p > 0) entropy -= p * Math.log2(p);
  }
  const entropyNorm = entropy / 5; // 32 桶最大熵为 5bit

  // 大块纯色检测：按 8x8 网格统计近黑/近白块占比，模拟遮挡
  const gx = 8;
  const gy = 8;
  let darkBlocks = 0;
  let flatBlocks = 0;
  let blocks = 0;
  for (let by = 0; by < gy; by++) {
    for (let bx = 0; bx < gx; bx++) {
      const x0 = Math.floor((bx * width) / gx);
      const x1 = Math.floor(((bx + 1) * width) / gx);
      const y0 = Math.floor((by * height) / gy);
      const y1 = Math.floor(((by + 1) * height) / gy);
      let s = 0;
      let s2 = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const v = luma[y * width + x];
          s += v;
          s2 += v * v;
          n++;
        }
      }
      if (!n) continue;
      const m = s / n;
      const sd = Math.sqrt(Math.max(0, s2 / n - m * m));
      blocks++;
      if (m < 22) darkBlocks++;
      if (sd < 3) flatBlocks++;
    }
  }
  const darkBlockRatio = blocks ? darkBlocks / blocks : 0;
  const flatBlockRatio = blocks ? flatBlocks / blocks : 0;

  const darkRatio = dark / total;
  const brightRatio = bright / total;
  const colorNorm = Math.min(1, colorfulness / total / 60);

  let label = 'usable';
  let reason = '画面有足够亮度与纹理，可用于后续识别';
  // 深色 UI 也可能有大量暗像素，因此遮挡必须同时缺少边缘与纹理才成立
  const occluded =
    darkBlockRatio > 0.8 ||
    (darkRatio > 0.65 && darkBlockRatio > 0.55 && entropy < 2.4) ||
    (darkRatio > 0.65 && edgeDensity < 0.025 && entropy < 2.2);
  if (occluded) {
    label = 'occluded';
    reason = `画面 ${(darkRatio * 100).toFixed(0)}% 接近全黑、${(darkBlockRatio * 100).toFixed(0)}% 区块无纹理且边缘稀疏，判定被遮挡`;
  } else if (mean < 24) {
    label = 'too_dark';
    reason = `平均亮度 ${mean.toFixed(0)}/255 过低，无法可靠识别`;
  } else if (brightRatio > 0.7) {
    label = 'overexposed';
    reason = `${(brightRatio * 100).toFixed(0)}% 像素接近纯白，可能过曝`;
  } else if (std < 9 && edgeDensity < 0.008) {
    label = 'low_detail';
    reason = `对比度 ${std.toFixed(1)}、边缘密度 ${(edgeDensity * 100).toFixed(1)}% 过低，画面缺少可用细节`;
  }

  // 质量分：亮度居中、对比度、边缘、熵、颜色五项加权；仅供门控
  const brightnessScore = 1 - Math.min(1, Math.abs(mean - 128) / 128);
  const contrastScore = Math.min(1, std / 60);
  const edgeScore = Math.min(1, edgeDensity / 0.05);
  const entropyScore = Math.min(1, Math.max(0, entropy / 4));
  let score =
    0.28 * brightnessScore + 0.22 * contrastScore + 0.28 * edgeScore + 0.14 * entropyScore + 0.08 * colorNorm;
  // 不可用画面按门控结果降权，避免“暗但仍有 0.4 分”看起来像可用
  if (label === 'occluded' || label === 'too_dark') score *= 0.55;
  else if (label === 'overexposed' || label === 'low_detail') score *= 0.75;
  score = Math.max(0, Math.min(1, score));

  return {
    width,
    height,
    bytes: buffer.length,
    label,
    reason,
    score: Math.round(score * 1000) / 1000,
    score_type: 'heuristic_quality',
    model_version: 'imgstat-v1',
    metrics: {
      mean_luma: Math.round(mean * 10) / 10,
      std_luma: Math.round(std * 10) / 10,
      dark_ratio: Math.round(darkRatio * 1000) / 1000,
      bright_ratio: Math.round(brightRatio * 1000) / 1000,
      edge_density: Math.round(edgeDensity * 10000) / 10000,
      entropy_bits: Math.round(entropy * 100) / 100,
      dark_block_ratio: Math.round(darkBlockRatio * 1000) / 1000,
      flat_block_ratio: Math.round(flatBlockRatio * 1000) / 1000,
      colorfulness: Math.round(colorNorm * 1000) / 1000,
      p05: percentileFromHist(hist, total, 0.05),
      p95: percentileFromHist(hist, total, 0.95),
    },
    latency_ms: Date.now() - t0,
    valid: label === 'usable',
  };
}
