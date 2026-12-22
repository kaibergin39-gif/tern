"""Rebuild the accessible SVG with fontTools and Itim-Regular.ttf from Google Fonts.
Run from the root with python3 docs/architecture.py path/to/Itim-Regular.ttf
Export a PNG with inkscape docs/tern-architecture.svg -w 2640 -o docs/tern-architecture.png
"""
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from pathlib import Path
from html import escape
import json
import sys
import math

font = TTFont(sys.argv[1])
cmap = font.getBestCmap()
glyphs = font.getGlyphSet()
unit = font['head'].unitsPerEm
icons = json.loads(Path('ui/icons.js').read_text().split(' = ', 1)[1].strip().rstrip(';'))
out = []
paths = {}
B = '#373738'
W = '#fffefa'
grey = '#e0dedc'
frame = '#aec4d5'
cyan = '#14cef2'
lime = '#d4f33b'
pink = '#ff9274'
gold = '#ffc65a'
yellow = '#ffe632'
purple = '#d2b4e8'
mint = '#95edcd'
blue = '#52728a'

def push(s):
    out.append(s)

def text(x, y, value, size=34, color=W, heavy=0, limit=1000):
    names = [cmap[ord(c)] for c in value]
    width = sum(glyphs[g].width for g in names)
    scale = min(size / unit, limit / width)
    pos = 0
    push(f'<g role="img" aria-label="{escape(value)}" fill="{color}" stroke="{color}" stroke-width="{heavy/scale:.3f}" transform="translate({x-width*scale/2:.2f} {y}) scale({scale:.6f} {-scale:.6f})">')
    for name in names:
        if name not in paths:
            pen = SVGPathPen(glyphs)
            glyphs[name].draw(pen)
            paths[name] = pen.getCommands()
        if paths[name]:
            push(f'<use xlink:href="#g{cmap_id[name]}" x="{pos}"/>')
        pos += glyphs[name].width
    push('</g>')

cmap_id = {name: n for n, name in enumerate(glyphs.keys())}

def box(x,y,w,h,r=28,stroke=frame,fill=B,sw=4,dash=''):
    push(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-dasharray="{dash or "none"}"/>')

def circle(x,y,r,color,fill=B,width=5):
    push(f'<circle cx="{x}" cy="{y}" r="{r}" stroke="{color}" stroke-width="{width}" fill="{fill}"/>')

def line(d, c=W, width=5, dash=''):
    push(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{width}" stroke-dasharray="{dash or "none"}"/>')

def arrow(d,x,y,angle,c=W,sw=5):
    line(d,c,sw,'17 16')
    push(f'<g transform="translate({x} {y}) rotate({angle})">')
    line('M-19 -14 L0 0 L-19 14',c,sw)
    push('</g>')

def icon(k,x,y,s,c,sw=1.6):
    push(f'<g transform="translate({x-s/2} {y-s/2}) scale({s/24})" stroke="{c}" fill="none" stroke-width="{sw}">{icons[k]}</g>')

def number(x,y,n):
    circle(x,y+3,33,'#202021','#202021',0)
    circle(x,y,33,W,W,0)
    text(x,y+15,str(n),48,'#111112',2.8)

def title(x,y,t,maxw):
    text(x,y,t,47,W,1.35,maxw)

def chip(x,y,w,title,color=blue):
    box(x,y,w,58,14,color,color,0)
    text(x+w/2,y+41,title,37,W,1.4,w-38)

def iconlabels(xs,iy,ly,s,items):
    for x,(k,label,c) in zip(xs,items):
        icon(k,x,iy,s,c,1.45)
        text(x,ly,label,31,W,.7)

box(0,0,2200,1280,0,B,B,0)
box(348,56,1817,1186,40,frame,B,4)
for top in (197, 626, 1008):
    box(338,top,20,105,0,B,B,0)
chip(413,26,554,'TERN  /  THE WRITING HARNESS')
box(1830,30,274,53,18,B,B,0)
icon('Lock',1862,55,34,mint,1.9)
text(1984,66,'On this Mac',34,mint,.9)

# A writing request and its three layers.
circle(146,267,79,lime,B,10)
circle(146,267,46,lime,B,10)
circle(146,267,11,lime,lime)
line('M149 264 L249 164',B,36)
line('M146 267 L218 195 223 160 261 122 257 162 297 158 258 197 218 195 M257 162 L214 204',lime,8)
title(167,419,'Writer’s brief',308)
arrow('M247 269 H411',411,269,0)
text(324,239,'intent',33)
box(431,123,448,307,27,frame)
number(439,129,1)
title(661,190,'Context builder',385)
text(655,232,'rules + relevant excerpts',32,grey,0,400)
iconlabels([515,650,791],316,399,91,[('BookOpen','Craft',lime),('Feather','Voice',cyan),('Compass','Direction',gold)])
arrow('M897 267 H1032',1032,267,0)
text(967,234,'prompt',31)

# One model, selected per draft. The editor runs at most once.
circle(1213,278,162,purple,B,4.5)
number(1094,162,2)
push('<g transform="translate(1213 213)">')
for scale in (-1,1):
    push(f'<g transform="scale({scale} 1)">')
    line('M0 -21 Q0 -42 17 -38 Q31 -36 32 -21 Q49 -20 47 -1 Q61 18 42 25 Q39 42 23 39 Q6 45 0 29 Z M31 -21 Q31 -6 21 -4 M3 15 Q21 15 21 29 M42 25 Q43 11 33 8',purple,5)
    push('</g>')
for d,c in [('M-41 -52 Q-2 -87 43 -53 L30 -55 M43 -53 L42 -69',cyan),('M59 -32 Q82 4 54 38 L56 24 M54 38 L70 36',lime),('M38 52 Q-4 82 -45 48 L-45 62 M-45 48 L-29 48',purple),('M-60 26 Q-81 -9 -54 -40 L-70 -38 M-54 -40 L-49 -26',gold)]:
    line(d,c,4.6)
push('</g>')
title(1213,339,'Qwen3',245)
text(1213,383,'local model',35,grey,.1)
arrow('M1382 218 H1597',1597,218,0)
text(1490,188,'first draft',34)
arrow('M1596 334 H1386',1386,334,180,cyan)
text(1491,306,'review prompt',30,cyan,.4)
box(1616,122,479,308,27,gold)
number(1627,130,3)
title(1856,189,'Editorial pass',380)
text(1856,235,'optional second call',33,gold)
iconlabels([1715,1855,1995],316,400,87,[('BookText','Draft',cyan),('ListChecks','Rules',yellow),('PenLine','Edits',pink)])
arrow('M1856 448 V514',1856,514,90,gold)
text(1986,489,'proposed edits',29,gold,.4,212)

# Returned patches are validated before being shown to the writer.
line('M1836 540 Q1856 526 1876 540 L2085 677 Q2102 691 2085 705 L1876 840 Q1856 854 1836 840 L1626 705 Q1609 691 1626 677 Z',gold,5)
number(1682,577,4)
icon('ShieldCheck',1856,618,84,yellow,1.7)
title(1856,708,'Check edits',362)
text(1856,751,'scope + exact match',31,gold,.3,320)
text(1856,788,'or fall back',29,grey,.1,222)
arrow('M1597 692 H902',902,692,180)
text(1167,665,'checked text or original',33,W,.1,378)
arrow('M1160 448 V614 Q1160 628 1141 628 H900',900,628,180,frame,4)
text(1021,600,'review off',30,frame,.4)
box(432,561,447,260,26,pink)
number(441,568,5)
title(660,628,'Writer review',376)
icon('FileCheck2',603,700,92,lime,1.65)
icon('MessageSquareText',712,700,86,cyan,1.5)
text(656,789,'keep, revise or restore',33,grey,.3,399)
arrow('M655 546 V448',655,448,-90,pink)
text(516,503,'approved rule',31,pink,.6,217)
text(516,535,'changes',30,pink,.5,198)
arrow('M411 695 H262',262,695,180,mint)
text(337,664,'keep',32,mint,.5)
number(64,575,6)
icon('FileText',152,660,150,cyan,1.2)
circle(200,704,46,B,B,0)
icon('CircleCheck',200,704,93,lime,1.8)
title(164,798,'Saved draft',310)
text(164,839,'in your project',32,mint)

# The assigned adapter is applied only by an explicit writer decision.
box(932,728,461,123,20,'#a9acad',B,3,'12 12')
icon('Laptop',990,789,80,cyan,1.6)
text(1200,778,'One model at a time',31,W,.8,327)
text(1200,820,'llama.cpp or MLX',30,cyan,.1)
line('M385 904 H2123','#899aa5',3,'9 13')
chip(423,877,481,'OPTIONAL FINE-TUNING')
# The bridge keeps the activation arrow separate from the result path.
path='M1861 962 V927 Q1861 904 1838 904 H1480 Q1458 904 1458 881 V714 C1486 710 1486 674 1458 668 V503 Q1458 482 1437 482 H1343 Q1323 482 1307 464 L1281 438'
line(path,B,20)
arrow(path,1281,438,-132,lime,5)
text(1659,887,'choose per draft',31,lime,.55,344)
icon('LibraryBig',163,1042,143,cyan,1.35)
title(167,1177,'Your writing',316)
arrow('M257 1080 H409',409,1080,0)
text(328,1049,'select',30)
box(430,970,423,223,25,frame)
icon('ClipboardCheck',494,1046,82,lime,1.55)
title(676,1033,'Examples',266)
text(676,1075,'review each pair',30,grey,.1,278)
text(641,1153,'hold out whole works',32,cyan,.4,387)
arrow('M872 1080 H1010',1010,1080,0)
text(941,1049,'approve',30)
box(1030,970,402,223,25,purple)
icon('Layers3',1095,1045,89,purple,1.55)
title(1273,1034,'MLX QLoRA',259)
text(1272,1077,'frozen base',31,grey)
text(1231,1153,'validate checkpoints',32,purple,.55,376)
arrow('M1451 1080 H1602',1602,1080,0)
text(1526,1049,'adapter',30)
box(1621,970,475,223,25,lime)
for xx,colour,letter in [(1687,cyan,'A'),(1746,lime,'B')]:
    box(xx-24,1010,48,67,6,colour,B,3.8)
    text(xx,1059,letter,41,colour,.9)
title(1927,1034,'Blind test',264)
text(1927,1076,'three new briefs',30,grey,.1,262)
text(1859,1153,'check copying + vote',33,lime,.4,425)

head = '''<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" role="img" aria-labelledby="heading desc" width="2200" height="1280" viewBox="0 0 2200 1280" stroke-linecap="round" stroke-linejoin="round">
<title id="heading">Tern • The local AI writing harness</title>
<desc id="desc">The writer's brief, craft rules, personal voice and direction feed Qwen3. An optional second call proposes edits. Tern checks exact spans and limits, then the writer chooses what to save. Approved instruction changes guide future prompts. Separately, reviewed texts train a local MLX adapter. Blind comparison, copying checks and the writer's decision precede selection of a saved version for each draft. Project files only enter prompts when the writer adds text.</desc>
<defs>'''
defs = ''.join(f'<path id="g{cmap_id[n]}" d="{d}"/>' for n,d in paths.items() if d)
Path('docs/tern-architecture.svg').write_text(head+defs+'</defs>\n'+'\n'.join(out)+'</svg>\n')
