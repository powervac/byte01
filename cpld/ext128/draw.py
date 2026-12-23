# Рисует docs/EXT128_CPLD.svg и печатает таблицы пайки. Схема и таблицы строятся из одного списка цепей.
# Номера выводов ПЛИС берутся из byte_ext128.qsf. Со списком проводников платы (UTF-8) сверяет точки подключения:
#   python3 cpld/ext128/draw.py [список.txt]
import os, re, sys
from html import escape
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '../..')
PIN = {n: int(p) for p, n in re.findall(r'PIN_(\d+) -to "([^"]+)"', open(os.path.join(HERE, 'byte_ext128.qsf')).read())}
SRC = open(os.path.join(HERE, 'byte_ext128.v'), encoding='utf-8').read()
OUT = set(re.findall(r'output wire (\w+)', SRC))

# сигнал ПЛИС -> имя цепи
NET = dict(clk14='14MHZ', c0='3.5MHZ', n_mreq='/MREQ', n_iorq='/IORQ', n_rd='/RD', n_wr='/WR', n_rfsh='/RFSH', n_res='/RES',
  a0='A0', a1='A1', a14='A14', a15='A15', **{f'd{i}': f'D{i}' for i in range(6)}, old_blk='OLDBLK', pent='PENT', m128='M128',
  sel20='SEL20', sel47='SEL47', sel24='SEL24', lat_attr='LATTR', lat_pix='LPIX', blk='BLK', row_le='ROWLE', n_mwe='/MWE', n_moe='/MOE',
  ma14='SA14', ma15='SA15', ma16='SA16', ma17='SA17', ma18='SA18', rd_le='RDLE', n_rdoe='/RDOE', n_wroe='/WROE', rom14='ROM14',
  rom15='ROM15', n_compat='/COMPAT', bdir='BDIR', bc1='BC1')
D = [f'D{i}' for i in range(8)]; MD = [f'MD{i}' for i in range(8)]; VA = [f'VA{i}' for i in range(7)]; RA = [f'RA{i}' for i in range(7)]
P5, G = '+5В', 'GND'
def pins(*pairs): return {p: n for ps, ns in pairs for p, n in zip(ps, ns)}
L373D, L373Q = (3, 4, 7, 8, 13, 14, 17, 18), (2, 5, 6, 9, 12, 15, 16, 19)
CHIPS = {
 'D1': ('ATF1504AS', 'PLCC84', {**{PIN[k]: v for k, v in NET.items()}, **pins(((3, 13, 26, 38, 43, 53, 66, 78), [P5] * 8),
        ((7, 19, 32, 42, 47, 59, 72, 82, 1, 2, 84), [G] * 11), ((14, 23, 62, 71), ('TDI', 'TMS', 'TCK', 'TDO')))}),
 'D2': ('AS6C4008-55PCN', 'память 512К×8, DIP32', pins(((12, 11, 10, 9, 8, 7, 6), RA), ((5, 27, 26, 23, 25, 4, 28), VA),
        ((3, 31, 2, 30, 1), ('SA14', 'SA15', 'SA16', 'SA17', 'SA18')), ((13, 14, 15, 17, 18, 19, 20, 21), MD),
        ((22, 24, 29, 32, 16), (G, '/MOE', '/MWE', P5, G)))),
 'D3': ('74AHCT373', 'регистр строки', pins((L373D, VA + [G]), (L373Q, RA), ((11, 1, 20, 10), ('ROWLE', G, P5, G)))),
 'D4': ('74AHCT373', 'регистр чтения', pins((L373D, MD), (L373Q, D), ((11, 1, 20, 10), ('RDLE', '/RDOE', P5, G)))),
 'D5': ('74AHCT244', 'буфер записи', pins(((2, 4, 6, 8, 11, 13, 15, 17), D), ((18, 16, 14, 12, 9, 7, 5, 3), MD),
        ((1, 19, 20, 10), ('/WROE', '/WROE', P5, G)))),
 'D6': ('AY-3-8912', 'панелька DIP28', pins(((28, 27, 26, 25, 24, 23, 22, 21), D), ((18, 20, 19, 17), ('BDIR', 'BC1', P5, P5)),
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
    test(set(PIN) == set(NET), 'порты ПЛИС'); test(len(CHIPS['D1'][2]) == 66 + 0, f"выводов ПЛИС {len(CHIPS['D1'][2])}")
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
y1 = chip('D1', 170, 130, [g('clk14', 'c0'), g('d0', 'd1', 'd2', 'd3', 'd4', 'd5'), g('a0', 'a1', 'a14', 'a15'), g('n_mreq', 'n_iorq', 'n_rd', 'n_wr', 'n_rfsh', 'n_res'),
   g('old_blk', 'pent', 'm128'), [14, 23, 62, 71]], [g('sel20', 'sel47', 'sel24', 'lat_attr', 'lat_pix', 'blk'), g('row_le', 'rd_le', 'n_rdoe', 'n_wroe'), g('n_moe', 'n_mwe'),
   g('ma14', 'ma15', 'ma16', 'ma17', 'ma18'), g('rom14', 'rom15', 'n_compat'), g('bdir', 'bc1')], 290)
t(170, y1 + 28, '+5 В: 3, 13, 26, 38, 43, 53, 66, 78', 17, w='bold'); t(170, y1 + 52, 'земля: 7, 19, 32, 42, 47, 59, 72, 82', 17, w='bold'); t(170, y1 + 76, 'свободные входы 1, 2, 84 — на землю', 17)
t(170, y1 + 100, 'TDI и TMS — через 10 кОм на +5 В, TCK — 10 кОм на землю', 17)
yb = chip('D2', 800, 130, [[12, 11, 10, 9, 8, 7, 6], [5, 27, 26, 23, 25, 4, 28], [3, 31, 2, 30, 1]], [[13, 14, 15, 17, 18, 19, 20, 21], [24, 29], [22], [32, 16]])
yc = chip('D3', 800, yb + 40, [[3, 4, 7, 8, 13, 14, 17, 18], [11, 1]], [[2, 5, 6, 9, 12, 15, 16], [20, 10]])
yd = chip('D4', 1330, 130, [[3, 4, 7, 8, 13, 14, 17, 18], [11, 1]], [[2, 5, 6, 9, 12, 15, 16, 19], [20, 10]])
ye = chip('D5', 1330, yd + 34, [[2, 4, 6, 8, 11, 13, 15, 17], [1, 19]], [[18, 16, 14, 12, 9, 7, 5, 3], [20, 10]])
yf = chip('D6', 1330, ye + 34, [[28, 27, 26, 25, 24, 23, 22, 21], [18, 20, 19, 17], [15, 16]], [[5, 4, 1], [3, 6]])
# таблица проводов
X = 1800; WW = W - 40 - X; col = {TAP: '#17202a', LEG: '#c8102e', HOLE: '#0b57c2'}
rows = len(LINKS); box(X, 130, WW, rows * 25 + 76, '#fff', '#8a8f98', 1.6); t(X + 18, 160, f'Провода на плату «Байта»: {rows}', 21, w='bold')
for i, (net, p, how) in enumerate(LINKS):
    yy = 192 + i * 25; a, b = p.split('.'); src = 'Z80 (DD42)' if a == 'DD42' else a
    t(X + 18, yy, net, 17, '#0b57c2', w='bold'); t(X + 130, yy, f'{src} выв. {b}', 17); t(X + 320, yy, '' if how == TAP else how, 15, col[how])
ytab = 130 + rows * 25 + 76
# звук и тумблеры
Y = max(y1 + 130, yc, yf) + 40
box(60, Y, 830, 330, '#fff', '#8a8f98', 1.6); t(84, Y + 34, 'Звук AY (номиналы предварительные, на слух не проверены)', 21, w='bold')
for i, s in enumerate(('AYA, AYB, AYC — каждый через 1 кОм на землю.', 'Встроенный усилитель: AYA, AYB, AYC — каждый через 8,2 кОм в цепь FX0',
    '(левый вывод R65 на плате «Байта»), как заводской ВИ53 через R46–R48.', 'Стерео ACB, отдельный разъём:', '    левый:  AYA через 4,7 кОм, AYC через 10 кОм, общий конденсатор 10 мкФ',
    '    правый: AYB через 4,7 кОм, AYC через 10 кОм, общий конденсатор 10 мкФ', 'Звуковые провода — в экране, отдельно от шин.', 'Выводы D6 7–14 (порт) и 2 (TEST) не подключать.')):
    t(84, Y + 70 + i * 30, s, 17)
box(920, Y, 830, 330, '#fff', '#8a8f98', 1.6); t(944, Y + 34, 'Тумблеры и питание', 21, w='bold')
for i, s in enumerate(('PENT: 1 кОм на +5 В; тумблер на землю = «Байт», разомкнут = «Пентагон».', '    Кадр «Пентагона» даёт вторая РТ5 у DD11, как в docs/PENTAGON_CPLD.png;',
    '    её выв. 19 соединить с цепью PENT.', 'M128: 1 кОм на +5 В; тумблер на землю = 48К, разомкнут = 128К.', 'Переключать только при нажатом СБРОС.',
    '0,1 мкФ у каждой микросхемы и у каждого вывода +5 В ПЛИС, 47 мкФ на плату.', 'Рядом с проводами 14 МГц, 3,5 МГц, SEL47, LATTR, LPIX — провод земли.', 'В 14MHZ, SEL47, LATTR, LPIX — по 33 Ом на плате (или перемычки). Провода короче.')):
    t(944, Y + 70 + i * 30, s, 17, '#c8102e' if 'СБРОС' in s else '#17202a')
Y2 = max(Y + 360, ytab + 30)
box(60, Y2, W - 100, 60 + 30 * len(LOCAL), '#fff', '#8a8f98', 1.6); t(84, Y2 + 34, 'Переделки на самой плате «Байта», без проводов к новой плате', 21, w='bold')
for i, (a, b, c) in enumerate(LOCAL): t(84, Y2 + 66 + i * 30, a, 17, w='bold'); t(300, Y2 + 66 + i * 30, b, 17, '#c8102e'); t(900, Y2 + 66 + i * 30, c, 17, '#39434f')
H = Y2 + 100 + 30 * len(LOCAL)
open(os.path.join(ROOT, 'docs/EXT128_CPLD.svg'), 'w', encoding='utf-8').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Arial, Helvetica, sans-serif"><rect width="{W}" height="{H}" fill="#fff"/>' + '\n'.join(o) + '</svg>\n')
if '--table' in sys.argv:
    print('| Цепь | Куда | Как |\n|---|---|---|')
    for net, p, how in LINKS: a, b = p.split('.'); print(f"| {net} | {'Z80 (DD42)' if a == 'DD42' else a} выв. {b} | {how} |")
args = [a for a in sys.argv[1:] if not a.startswith('--')]
raise SystemExit(1 if check(args[0] if args else None) else 0)
