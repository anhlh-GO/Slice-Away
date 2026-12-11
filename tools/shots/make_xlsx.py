"""Build an .xlsx of every level with the screenshots embedded (original / new / IDE).

    python tools/shots/make_xlsx.py [--shots <dir with sheet.csv + old/ new/ ide/>] [--out export/levels_sheet.xlsx]

Without --shots it downloads sheet.csv and the images from the live site (GitHub Pages) into export/shots_cache
(only images whose ?v= hash changed are fetched again).
"""
import csv, io, os, sys, json, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image as PImage
from openpyxl import Workbook
from openpyxl.drawing.image import Image as XImage
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.drawing.spreadsheet_drawing import TwoCellAnchor, AnchorMarker
EMU = 9525

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), '..', '..'))
SITE = 'https://anhlh-go.github.io/Slice-Away/'
arg = lambda k, d=None: sys.argv[sys.argv.index('--' + k) + 1] if '--' + k in sys.argv else d
SHOTS = arg('shots')
OUT = os.path.abspath(arg('out', os.path.join(ROOT, 'export', 'levels_sheet.xlsx')))
CACHE = os.path.join(ROOT, 'export', 'shots_cache')
TW, TH = 148, 320                       # thumbnail size in the sheet (px)

def get(url):
    with urllib.request.urlopen(url, timeout=60) as r: return r.read()

# ---------- rows + images
if SHOTS:
    rows = list(csv.reader(open(os.path.join(SHOTS, 'sheet.csv'), encoding='utf-8')))
    local = lambda url: os.path.join(SHOTS, url.split('/shots/')[1].split('?')[0]) if url else None
else:
    os.makedirs(CACHE, exist_ok=True)
    rows = list(csv.reader(io.StringIO(get(SITE + 'shots/sheet.csv').decode('utf-8'))))
    seen = json.load(open(os.path.join(CACHE, 'versions.json'))) if os.path.exists(os.path.join(CACHE, 'versions.json')) else {}
    def local(url):
        if not url: return None
        rel = url.split('/shots/')[1].split('?')[0]; return os.path.join(CACHE, rel)
    jobs = []
    for r in rows[1:]:
        for url in r[9:12]:
            if not url: continue
            rel = url.split('/shots/')[1]; f, v = rel.split('?')
            if seen.get(f) != v or not os.path.exists(os.path.join(CACHE, f)): jobs.append((url, f, v))
    def fetch(j):
        url, f, v = j
        p = os.path.join(CACHE, f); os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, 'wb').write(get(url)); return f, v
    print(len(jobs), 'images to download')
    with ThreadPoolExecutor(8) as ex:
        for f, v in ex.map(fetch, jobs): seen[f] = v
    json.dump(seen, open(os.path.join(CACHE, 'versions.json'), 'w'))

def thumb(path):
    if not path or not os.path.exists(path): return None
    im = PImage.open(path).convert('RGB').resize((TW, TH), PImage.LANCZOS)
    b = io.BytesIO(); im.save(b, 'JPEG', quality=82); b.seek(0)
    x = XImage(b); x.width, x.height = TW, TH; return x

# ---------- workbook
head = rows[0]
cols = ['Level', 'File', 'Độ khó', 'Move', 'Cơ chế', 'Ảnh gốc', 'Ảnh mới', 'Ảnh IDE', 'Bot gốc', 'Bot mới', 'Bot IDE', 'Bố cục mới', 'Link so sánh']
src = {h: i for i, h in enumerate(head)}
wb = Workbook(); ws = wb.active; ws.title = 'Levels'
F = 'Arial'
thin = Side(style='thin', color='C8CDD8')
ws.append(cols)
for c in ws[1]:
    c.font = Font(name=F, bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='2B3550')
    c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
ws.freeze_panes = 'B2'
widths = {'Level': 7, 'File': 6, 'Độ khó': 10, 'Move': 6, 'Cơ chế': 16, 'Ảnh gốc': 21.5, 'Ảnh mới': 21.5, 'Ảnh IDE': 21.5,
          'Bot gốc': 13, 'Bot mới': 13, 'Bot IDE': 13, 'Bố cục mới': 34, 'Link so sánh': 14}
for i, c in enumerate(cols, 1): ws.column_dimensions[get_column_letter(i)].width = widths[c]
TAGC = {'Hard': 'FCE4D6', 'Super hard': 'F8CBAD'}
img_col = {'Ảnh gốc': 'Link ảnh gốc', 'Ảnh mới': 'Link ảnh mới', 'Ảnh IDE': 'Link ảnh IDE'}
missing = 0
for ri, r in enumerate(rows[1:], 2):
    for ci, c in enumerate(cols, 1):
        cell = ws.cell(ri, ci)
        cell.font = Font(name=F, size=10); cell.alignment = Alignment(vertical='center', wrap_text=True, horizontal='center' if ci in (1, 2, 3, 4) else 'left')
        cell.border = Border(top=thin, bottom=thin, left=thin, right=thin)
        if c in img_col:
            url = r[src[img_col[c]]]
            x = thumb(local(url))
            if x:   # anchored to its own cell (move and size with cells) so filtering/hiding rows keeps images in place
                pad = 4 * EMU
                x.anchor = TwoCellAnchor(editAs='twoCell', _from=AnchorMarker(col=ci - 1, colOff=pad, row=ri - 1, rowOff=pad),
                                         to=AnchorMarker(col=ci - 1, colOff=pad + TW * EMU, row=ri - 1, rowOff=pad + TH * EMU))
                ws.add_image(x)
            elif url: missing += 1
            continue
        if c == 'Link so sánh':
            cell.value = 'Mở level ' + r[0]; cell.hyperlink = r[src[c]]; cell.font = Font(name=F, size=10, color='0563C1', underline='single'); continue
        v = r[src[c]]
        cell.value = int(v) if c in ('Level', 'File', 'Move') and v.isdigit() else v
        if c == 'Độ khó' and v in TAGC: cell.fill = PatternFill('solid', fgColor=TAGC[v])
        if c.startswith('Bot') and v: cell.font = Font(name=F, size=10, color='1E7B34' if v.startswith('Thắng') else 'B3261E')
    ws.row_dimensions[ri].height = TH * 0.75 + 4
ws.auto_filter.ref = f'A1:{get_column_letter(len(cols))}{len(rows)}'

info = wb.create_sheet('Ghi chú')
for line in ['Ảnh chụp level bằng chính game (370×800), chụp tự động khi deploy lên GitHub Pages.',
             'Bot: 1 lần chơi của bot tham lam. "Thắng N nhát" = thắng dùng N nhát; "Thua x%" = hết lượt, phá được x% item.',
             'Bản IDE chỉ có level 1–30.',
             'Bản mới nhất (tự tạo lại mỗi lần push lên main): ' + SITE + 'shots/levels_sheet.xlsx',
             'Xem trực tiếp: ' + SITE + 'compare.html']:
    info.append([line]); info.cell(info.max_row, 1).font = Font(name=F, size=10)
info.column_dimensions['A'].width = 110
os.makedirs(os.path.dirname(OUT), exist_ok=True)
wb.save(OUT)
print('saved', OUT, f'({os.path.getsize(OUT) // 1024} KB), rows {len(rows) - 1}, missing images {missing}')
