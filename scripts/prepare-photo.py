"""把系统自带壁纸转成 1280x720 PNG，作为真实照片样本。

这是真实照片像素，不是合成图；但它不是摄像头实拍，报告里单独标注。
"""
import sys
from PIL import Image

src = r"C:\Windows\Web\Wallpaper\Windows\img0.jpg"
dst = sys.argv[1]
im = Image.open(src).convert("RGB")
im.thumbnail((1280, 720))
im.save(dst, "PNG", optimize=True)
print(f"photo sample {im.size[0]}x{im.size[1]} -> {dst}")
