# Рисует docs/EXT128_3IC.svg и печатает таблицы пайки. Схема и таблицы строятся из одного списка цепей.
# Номера выводов ПЛИС берутся из byte_ext128.qsf. Со списком проводников платы (UTF-8) сверяет точки подключения:
#   python3 cpld/ext128_v2/draw.py [список.txt]
import os, re, sys
from html import escape
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '../..')
PIN = {n: int(p) for p, n in re.findall(r'PIN_(\d+) -to "([^"]+)"', open(os.path.join(HERE, 'byte_ext128.qsf')).read())}
SRC = open(os.path.join(HERE, 'byte_ext128.v'), encoding='utf-8').read()
OUT = set(re.findall(r'(?:output|inout) +wire (\w+)', SRC))

# сигнал ПЛИС -> имя цепи
NET = dict(clk14='14MHZ', c0='3.5MHZ', n_mreq='/MREQ', n_iorq='/IORQ', n_rd='/RD', n_wr='/WR', n_rfsh='/RFSH', n_res='/RES',
  a0='A0', a1='A1', a14='A14', a15='A15', **{f'd{i}': f'D{i}' for i in range(8)}, **{f'md{i}': f'MD{i}' for i in range(8)}, **{f'va{i}': f'VA{i}' for i in range(7)}, **{f'ra{i}': f'RA{i}' for i in range(7)}, old_blk='OLDBLK', pent='PENT', m128='M128',
  sel20='SEL20', sel47='SEL47', sel24='SEL24', lat_attr='LATTR', lat_pix='LPIX', blk='BLK', n_mwe='/MWE', n_moe='/MOE',
  ma14='SA14', ma15='SA15', ma16='SA16', ma17='SA17', rom14='ROM14',
  rom15='ROM15', n_compat='/COMPAT', bdir='BDIR', bc1='BC1')
D = [f'D{i}' for i in range(8)]; MD = [f'MD{i}' for i in range(8)]; VA = [f'VA{i}' for i in range(7)]; RA = [f'RA{i}' for i in range(7)]
P5, G = '+5В', 'GND'
def pins(*pairs): return {p: n for ps, ns in pairs for p, n in zip(ps, ns)}
CHIPS = {
 'D1': ('ATF1508AS', 'PLCC84, ПЛИС', {**{PIN[k]: v for k, v in NET.items()}, **pins(((3, 13, 26, 38, 43, 53, 66, 78), [P5] * 8),
        ((7, 19, 32, 42, 47, 59, 72, 82), [G] * 8), ((14, 23, 62, 71), ('TDI', 'TMS', 'TCK', 'TDO')))}),
 'D2': ('AS6C4008-55PCN', 'память 512К×8, DIP32', pins(((12, 11, 10, 9, 8, 7, 6), RA), ((5, 27, 26, 23, 25, 4, 28), VA),
        ((3, 31, 2, 30, 1), ('SA14', 'SA15', 'SA16', 'SA17', G)), ((13, 14, 15, 17, 18, 19, 20, 21), MD),
        ((22, 24, 29, 32, 16), (G, '/MOE', '/MWE', P5, G)))),
 'D3': ('AY-3-8912', 'панелька DIP28', pins(((28, 27, 26, 25, 24, 23, 22, 21), D), ((18, 20, 19, 17), ('BDIR', 'BC1', P5, P5)),
        ((15, 16, 3, 6), ('1.75MHZ', '/RES', P5, G)), ((5, 4, 1), ('AYA', 'AYB', 'AYC')))),
}
TAP, LEG, HOLE, JUMP = 'провод, ножку не трогать', 'поднять, провод к ножке', 'поднять, провод в отверстие', 'перемычка на плате'
Z = 'DD42.'
LINKS = [(n, Z + str(p), TAP) for n, p in zip(D, (14, 15, 12, 8, 7, 9, 10, 13))] + [
 ('A0', Z + '30', TAP), ('A1', Z + '31', TAP), ('A14', Z + '4', TAP), ('A15', Z + '5', TAP), ('/MREQ', Z + '19', TAP), ('/IORQ', Z + '20', TAP),
 ('/RD', Z + '21', TAP), ('/WR', Z + '22', TAP), ('/RES', Z + '26', TAP), ('/RFSH', Z + '28', TAP),
 ('14MHZ', 'DD2.2', TAP), ('3.5MHZ', 'DD2.13', TAP), ('1.75MHZ', 'DD2.12', TAP), ('OLDBLK', 'DD26.6', TAP)] + [
 (n, f'DD43.{p}', TAP) for n, p in zip(VA, (5, 7, 6, 12, 11, 10, 13))] + [(MD[i], f'DD{43+i}.14', TAP) for i in range(8)] + [
 ('SEL20', 'DD22.10', HOLE), ('SEL47', 'DD14.11', HOLE), ('SEL24', 'DD23.2', HOLE), ('LPIX', 'DD23.3', HOLE), ('LATTR', 'DD27.11', LEG),
 ('BLK', 'DD26.9', LEG), ('/COMPAT', 'DD29.13', LEG), ('ROM14', 'DD72.27', LEG), ('ROM15', 'DD72.1', LEG)]
LOCAL = [('DD38 выв. 3', 'поднять; ножку соединить с DD3 выв. 14', 'адрес A0 экрана'), ('DD18 выв. 8', 'поднять; в отверстие +5 В', 'отключает DD43–DD50'),
 ('DD15 выв. 8', 'поднять; в отверстие +5 В', 'отключает DD51–DD54, DD57–DD60'), ('DD18 выв. 1', 'поднять; ножку на +5 В', 'DD34, DD35 не выдают старую память'),
 ('DD72', 'поставить 27C512, выв. 1 и 27 отогнуты', 'ПЗУ 128 и ПЗУ «Байта»'), ('DD73', 'снять или оставить', 'не выбирается'),
 ('K4, K5, K6', 'K4–K5 снять, K5–K6 поставить', 'одно ПЗУ на месте DD72')]

def check(path):
    bad = 0
    def test(ok, what):
        nonlocal bad
        if not ok: bad += 1; print('ОШИБКА', what)
    ends = {}
    for c, (_, _, p) in CHIPS.items():
        for n, net in p.items(): ends.setdefault(net, []).append(f'{c}.{n}')
    for net, pin, _ in LINKS: ends.setdefault(net, []).append(pin)
    for net, e in ends.items():
        if net not in ('TDI', 'TMS', 'TCK', 'TDO', 'AYA', 'AYB', 'AYC', 'PENT', 'M128'): test(len(e) > 1, f'цепь {net} никуда не идёт: {e}')
    test(set(PIN) == set(NET), 'порты ПЛИС'); test(len(CHIPS['D1'][2]) == 82, f"выводов ПЛИС {len(CHIPS['D1'][2])}")
    test(len({p for _, p, _ in LINKS}) == len(LINKS), 'точка подключена дважды')
    if path:
        nets = []
        for line in open(path, encoding='utf-8'):
            if 'ПОИСК' in line: continue                   # пояснения в начале списка
            s = set()
            for a, b, tail in re.findall(r'D(\d+)(?:-D(\d+))?((?:\(\d+\))+)', line):
                for c in range(int(a), int(b or a) + 1): s |= {f'DD{c}.{n}' for n in re.findall(r'\d+', tail)}
            if s: nets.append((line, s))
        def find(p): return next((x for x in nets if p in x[1]), None)
        name = {'/IORQ': '/IOREQ', '14MHZ': None, '3.5MHZ': '2', '1.75MHZ': '3', 'OLDBLK': None, 'SEL20': '20', 'SEL47': '47', 'SEL24': '24',
                'LPIX': None, 'LATTR': '24', 'BLK': None, '/COMPAT': '/RES', 'ROM14': None, 'ROM15': None, '/RFSH': None}
        for net, p, _ in LINKS:
            f = find(p)
            if net == 'ROM15': continue                    # DD72 выв. 1 на плате свободен
            test(f, p + ' нет в списке')
            want = name.get(net, net)
            if f and want: test(f[0].startswith(f'[{want}]'), f'{p}: ждали [{want}], а там {f[0][:30]}')
        for a, b in (('DD18.8', 'DD43.15'), ('DD15.8', 'DD57.15'), ('DD18.1', 'DD17.11'), ('DD38.3', 'DD2.11'), ('DD3.14', 'DD10.5'),
                     ('DD23.3', 'DD28.11'), ('DD23.2', 'DD33.1'), ('DD23.2', 'DD21.13'), ('DD22.10', 'DD41.2'), ('DD14.11', 'DD41.14'), ('DD26.6', 'DD26.9')):
            test(find(a) and b in find(a)[1], f'{a} — {b}')
    print(f'проводов {len(LINKS)}, цепей {len(ends)}, ошибок {bad}')
    return bad

o = []
def t(x, y, s, size=18, fill='#17202a', a='start', w='normal'):
    o.append(f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}" text-anchor="{a}" font-weight="{w}">{escape(str(s))}</text>')
def box(x, y, w, h, fill='#fff', c='#17202a', sw=2.4): o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" stroke="{c}" stroke-width="{sw}"/>')
def ln(x1, y1, x2, y2, c='#17202a', w=2): o.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{c}" stroke-width="{w}"/>')
OUTSIDE = {n for n, _, _ in LINKS}
def chip(ref, x, y, left, right, w=250):
    part, what, p = CHIPS[ref]
    col = lambda side: [i for g in side for i in g + [None]][:-1]
    L, R = col(left), col(right); n = max(len(L), len(R)); h = n * 25 + 76
    box(x, y, w, h, '#fbf8e6' if ref == 'D1' else '#eef3f9')
    t(x + w / 2, y + 26, f'{ref}  {part}', 20, a='middle', w='bold'); t(x + w / 2, y + 48, what, 15, '#5b6675', 'middle')
    for side, items in ((0, L), (1, R)):
        for i, pin in enumerate(items):
            if pin is None: continue
            yy = y + 78 + i * 25; net = p[pin]; c = '#0b57c2' if net in OUTSIDE else '#8a8f98' if net in (P5, G) else '#17202a'
            if side: ln(x + w, yy, x + w + 26, yy, c); t(x + w - 8, yy + 6, pin, 16, a='end'); t(x + w + 32, yy + 6, net, 17, c, w='bold')
            else: ln(x - 26, yy, x, yy, c); t(x + 8, yy + 6, pin, 16); t(x - 32, yy + 6, net, 17, c, 'end', 'bold')
    return y + h
W = 2400
t(W / 2, 56, '«Байт» 48К → 128К: плата с ПЛИС, статической памятью и AY-3-8912', 36, a='middle', w='bold')
t(W / 2, 90, 'Собрано в Quartus, логика проверена программно, на железе не проверялась. Одинаковые имена — одна цепь. Синие цепи идут проводами на плату «Байта».', 19, '#5b6675', 'middle')
g = lambda *names: [PIN[n] for n in names]
y1 = chip('D1', 190, 130, [g('clk14', 'c0'), g(*(f'd{i}' for i in range(8))), g('a0', 'a1', 'a14', 'a15'), g('n_mreq', 'n_iorq', 'n_rd', 'n_wr', 'n_rfsh', 'n_res'),
   g(*(f'va{i}' for i in range(7))), g('old_blk', 'pent', 'm128'), [14, 23, 62, 71]], [g(*(f'md{i}' for i in range(8))), g(*(f'ra{i}' for i in range(7))), g('ma14', 'ma15', 'ma16', 'ma17'),
   g('n_moe', 'n_mwe'), g('sel20', 'sel47', 'sel24', 'lat_attr', 'lat_pix', 'blk'), g('rom14', 'rom15', 'n_compat'), g('bdir', 'bc1')], 330)
for i, z in enumerate(('+5 В: 3, 13, 26, 38, 43, 53, 66, 78', 'земля: 7, 19, 32, 42, 47, 59, 72, 82', 'выводы 5 и 31 свободны, не подключать', 'TDI и TMS — через 10 кОм на +5 В, TCK — 10 кОм на землю')):
    t(190, y1 + 28 + i * 24, z, 17, w='bold' if i < 2 else 'normal')
yc = chip('D2', 1180, 130, [[12, 11, 10, 9, 8, 7, 6], [5, 27, 26, 23, 25, 4, 28], [3, 31, 2, 30, 1]], [[13, 14, 15, 17, 18, 19, 20, 21], [24, 29], [22], [32, 16]], 330)
yf = chip('D3', 1180, yc + 60, [[28, 27, 26, 25, 24, 23, 22, 21], [18, 20, 19, 17], [15, 16]], [[5, 4, 1], [3, 6]], 330)
# мелкие детали и разъёмы: цепи берутся из pcb/board.json (его делает pcb/netlist.py), каждая нарисованная деталь с ним сверяется
import json
BJ = os.path.join(HERE, 'pcb/board.json'); PARTS = json.load(open(BJ, encoding='utf-8'))['parts'] if os.path.exists(BJ) else None
drawn, wrong = set('D1 D2 D3'.split()), []
VAL = {'1k': '1 кОм', '10k': '10 кОм', '8k2': '8,2 кОм', '4k7': '4,7 кОм', '33': '33 Ом', '100n': '0,1 мкФ', '10u': '10 мкФ', '47u': '47 мкФ'}
K = '#17202a'
def dot(x, y): o.append(f'<circle cx="{x}" cy="{y}" r="4.5" fill="{K}"/>')
def gnd(x, y): ln(x, y, x, y + 12); [ln(x - w, y + 12 + i * 6, x + w, y + 12 + i * 6) for i, w in enumerate((15, 9, 3))]
def vcc(x, y): ln(x, y, x, y - 14); ln(x - 12, y - 14, x + 12, y - 14, w=3); t(x, y - 20, '+5 В', 16, a='middle')
def part(ref, x, y, a, b, vert=False, L=130):
    """двухвыводная деталь: a — левый или верхний конец (вывод 1), b — правый или нижний"""
    drawn.add(ref)
    if not PARTS: return
    p = PARTS[ref]
    if p['pads'] != {'1': a, '2': b}: wrong.append(f"{ref}: нарисовано {a}–{b}, на плате {p['pads']}")
    m = L / 2; f = lambda u, v: (x + v, y + u) if vert else (x + u, y + v)
    l2 = lambda u1, v1, u2, v2, w=2: ln(*f(u1, v1), *f(u2, v2), w=w)
    if ref[0] == 'R':
        l2(0, 0, m - 27, 0); l2(m + 27, 0, L, 0); q = f(m - 27, -9); box(q[0], q[1], *((18, 54) if vert else (54, 18)))
    else:
        l2(0, 0, m - 5, 0); l2(m + 5, 0, L, 0); l2(m - 5, -18, m - 5, 18, 3); l2(m + 5, -18, m + 5, 18, 3)
        if p['val'] in ('10u', '47u'): t(*f(m - 14, -16 if vert else -8), '+', 20, a='middle')
    if vert: t(x + 24, y + m - 3, ref, 17, w='bold'); t(x + 24, y + m + 17, VAL[p['val']], 15)
    else: t(x + m + (0 if ref[0] == 'R' else 8), y - 26, ref, 17, a='middle', w='bold'); t(x + m, y + (28 if ref[0] == 'R' else 38), VAL[p['val']], 15, a='middle')
def con(ref, x, y, nets, title, dy=30, order=None, w=64):
    """разъём или ряд отверстий; возвращает y каждого вывода"""
    drawn.add(ref); order = order or [str(i + 1) for i in range(len(nets))]
    if PARTS:
        q = PARTS[ref]['pads']
        if any(q.get(n) != v for n, v in zip(order, nets)) or len(q) != sum(v is not None for v in nets): wrong.append(f'{ref}: нарисовано {nets}, на плате {q}')
    box(x, y, w, dy * len(nets) + 10, '#eef7ee'); t(x + w / 2, y - 26, ref, 18, a='middle', w='bold'); t(x + w / 2, y - 8, title, 14, '#5b6675', 'middle')
    ys = [y + 5 + dy * (i + .5) for i in range(len(nets))]
    for n, yy in zip(order, ys): t(x + w / 2, yy + 6, n, 16, a='middle')
    return ys
def frame(x, y, w, h, title): box(x, y, w, h, '#fff', '#8a8f98', 1.6); t(x + 24, y + 34, title, 21, w='bold')
def tag(x, y, s, a='end'): t(x + (-8 if a == 'end' else 8), y + 6, s, 17, '#0b57c2' if s.split()[0] in OUTSIDE else K, a, 'bold')
# таблица проводов
WR = ('14MHZ', 'SEL47', 'LATTR', 'LPIX'); hole = {}
if PARTS:
    for j in ('J1', 'J2', 'J3', 'J4'):
        drawn.add(j)
        for n, v in PARTS[j]['pads'].items(): hole[v.removesuffix('_W')] = f'{j}.{n}'
X = 1800; WW = W - 40 - X; col = {TAP: K, LEG: '#c8102e', HOLE: '#0b57c2'}
rows = len(LINKS); box(X, 130, WW, rows * 25 + 106, '#fff', '#8a8f98', 1.6); t(X + 18, 160, f'Провода на плату «Байта»: {rows}', 21, w='bold')
for q, z in ((18, 'цепь'), (112, 'отв.'), (176, 'куда паять на «Байте»')): t(X + q, 184, z, 14, '#5b6675')
for i, (net, p, how) in enumerate(LINKS):
    yy = 210 + i * 25; a, b = p.split('.'); src = 'Z80 (DD42)' if a == 'DD42' else a
    t(X + 18, yy, net, 17, '#0b57c2', w='bold'); t(X + 112, yy, hole.get(net, ''), 16, '#5b6675'); t(X + 176, yy, f'{src} выв. {b}', 17); t(X + 345, yy, '' if how == TAP else how, 14, col[how])
t(X + 18, 210 + rows * 25 + 4, 'Земля: J1.7, 12, 21; J2.9, 17; J3.2, 4, 6; J4.3, 6', 15, '#5b6675')
Y = max(y1 + 130, yc, yf, 130 + rows * 25 + 106) + 30
# питание
frame(60, Y, W - 100, 270, 'Питание и конденсаторы'); a, b = Y + 100, Y + 220; ys = con('J7', 110, Y + 125, ['+5V', 'GND'], 'питание')
ln(174, ys[0], 230, ys[0]); ln(230, ys[0], 230, a); ln(230, a, 2180, a); ln(174, ys[1], 230, ys[1]); ln(230, ys[1], 230, b); ln(230, b, 2180, b); t(2192, a + 6, '+5 В', 18, w='bold'); t(2192, b + 6, 'GND', 18, w='bold')
for i, (r, z) in enumerate([('C13', 'вся плата')] + [(f'C{i}', 'у D1' if i < 9 else 'у D2' if i == 9 else 'у D3') for i in range(1, 11)]):
    x = 330 + i * 168; part(r, x, a, '+5V', 'GND', True, 120); dot(x, a); dot(x, b); t(x + 24, a + 98, z, 14, '#5b6675')
Y += 300
# тумблеры
frame(60, Y, 780, 400, 'Тумблеры'); ys = con('J5', 500, Y + 150, ['PENT', 'GND', 'PENT', 'M128', 'GND'], 'отверстия', 42)
for r, n, pin, x, yy in (('R1', 'PENT', 84, 270, ys[0]), ('R2', 'M128', 2, 390, ys[3])):
    top = Y + 80; vcc(x, top); part(r, x, top, '+5V', n, True, 90); ln(x, top + 90, x, yy); dot(x, yy); ln(200, yy, 500, yy); tag(200, yy, f'{n} D1.{pin}')
ln(440, ys[0], 440, ys[2]); dot(440, ys[0]); ln(440, ys[2], 500, ys[2])
for yy in (ys[1], ys[4]): ln(500, yy, 478, yy); gnd(478, yy)
for i, z in ((0, '«Байт» / «Пентагон»'), (3, '48К / 128К')):
    ln(564, ys[i], 610, ys[i]); ln(564, ys[i + 1], 610, ys[i + 1]); dot(610, ys[i]); dot(610, ys[i + 1]); ln(610, ys[i + 1], 628, ys[i] + 6, w=3); t(640, ys[i] + 27, z, 15)
ln(564, ys[2], 610, ys[2]); t(618, ys[2] + 6, 'к выв. 19 второй РТ5', 15)
t(84, Y + 384, 'Замкнут = «Байт», 48К. Переключать только при нажатом СБРОС.', 15, '#c8102e')
# JTAG
frame(870, Y, 720, 400, 'Программатор (JTAG)'); order = ['1', '3', '5', '9', '4', '2', '10']; nets = ['TCK', 'TDO', 'TMS', 'TDI', '+5V', 'GND', 'GND']
ys = con('J8', 1400, Y + 130, nets, 'штыри 2×5', 34, order)
for n, pin, yy in (('TCK', 62, ys[0]), ('TDO', 71, ys[1]), ('TMS', 23, ys[2]), ('TDI', 14, ys[3])): ln(1010, yy, 1400, yy); tag(1010, yy, f'{n} D1.{pin}')
top = Y + 75
for r, n, x, yy in (('R4', 'TMS', 1100, ys[2]), ('R3', 'TDI', 1230, ys[3])):
    # на пути вверх провод пересекает TCK и TDO без соединения (точки нет)
    vcc(x, top); part(r, x, top, '+5V', n, True, 66); ln(x, top + 66, x, yy); dot(x, yy)
part('R5', 1050, ys[3] + 22, 'TCK', 'GND', True, 80); ln(1050, ys[0], 1050, ys[3] + 22); dot(1050, ys[0]); gnd(1050, ys[3] + 102)
ln(1400, ys[4], 1340, ys[4]); tag(1340, ys[4], '+5 В')
for yy in ys[5:]: ln(1400, yy, 1360, yy)
ln(1360, ys[5], 1360, ys[6]); dot(1360, ys[6]); gnd(1360, ys[6]); t(1140, Y + 384, 'J8.6, 7, 8 свободны', 15, '#5b6675')
# резисторы в быстрых проводах
frame(1620, Y, 740, 400, 'Резисторы в быстрых проводах')
for i, (n, r, pin) in enumerate(zip(WR, ('R16', 'R17', 'R18', 'R19'), ('clk14', 'sel47', 'lat_attr', 'lat_pix'))):
    yy = Y + 100 + i * 74; tag(1800, yy, f"{n} D1.{PIN[pin]}"); ln(1800, yy, 1860, yy)
    drawn.add(r)
    if PARTS and PARTS[r]['pads'] != {'1': n + '_W', '2': n}: wrong.append(r)
    ln(1860, yy, 1900, yy); box(1900, yy - 9, 54, 18); ln(1954, yy, 2060, yy); t(1927, yy - 18, r, 17, a='middle', w='bold'); t(1927, yy + 28, '33 Ом', 15, a='middle')
    t(2068, yy + 6, f"{hole.get(n, '')} → {dict((q, p) for q, p, _ in LINKS)[n].replace('.', ' выв. ')}", 17)
t(1644, Y + 384, 'Против звона; вместо них можно впаять перемычки.', 15, '#5b6675')
Y += 430
# звук
frame(60, Y, W - 100, 430, 'Звук AY (номиналы предварительные, на слух не проверены)'); t(84, Y + 66, 'На встроенный усилитель «Байта»', 17, '#5b6675'); t(1130, Y + 66, 'Стерео ACB', 17, '#5b6675')
for i, (c, pin) in enumerate((('A', 5), ('B', 4), ('C', 1))):
    yy = Y + 110 + i * 105; tag(210, yy, f'AY{c} D3.{pin}'); ln(210, yy, 420, yy); dot(300, yy); part(f'R{6+i}', 300, yy, 'AY' + c, 'GND', True, 70); gnd(300, yy + 70)
    part(f'R{9+i}', 420, yy, 'AY' + c, 'FX0', False, 200); ln(620, yy, 660, yy); dot(660, yy)
ln(660, Y + 110, 660, Y + 320); ln(660, Y + 215, 760, Y + 215); t(768, Y + 221, 'FX0 → J6.1 → левый вывод R65 «Байта»', 17, w='bold')
ys = con('J6', 1960, Y + 130, ['FX0', 'GND', 'OUTL', 'GND', 'OUTR'], 'отверстия', 44)
for k, (r1, n1, r2, c, mix, out, yy) in enumerate((('R12', 'AYA', 'R13', 'C11', 'MIXL', 'OUTL', Y + 120), ('R14', 'AYB', 'R15', 'C12', 'MIXR', 'OUTR', Y + 285))):
    tag(1240, yy, n1); part(r1, 1240, yy, n1, mix, False, 180); tag(1240, yy + 80, 'AYC'); part(r2, 1240, yy + 80, 'AYC', mix, False, 180)
    ln(1420, yy, 1460, yy); ln(1420, yy + 80, 1460, yy + 80); ln(1460, yy, 1460, yy + 80); m = yy + 40; dot(1460, m); ln(1460, m, 1520, m); part(c, 1520, m, mix, out, False, 150)
    e = ys[2 if k == 0 else 4]; x = 1800 + 40 * k; ln(1670, m, x, m); ln(x, m, x, e); ln(x, e, 1960, e)
ln(1960, ys[0], 1920, ys[0]); tag(1920, ys[0], 'FX0')
for yy in (ys[1], ys[3]): ln(1960, yy, 1930, yy); gnd(1930, yy)
for i, z in ((0, 'на «Байт»'), (1, 'экран'), (2, 'левый'), (3, 'экран'), (4, 'правый')): t(2036, ys[i] + 6, z, 16)
t(1130, Y + 415, 'Звуковые провода — в экране, отдельно от шин. Выводы D3 7–14 (порт) и 2 (TEST) не подключать.', 15, '#5b6675')
Y2 = Y + 460
box(60, Y2, W - 100, 60 + 30 * len(LOCAL), '#fff', '#8a8f98', 1.6); t(84, Y2 + 34, 'Переделки на самой плате «Байта», без проводов к новой плате', 21, w='bold')
for i, (a, b, c) in enumerate(LOCAL): t(84, Y2 + 66 + i * 30, a, 17, w='bold'); t(300, Y2 + 66 + i * 30, b, 17, '#c8102e'); t(900, Y2 + 66 + i * 30, c, 17, '#39434f')
H = Y2 + 100 + 30 * len(LOCAL)
if PARTS:
    miss = set(PARTS) ^ drawn
    print(f'на схеме {len(drawn)} деталей из {len(PARTS)}, расхождений {len(wrong) + len(miss)}', *wrong, *miss)
    if wrong or miss: raise SystemExit(1)
open(os.path.join(ROOT, 'docs/EXT128_3IC.svg'), 'w', encoding='utf-8').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Arial, Helvetica, sans-serif"><rect width="{W}" height="{H}" fill="#fff"/>' + '\n'.join(o) + '</svg>\n')
if '--table' in sys.argv:
    print('| Цепь | Куда | Как |\n|---|---|---|')
    for net, p, how in LINKS: a, b = p.split('.'); print(f"| {net} | {'Z80 (DD42)' if a == 'DD42' else a} выв. {b} | {how} |")
args = [a for a in sys.argv[1:] if not a.startswith('--')]
raise SystemExit(1 if check(args[0] if args else None) else 0)
