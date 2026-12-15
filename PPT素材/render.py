# -*- coding: utf-8 -*-
"""渲染验收：PPTX -> PDF -> PNG 联系表"""
import os, sys, glob, subprocess, fitz
from PIL import Image, ImageDraw
BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
PPTX = os.path.join(ROOT, "时序-产品介绍.pptx")
OUT = os.path.join(BASE, "验收渲染")
os.makedirs(OUT, exist_ok=True)
SOFFICE = "/private/var/folders/sk/6w5jhjpn0z9gj3q0hhm0d98w0000gn/T/opencode/lo_app/LibreOffice.app/Contents/MacOS/soffice"
PROFILE = "file:///private/var/folders/sk/6w5jhjpn0z9gj3q0hhm0d98w0000gn/T/opencode/lo_qc_profile"
subprocess.run([SOFFICE, "-env:UserInstallation="+PROFILE, "--headless",
                "--convert-to", "pdf", "--outdir", OUT, PPTX],
               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
pdf = glob.glob(os.path.join(OUT, "*.pdf"))[0]
doc = fitz.open(pdf)
thumbs = []
for i, page in enumerate(doc):
    pix = page.get_pixmap(matrix=fitz.Matrix(1.6, 1.6), alpha=False)
    path = os.path.join(OUT, f"page_{i+1:02d}.png")
    pix.save(path)
    im = Image.open(path).convert("RGB"); im.thumbnail((480, 270))
    c = Image.new("RGB", (500, 295), "#222")
    c.paste(im, ((500-im.width)//2, 20))
    ImageDraw.Draw(c).text((8, 4), f"P{i+1:02d}", fill="gold")
    thumbs.append(c)
cols = 4; rows = (len(thumbs)+cols-1)//cols
sheet = Image.new("RGB", (500*cols, 295*rows), "#111")
for i, c in enumerate(thumbs):
    sheet.paste(c, ((i%cols)*500, (i//cols)*295))
sheet.save(os.path.join(OUT, "all_pages.jpg"), quality=90)
print("rendered", len(thumbs), "pages ->", OUT)
