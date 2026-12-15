# -*- coding: utf-8 -*-
"""
时序 · 产品介绍 PPT 构建脚本
- 原生文本框 / 可编辑表格 / 形状，非整页图片
- 视觉体系沿用《焰枢》参考：#030E23 深藏蓝 + #FFD073 金 + #6CE6FF 青
- 每页渲染后可逐页检查（render_preview.py）
"""
import os, math, random
from PIL import Image, ImageDraw, ImageFilter
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.xmlchemy import OxmlElement

BASE = os.path.dirname(os.path.abspath(__file__))
REF = "/private/var/folders/sk/6w5jhjpn0z9gj3q0hhm0d98w0000gn/T/opencode/yanzu_ref/extracted/ppt/media"
SHOT = os.path.join(BASE, "截图")
OUT = os.path.join(os.path.dirname(BASE), "时序-产品介绍.pptx")

# ---------- 配色 ----------
BG      = RGBColor(0x03, 0x0E, 0x23)
BG2     = RGBColor(0x06, 0x16, 0x33)
WHITE   = RGBColor(0xFA, 0xFC, 0xFF)
GOLD    = RGBColor(0xFF, 0xD0, 0x73)
GOLD_D  = RGBColor(0xC9, 0x93, 0x3E)
CYAN    = RGBColor(0x6C, 0xE6, 0xFF)
TEXT    = RGBColor(0xDD, 0xEA, 0xF9)
MUTED   = RGBColor(0x8F, 0xA8, 0xC8)
CARD    = RGBColor(0x0B, 0x21, 0x41)
CARD2   = RGBColor(0x10, 0x2C, 0x50)
LINE    = RGBColor(0x2A, 0x4A, 0x72)
FONT    = "Noto Sans CJK SC"

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
BLANK = prs.slide_layouts[6]

# ---------- 基础工具 ----------
def set_font(run, size=18, color=WHITE, bold=False, name=FONT):
    run.font.name = name
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color
    rPr = run._r.get_or_add_rPr()
    for tag in ("ea", "cs"):
        el = OxmlElement("a:" + tag)
        el.set("typeface", name)
        rPr.append(el)

def text(slide, x, y, w, h, content, size=18, color=TEXT, bold=False,
         align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, spacing=1.25, name=FONT):
    sh = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = sh.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = Inches(0.02)
    tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = anchor
    lines = content.split("\n")
    for i, line in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.line_spacing = spacing
        r = p.add_run(); r.text = line
        set_font(r, size, color, bold, name)
    return sh

def rich(slide, x, y, w, h, parts, size=18, align=PP_ALIGN.LEFT, spacing=1.2):
    """parts: list of (text, color, bold, size_or_None)"""
    sh = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = sh.text_frame; tf.word_wrap = True
    tf.margin_left = tf.margin_right = Inches(0.02)
    p = tf.paragraphs[0]; p.alignment = align; p.line_spacing = spacing
    for t, c, b, s in parts:
        r = p.add_run(); r.text = t
        set_font(r, s or size, c, b)
    return sh

def rect(slide, x, y, w, h, fill=CARD, line=None, radius=0.0, lw=1.0):
    shp = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE,
                                 Inches(x), Inches(y), Inches(w), Inches(h))
    if radius:
        try: shp.adjustments[0] = radius
        except Exception: pass
    shp.fill.solid(); shp.fill.fore_color.rgb = fill
    if line:
        shp.line.color.rgb = line; shp.line.width = Pt(lw)
    else:
        shp.line.fill.background()
    return shp

def line(slide, x1, y1, x2, y2, color=GOLD, width=1.5):
    shp = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x1), Inches(y1),
                                 Inches(max(x2-x1, 0.01)), Inches(max(y2-y1, 0.01)))
    shp.fill.solid(); shp.fill.fore_color.rgb = color
    shp.line.fill.background()
    return shp

def pic(slide, path, x, y, w=None, h=None):
    kw = {}
    if w: kw["width"] = Inches(w)
    if h: kw["height"] = Inches(h)
    return slide.shapes.add_picture(path, Inches(x), Inches(y), **kw)

def bg_tech(slide, opacity=1.0):
    """复用参考 PPT 的科技网格底纹（含左上弧形与底部波形）"""
    path = os.path.join(REF, "image3.png")
    slide.shapes.add_picture(path, 0, 0, width=prs.slide_width, height=prs.slide_height)

def bg_solid(slide, color=BG):
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb = color

def header(slide, section, title_parts, page, sub=None):
    """统一页眉：章节标签 + 结论句标题（可多段着色）+ 金色短线 + 页码"""
    text(slide, 0.8, 0.38, 6, 0.35, "  ".join(section), 13, GOLD, True)
    rich(slide, 0.8, 0.78, 11.8, 0.75, title_parts, 31)
    line(slide, 0.8, 1.58, 3.6, 1.60, GOLD, 2)
    if sub:
        text(slide, 0.8, 1.70, 11.8, 0.4, sub, 14, MUTED)
    text(slide, 11.7, 7.05, 1.0, 0.3, f"{page:02d} / 17", 10, MUTED, align=PP_ALIGN.RIGHT)

def browser_frame(slide, x, y, w, h, shot, zoom=1.0, crop=None):
    """浏览器窗口样机：深色标题栏 + 三个圆点 + 真实截图"""
    rect(slide, x, y, w, h, RGBColor(0x08,0x19,0x33), LINE, radius=0.045, lw=1.1)
    rect(slide, x+0.02, y+0.02, w-0.04, 0.36, RGBColor(0x14,0x2A,0x49))
    for i, c in enumerate([RGBColor(0xE0,0x6B,0x6B), GOLD_D, RGBColor(0x4F,0xB8,0x9A)]):
        dot = slide.shapes.add_shape(MSO_SHAPE.OVAL, Inches(x+0.18+i*0.22), Inches(y+0.14), Inches(0.09), Inches(0.09))
        dot.fill.solid(); dot.fill.fore_color.rgb = c; dot.line.fill.background()
    text(slide, x+1.0, y+0.08, w-1.4, 0.24, "127.0.0.1:8769  ·  时序工作台", 9, MUTED)
    ix, iy, iw, ih = x+0.06, y+0.42, w-0.12, h-0.48
    if crop:
        im = Image.open(shot)
        l, t, r, b = crop
        im = im.crop((int(l*im.width), int(t*im.height), int(r*im.width), int(b*im.height)))
        tmp = os.path.join(BASE, "_crop_tmp.png"); im.save(tmp)
        shot = tmp
    pic(slide, shot, ix, iy, iw, ih)

def chip(slide, x, y, w, label, color=CYAN):
    rect(slide, x, y, w, 0.34, CARD2, LINE, radius=0.25, lw=0.8)
    text(slide, x, y+0.05, w, 0.25, label, 11, color, True, PP_ALIGN.CENTER)

def bullet(slide, x, y, w, num, title, desc, color=GOLD):
    text(slide, x, y, 0.55, 0.4, num, 17, color, True)
    text(slide, x+0.55, y-0.02, w-0.55, 0.35, title, 15, WHITE, True)
    text(slide, x+0.55, y+0.33, w-0.55, 0.62, desc, 12, TEXT, spacing=1.15)

# ---------- 备用电影感底图（PIL 绘制） ----------
def make_cinematic(path, kind="desk"):
    w, h = 1920, 1080
    im = Image.new("RGB", (w,h), (3,14,35))
    px = im.load()
    # 深蓝渐变
    for y in range(h):
        for x in range(0, w, 4):
            t = y/h
            base = (3+int(6*t), 14+int(16*t), 35+int(26*t))
            for k in range(4):
                if x+k < w: px[x+k,y] = base
    ov = Image.new("RGBA",(w,h),(0,0,0,0)); d = ImageDraw.Draw(ov)
    random.seed(7)
    if kind == "desk":
        # 右侧暖光区域 + 光斑 + 桌面剪影
        glow = Image.new("RGBA",(w,h),(0,0,0,0)); gd = ImageDraw.Draw(glow)
        gd.ellipse((1150,-250,2050,800), fill=(255,170,70,95))
        gd.rectangle((0,760,1920,1080), fill=(8,15,28,180))
        gd.rectangle((1180,540,1860,700), fill=(20,25,32,220))
        gd.rounded_rectangle((1260,360,1760,560), radius=22, fill=(28,36,48,235))
        gd.rounded_rectangle((1300,395,1720,530), radius=8, fill=(12,20,36,255))
        gd.ellipse((1810,300,1890,380), fill=(255,190,90,140))
        glow = glow.filter(ImageFilter.GaussianBlur(28))
        ov = Image.alpha_composite(ov, glow)
        for _ in range(40):
            cx=random.randint(1150,1920); cy=random.randint(0,700); r=random.randint(2,12)
            d.ellipse((cx-r,cy-r,cx+r,cy+r), fill=(255,190,110,random.randint(20,70)))
    else:
        glow = Image.new("RGBA",(w,h),(0,0,0,0)); gd = ImageDraw.Draw(glow)
        gd.ellipse((900,560,2100,1250), fill=(255,180,90,110))
        gd.rectangle((0,850,1920,1080), fill=(6,14,30,190))
        for bx in range(200,1900,260):
            bh = random.randint(160,330)
            gd.rectangle((bx,850-bh,bx+150,950), fill=(10,22,44,200))
        glow = glow.filter(ImageFilter.GaussianBlur(30))
        ov = Image.alpha_composite(ov, glow)
    im = Image.alpha_composite(im.convert("RGBA"), ov).convert("RGB")
    # 暗角
    vig = Image.new("L",(w,h),0); vd=ImageDraw.Draw(vig)
    vd.ellipse((-350,-250,w+350,h+250), fill=255)
    vig = vig.filter(ImageFilter.GaussianBlur(220))
    dark = Image.new("RGB",(w,h),(1,6,18))
    im = Image.composite(im, dark, vig)
    im.save(path, quality=92)

# 素材路径
cover = os.path.join(BASE, "cover_cinematic.jpg")
pain  = os.path.join(BASE, "pain_point.jpg")
close = os.path.join(BASE, "closing_dawn.jpg")
if not os.path.exists(cover): make_cinematic(cover, "desk")
if not os.path.exists(pain): make_cinematic(pain, "desk")
if not os.path.exists(close): make_cinematic(close, "dawn")

S = lambda name: os.path.join(SHOT, name)

# ============================================================
# P1 封面
# ============================================================
s = prs.slides.add_slide(BLANK)
pic(s, cover, 0, 0, 13.333, 7.5)
rect(s, 0, 0, 7.2, 7.5, BG)  # 左侧压暗，保留右侧主体
# 渐隐过渡（右侧叠半透明条）
for i in range(14):
    a = int(16*(1-i/14))
    rect(s, 6.6+i*0.18, 0, 0.18, 7.5, RGBColor(3+a,14+a,35+a))
text(s, 0.95, 1.25, 6.2, 0.4, "个人日程工作台", 17, CYAN, True)
rich(s, 0.9, 1.85, 7.0, 1.7, [("时序", GOLD, True, 96)], 96)
line(s, 0.95, 3.65, 4.6, 3.68, GOLD, 2.5)
text(s, 0.95, 3.95, 6.6, 1.3, "粘贴一张截图，或写一句话——\n日程替你排好、盯住、复盘。", 22, WHITE, True, spacing=1.35)
text(s, 0.95, 6.55, 6.0, 0.35, "产品介绍  ·  本地优先的个人日程工具", 13, MUTED)

# ============================================================
# P2 痛点场景
# ============================================================
s = prs.slides.add_slide(BLANK)
pic(s, pain, 0, 0, 13.333, 7.5)
rect(s, 0, 0, 7.6, 7.5, BG)
for i in range(14):
    a = int(16*(1-i/14))
    rect(s, 7.0+i*0.18, 0, 0.18, 7.5, RGBColor(3+a,14+a,35+a))
text(s, 0.8, 0.5, 4, 0.35, "痛点场景", 13, GOLD, True)
rich(s, 0.8, 1.0, 6.9, 1.3,
     [("开学第一周，", WHITE, True, None), ("你的课表", GOLD, True, None), ("散落在多少个群里？", WHITE, True, None)], 31)
line(s, 0.8, 2.35, 3.6, 2.38, GOLD, 2)
bullet(s, 0.85, 2.75, 6.4, "01", "信息碎片化", "教务处的课表截图、班委转发的调课通知、社团活动与作业截止，散落在不同群聊里。")
bullet(s, 0.85, 4.05, 6.4, "02", "录入成本高", "手动录入一张学期课表约 30 分钟，还容易看错行列、漏记周次。")
bullet(s, 0.85, 5.35, 6.4, "03", "改课更难", "一次调课要人工比对整张表；漏看一节，冲突一整周。")
text(s, 11.7, 7.05, 1.0, 0.3, "02 / 17", 10, MUTED, align=PP_ALIGN.RIGHT)

# ============================================================
# P3 产品概览
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "产品概览", [("一个打开浏览器就能用的", WHITE, True, None), ("本地日程工作台", GOLD, True, None)], 3)
text(s, 0.85, 2.0, 5.0, 1.0, "双击启动，浏览器访问 127.0.0.1:8769。\n免注册、可离线、数据不出本机。", 15, TEXT, spacing=1.3)
chip(s, 0.85, 3.25, 1.5, "免注册")
chip(s, 2.5, 3.25, 1.5, "可离线")
chip(s, 4.15, 3.25, 1.9, "数据不出本机")
rect(s, 0.85, 4.0, 4.8, 1.55, CARD, LINE, radius=0.08)
text(s, 1.1, 4.22, 4.4, 0.35, "设计原则", 13, GOLD, True)
text(s, 1.1, 4.62, 4.4, 0.8, "日程占用时段，待办按截止时间管理。\n两类事分开管，互不污染。", 14, TEXT, spacing=1.25)
browser_frame(s, 6.1, 2.0, 6.45, 4.8, S("01_工作台总览.jpg"))

# ============================================================
# P4 核心主流程
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "产品概览", [("从「一句话」到「一周复盘」，只要", WHITE, True, None), ("四步", GOLD, True, None)], 4)
steps = [
    ("01", "记录", "文字 / 截图 / AI 导入"),
    ("02", "确认", "待确认区核对与冲突处理"),
    ("03", "使用", "提醒 / 调整 / 待办 / 流程"),
    ("04", "复盘", "周回顾 / 时间洞察"),
]
for i, (n, t, d) in enumerate(steps):
    x = 0.85 + i*3.1
    rect(s, x, 2.4, 2.75, 2.8, CARD, LINE, radius=0.09)
    text(s, x+0.2, 2.65, 2.4, 0.6, n, 34, GOLD, True)
    text(s, x+0.2, 3.45, 2.4, 0.5, t, 21, WHITE, True)
    text(s, x+0.2, 4.12, 2.4, 0.8, d, 13, TEXT, spacing=1.2)
    if i < 3:
        ar = s.shapes.add_shape(MSO_SHAPE.CHEVRON, Inches(x+2.78), Inches(3.4), Inches(0.3), Inches(0.4))
        ar.fill.solid(); ar.fill.fore_color.rgb = CYAN; ar.line.fill.background()
rect(s, 0.85, 5.65, 11.65, 0.85, CARD2, LINE, radius=0.06)
text(s, 1.1, 5.88, 11.2, 0.45, "下方每页均标注所属步骤，观众始终知道演示讲到哪里。", 14, CYAN, True, PP_ALIGN.CENTER)

# ============================================================
# P5 自然语言录入
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 01 记录", [("写「明天1600-1700上课」，", WHITE, True, None), ("时序看得懂", GOLD, True, None)], 5,
       sub="中文时间表达全覆盖，统一按北京时间参考日计算")
bullet(s, 0.85, 2.35, 5.0, "①", "多种写法", "下午三点 / 15:00 / 1500 / 2pm / 半小时后开会，都能识别。")
bullet(s, 0.85, 3.65, 5.0, "②", "日期继承", "连续日程省略日期时，沿用上一项的日期。")
bullet(s, 0.85, 4.95, 5.0, "③", "可解释兜底", "2月30日、25:00 这类写法进入待确认并说明原因，不静默丢弃。")
browser_frame(s, 6.2, 2.2, 6.3, 4.5, S("02_录入与AI提示词.jpg"), crop=(0,0,1,0.72))

# ============================================================
# P6 课表截图与调课对比
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 01 记录", [("贴一张课表截图，时序替你排好", WHITE, True, None), ("16 周", GOLD, True, None)], 6,
       sub="整页课程表网格识别 · 周次范围 · 调课差异清单")
# 左：模拟课表表格（原生可编辑）
rect(s, 0.85, 2.25, 5.5, 3.7, CARD, LINE, radius=0.05)
text(s, 1.05, 2.45, 5.1, 0.3, "识别输入 · 整页课程表截图", 12, CYAN, True)
cols = ["周一","周二","周三","周四","周五"]
rows = [["高等数学","大学英语","数据结构","线性代数","体育"],["大学英语","C语言","高等数学","概率论","马克思主义"],["数据结构","高等数学","英语口语","C语言","—"]]
x0,y0,cw,rh=1.05,2.9,1.0,0.55
for j,c in enumerate(cols):
    rect(s,x0+j*cw,y0,cw-0.03,0.42,CARD2); text(s,x0+j*cw,y0+0.08,cw-0.03,0.25,c,10,WHITE,True,PP_ALIGN.CENTER)
for i,row in enumerate(rows):
    for j,c in enumerate(row):
        rect(s,x0+j*cw,y0+0.45+i*rh,cw-0.03,rh-0.04, RGBColor(0x0D,0x28,0x4A) if c!="—" else RGBColor(0x08,0x1A,0x33))
        text(s,x0+j*cw+0.03,y0+0.53+i*rh,cw-0.09,rh-0.15,c,8,TEXT if c!="—" else MUTED,False,PP_ALIGN.CENTER)
# 右：处理流程与差异清单
rect(s, 6.75, 2.25, 5.75, 3.7, CARD, LINE, radius=0.05)
text(s, 6.98, 2.45, 5.3, 0.3, "识别结果 · 进入待确认的每周系列", 12, CYAN, True)
text(s, 6.98, 2.95, 5.3, 0.85, "确认「第 1 周周一」的日期后，按周次生成整学期安排；支持「1-16周」「单周」「双周」及组合。", 13, TEXT, spacing=1.25)
line(s, 6.98, 3.95, 12.2, 3.97, LINE, 1)
text(s, 6.98, 4.12, 5.3, 0.3, "再贴一张调课通知 → 差异清单", 13, GOLD, True)
for i,(lab,col) in enumerate([("新增", CYAN),("取消", MUTED),("调整", GOLD),("无法对应", RGBColor(0xE0,0x9A,0x6B))]):
    chip(s, 6.98+i*1.35, 4.65, 1.2, lab, col)
text(s, 6.98, 5.18, 5.3, 0.6, "逐行勾选后才落盘；拿不准的格子只提示人工核对，不替你猜。", 12, TEXT, spacing=1.2)
text(s, 0.85, 6.25, 11.5, 0.4, "识别后仍可单独改期或移除某一次；学期周次显示「第 N 周 / 共 M 周」。", 12, MUTED)

# ============================================================
# P7 外部 AI 导入
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 01 记录", [("规则写不清的，交给 AI——", WHITE, True, None), ("格式由时序把关", GOLD, True, None)], 7)
bullet(s, 0.85, 2.25, 5.0, "①", "一键生成提示词", "自带北京时间参考日、原文、截图识别文字与当前已占用时段。")
bullet(s, 0.85, 3.55, 5.0, "②", "数据契约校验", "复制给任意 AI，粘回 JSON 数组；每批 1–30 项，出错可改单项重交。")
bullet(s, 0.85, 4.85, 5.0, "③", "冲突不隐藏", "AI 照录全部重叠时段，冲突留给工作台展示，不擅自转换成日程。")
browser_frame(s, 6.2, 2.15, 6.3, 4.55, S("02_录入与AI提示词.jpg"), crop=(0,0.62,1,1))

# ============================================================
# P8 冲突与候补
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 02 确认", [("撞期不慌——", WHITE, True, None), ("主任务和候补就够了", GOLD, True, None)], 8)
bullet(s, 0.85, 2.25, 5.0, "①", "三条处理路径", "手动调整 / 按建议改期 / 保留当前时间强制导入。")
bullet(s, 0.85, 3.55, 5.0, "②", "候补调序", "重叠日程保留主任务与候补，上移下移调序，原始起止时间不变。")
bullet(s, 0.85, 4.85, 5.0, "③", "常用时段建议", "近 8 周同名事项多数在同一时段开始，自动预填「通常在 HH:MM」并注明依据。")
browser_frame(s, 6.2, 2.15, 6.3, 4.55, S("03_冲突与待确认.jpg"))

# ============================================================
# P9 一句话调整与空闲查询
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 03 使用", [("「把会议推迟到明天15:00」——", WHITE, True, None), ("说人话就能改", GOLD, True, None)], 9)
rect(s, 0.85, 2.25, 6.0, 3.9, CARD, LINE, radius=0.06)
text(s, 1.1, 2.5, 5.5, 0.3, "调整指令", 12, CYAN, True)
for i,t in enumerate(["把会议推迟到明天15:00","把作业顺延一天","完成阅读报告"]):
    rect(s,1.1,3.0+i*0.72,5.5,0.6,RGBColor(0x0D,0x28,0x4A),None,radius=0.08)
    text(s,1.35,3.16+i*0.72,5.0,0.3,"›  "+t,13,TEXT)
text(s, 1.1, 5.35, 5.5, 0.55, "同名事项可按类型、日期、时间选择其中一条应用。", 12, MUTED)
rect(s, 7.2, 2.25, 5.3, 3.9, CARD, LINE, radius=0.06)
text(s, 7.45, 2.5, 4.8, 0.3, "空闲查询（只答不改）", 12, CYAN, True)
for i,t in enumerate(["明天下午有空吗？","明天有几小时休息？","后天能安排两小时吗？"]):
    text(s,7.45,3.05+i*0.6,4.8,0.35,"· "+t,13,TEXT)
line(s, 7.45, 5.0, 12.2, 5.02, LINE, 1)
text(s, 7.45, 5.15, 4.8, 0.8, "回答总空档与最长连续空档，遵守工作时段与最小休息间隙。", 12, TEXT, spacing=1.2)

# ============================================================
# P10 任务流程画布
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 03 使用", [("A、B 都做完才能开始 C？", WHITE, True, None), ("画出来", GOLD, True, None)], 10)
bullet(s, 0.85, 2.25, 5.0, "①", "拖拽编排", "拖到卡片侧边插入前后：A→B 中插入 C 得到 A→C→B；拖到连线上替换该边。")
bullet(s, 0.85, 3.55, 5.0, "②", "多前置汇聚", "A、B 都连到 C，表示全部前置完成后才开始 C。")
bullet(s, 0.85, 4.85, 5.0, "③", "可靠可撤销", "防自依赖、重复边与循环；「从流程移除」不删待办，撤销一并恢复关系与位置。")
browser_frame(s, 6.2, 2.15, 6.3, 4.55, S("04_任务流程画布.jpg"))

# ============================================================
# P11 自动照看
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 03 使用", [("你不用记，", WHITE, True, None), ("时序替你记着", GOLD, True, None)], 11)
items = [
    ("日程提醒", "默认提前 10 分钟（1–120 可调）；后台标签页改用系统通知或标题前缀，不抢焦点。"),
    ("晨间摘要", "每天首次打开一条：今天几项安排、最早时刻、到期倒计时、今天截止的待办数。"),
    ("未来倒计时", "关联日程随改期更新，也可独立新建；生日周年可勾选每年重复。"),
    ("重复日程", "「每周三10点例会」生成未来 8 次独立安排，单次改期标注「已改期 · 原系列」。"),
]
for i,(t,d) in enumerate(items):
    x = 0.85 + (i%2)*6.05; y = 2.25 + (i//2)*2.15
    rect(s, x, y, 5.7, 1.9, CARD, LINE, radius=0.07)
    text(s, x+0.25, y+0.22, 5.2, 0.4, f"0{i+1}  {t}", 16, GOLD, True)
    text(s, x+0.25, y+0.78, 5.2, 0.95, d, 12.5, TEXT, spacing=1.22)

# ============================================================
# P12 周回顾与时间洞察
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 04 复盘", [("这周时间花在哪了？", WHITE, True, None), ("页面底部就有答案", GOLD, True, None)], 12)
bullet(s, 0.85, 2.25, 5.0, "①", "周回顾", "完成待办数与按时情况、逾期未完成、每天日程占用、冲突组、倒计时天数。")
bullet(s, 0.85, 3.55, 5.0, "②", "时间洞察", "周 / 月两档：时间分配（按名称归组）、忙碌度趋势、完成情况。")
bullet(s, 0.85, 4.85, 5.0, "③", "诚实统计", "样本 ≥3 才给按时率；数据不足直说，不画空图。")
browser_frame(s, 6.2, 2.15, 6.3, 4.55, S("05_时间洞察.jpg"))

# ============================================================
# P13 数据安全与操作细节
# ============================================================
s = prs.slides.add_slide(BLANK); bg_tech(s)
header(s, "核心功能 · 底座", [("断网能用，换机能迁，", WHITE, True, None), ("手滑能回滚", GOLD, True, None)], 13)
bullet(s, 0.85, 2.25, 5.0, "①", "本地存储", "自动写入「数据/当前数据.json」，历史版本自动备份，可随时恢复。")
bullet(s, 0.85, 3.55, 5.0, "②", "跨设备迁移", "单文件 JSON 带内容哈希自检；四路预览，冲突三选一，导入前版本可回滚。")
bullet(s, 0.85, 4.85, 5.0, "③", "操作细节", "ICS 与系统日历互通；20 步撤销、⌘K 查找、`/` 聚焦录入、拖拽换天。")
browser_frame(s, 6.2, 2.15, 6.3, 4.55, S("07_备份与迁移.jpg"))

# ============================================================
# P14 技术亮点
# ============================================================
s = prs.slides.add_slide(BLANK); bg_solid(s, BG); bg_tech(s)
rect(s, 0, 0, 13.333, 7.5, BG)  # 保证对比
bg_tech(s)
header(s, "技术亮点", [("不依赖云端，", WHITE, True, None), ("本地规则也能又准又可解释", GOLD, True, None)], 14)
# 左侧大数字
rect(s, 0.85, 2.2, 3.6, 3.9, CARD, LINE, radius=0.08)
text(s, 1.15, 2.6, 3.0, 1.1, "100%", 58, GOLD, True)
text(s, 1.15, 3.85, 3.0, 0.4, "本地执行", 17, WHITE, True)
text(s, 1.15, 4.45, 3.0, 1.4, "纯前端 + 本机回环服务\nOCR 本地运行，截图不上云\n零 API 成本", 12.5, TEXT, spacing=1.35)
# 右侧对比表（原生表格）
rows, cols = 5, 3
tbl = s.shapes.add_table(rows, cols, Inches(4.85), Inches(2.2), Inches(7.65), Inches(3.9)).table
tbl.columns[0].width = Inches(1.7); tbl.columns[1].width = Inches(2.95); tbl.columns[2].width = Inches(3.0)
data = [["维度","本地规则引擎","云端大模型"],
        ["隐私","数据不出本机","内容需上传"],
        ["成本","零 API 费用","按调用计费"],
        ["可用性","离线可跑","依赖网络"],
        ["可解释","每条提示可追溯规则","结果难复核"]]
for i in range(rows):
    for j in range(cols):
        cell = tbl.cell(i,j)
        cell.fill.solid(); cell.fill.fore_color.rgb = CARD2 if i%2==0 else CARD
        cell.text = ""
        p = cell.text_frame.paragraphs[0]
        r = p.add_run(); r.text = data[i][j]
        set_font(r, 13 if i else 14, GOLD if (i==0 or j==0) else TEXT, i==0 or j==0)
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
text(s, 4.85, 6.3, 7.65, 0.4, "中文时间归一化引擎 + 日期回归测试 + 模块版本号（SHA-256）防缓存旧代码。", 12, MUTED)

# ============================================================
# P15 快速上手
# ============================================================
s = prs.slides.add_slide(BLANK); bg_solid(s, BG)
pic(s, cover, 0, 4.6, 13.333, 2.9)
rect(s, 0, 0, 13.333, 4.65, BG)
text(s, 0.8, 0.5, 4, 0.35, "快速上手", 13, GOLD, True)
rich(s, 0.8, 1.0, 11.8, 0.8, [("双击一下，", WHITE, True, None), ("就能开始用", GOLD, True, None)], 32)
for i,(n,t,d) in enumerate([("01","双击启动","启动时序.command，自动打开浏览器"),
                            ("02","写下第一件事","按 / 聚焦录入框，写一句话或贴截图"),
                            ("03","核对并确认","待确认区处理冲突，日程与待办各归其位")]):
    x=0.85+i*4.15
    rect(s,x,2.25,3.85,2.0,CARD,LINE,radius=0.08)
    text(s,x+0.22,2.5,3.4,0.6,n,30,GOLD,True)
    text(s,x+0.22,3.22,3.4,0.4,t,16,WHITE,True)
    text(s,x+0.22,3.68,3.4,0.45,d,11.5,TEXT)
text(s, 0.85, 6.45, 11.5, 0.35, "现场演示动线：录一句话 → 贴课表截图 → 制造一次冲突 → 一句话改期 → 打开周回顾", 12, CYAN, True)
text(s, 11.7, 7.05, 1.0, 0.3, "15 / 17", 10, MUTED, align=PP_ALIGN.RIGHT)

# ============================================================
# P16 价值回收
# ============================================================
s = prs.slides.add_slide(BLANK)
pic(s, pain, 0, 0, 13.333, 7.5)
rect(s, 0, 0, 7.9, 7.5, BG)
for i in range(14):
    a=int(16*(1-i/14)); rect(s,7.3+i*0.18,0,0.18,7.5,RGBColor(3+a,14+a,35+a))
text(s, 0.8, 0.5, 4, 0.35, "价值回收", 13, GOLD, True)
rich(s, 0.8, 1.0, 7.0, 1.3, [("调课通知来了，", WHITE, True, None), ("30 秒改完整张表", GOLD, True, None)], 30)
line(s, 0.8, 2.35, 3.6, 2.38, GOLD, 2)
rich(s, 0.85, 2.75, 6.8, 0.9, [("30", MUTED, True, 52), (" 分钟  →  ", WHITE, True, 24), ("30", GOLD, True, 52), (" 秒", WHITE, True, 24)], 24)
text(s, 0.85, 3.75, 6.8, 0.35, "粘贴调课截图 → 差异清单只勾选受影响的两节课 → 应用", 13, TEXT)
bullet(s, 0.85, 4.35, 6.6, "01", "对学生", "不再手动比对课表，冲突当场可见。")
bullet(s, 0.85, 5.4, 6.6, "02", "对班委与导师", "通知转发即生效，不再沉在群里。")
bullet(s, 0.85, 6.45, 6.6, "03", "对复盘者", "周回顾回答「时间花在哪、按时率多少」。")
text(s, 11.7, 7.05, 1.0, 0.3, "16 / 17", 10, MUTED, align=PP_ALIGN.RIGHT)

# ============================================================
# P17 结尾
# ============================================================
s = prs.slides.add_slide(BLANK)
pic(s, close, 0, 0, 13.333, 7.5)
rect(s, 0, 0, 8.2, 7.5, BG)
for i in range(14):
    a=int(18*(1-i/14)); rect(s,7.6+i*0.18,0,0.18,7.5,RGBColor(3+a,14+a,35+a))
text(s, 0.95, 1.15, 7.0, 1.0, "时序", 72, GOLD, True)
line(s, 0.95, 2.45, 4.2, 2.48, GOLD, 2.5)
text(s, 0.95, 2.85, 7.2, 1.6, "你的课表，\n还散落在多少个群里？", 32, WHITE, True, spacing=1.35)
text(s, 0.95, 5.0, 7.2, 1.0, "让时序替你排好、盯住、复盘。", 24, GOLD, True)
text(s, 0.95, 6.7, 7.0, 0.35, "个人日程工作台  ·  数据留在你自己的电脑里", 12, MUTED)

prs.save(OUT)
print("saved:", OUT, "slides:", len(prs.slides))
