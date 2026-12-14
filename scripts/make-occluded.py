"""把真实截图中心区域压暗，生成“遮挡”对照图，用于验证质量门控。

注意：这是测试夹具，不是伪造现场照片；报告里明确标注由真实截图加工而来。
"""
import sys
from PIL import Image, ImageDraw

src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB")
w, h = im.size
d = ImageDraw.Draw(im)
# 覆盖中间 74% 区域，模拟镜头被手掌/纸板遮挡
d.rectangle([int(w * 0.13), int(h * 0.13), int(w * 0.87), int(h * 0.87)], fill=(4, 4, 4))
im.save(dst, "PNG")
print(f"occluded fixture {w}x{h} -> {dst}")
