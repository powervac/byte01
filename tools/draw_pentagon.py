# Рисует docs/PENTAGON_CPLD.svg: полная схема доработки «Байта» до «Пентагона» на ПЛИС.
# Номера выводов ПЛИС берутся из cpld/byte_nowait.qsf, поэтому схема не расходится с прошивкой.
# Если дать файл со списком проводников платы (UTF-8), каждая точка подключения сверяется с ним:
#   python3 tools/draw_pentagon.py [список.txt]
import os, re, sys
from html import escape

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
PIN = {n: int(p) for p, n in re.findall(r'PIN_(\d+) -to "([^"]+)"', open(os.path.join(ROOT, 'cpld/byte_nowait.qsf')).read())}

TAP, LIFT, HOLE = '#17202a', '#c8102e', '#0b57c2'   # провод / поднятая ножка / отверстие
# (микросхема, что это, [(вывод, порт ПЛИС, сигнал, вид)])
LEFT = [
 ('DD2', 'генератор', [('DD2.2', 'clk14', '14 МГц', TAP)]),
 ('DD42', 'Z80', [('DD42.6', 'cpuclk', 'CLK', TAP), ('DD42.19', 'n_mreq', '/MREQ', TAP), ('DD42.21', 'n_rd', '/RD', TAP), ('DD42.28', 'n_rfsh', '/RFSH', TAP)]),
 ('DD19', 'выбор памяти', [('DD19.10', 'n_vsel', 'видеопамять выбрана', TAP)]),
 ('DD14', 'строка / столбец', [('DD14.11', 'row47', 'цепь «47»', TAP)]),
 ('DD18', 'старые /RAS0, /CAS0', [('DD18.11', 'old_ras', 'старый /RAS0', LIFT), ('DD18.8', 'old_cas', 'старый /CAS0', LIFT)]),
 ('DD17', 'старый /WE0', [('DD17.3', 'old_we', 'старый /WE0', LIFT)]),
 ('DD22', 'видеоконтроллер', [('DD22.10', 'old_20', 'старая цепь «20»', LIFT)]),
 ('DD23', 'видеоконтроллер', [('DD23.2', 'old_24', 'старая цепь «24»', LIFT), ('DD23.3', 'old_n24', 'старая «24» инв.', LIFT)]),
 ('DD26', 'торможение', [('DD26.6', 'old_blk', 'старая блокировка', TAP)]),
 ('DD43–DD50', 'выходы памяти', [(f'DD{43+i}.14', f'md[{i}]', f'MD{i}', TAP) for i in range(8)]),
]
# у «отверстий» третьим идёт место пайки, а подписаны выводы, куда сигнал придёт по дорожке
RIGHT = [
 ('DD43–DD50', 'видеопамять', [('DD43-DD50.4', 'ras0', '/RAS0', HOLE, 'DD18.11'), ('DD43-DD50.15', 'cas0', '/CAS0', HOLE, 'DD18.8'), ('DD43-DD50.3', 'we0', '/WE0', HOLE, 'DD17.3')]),
 ('DD38–DD41', 'адрес: видео / Z80', [('DD38.2', 'sel20', 'цепь «20»', HOLE, 'DD22.10')]),
 ('DD33, DD21', 'адрес: точки / цвет', [('DD33.1', 'sel24', 'цепь «24»', HOLE, 'DD23.2')]),
 ('DD28', 'регистр точек', [('DD28.11', 'lat_pix', 'строб точек', HOLE, 'DD23.3')]),
 ('DD27', 'регистр цвета', [('DD27.11', 'lat_attr', 'строб цвета', LIFT, '')]),
 ('DD26', 'торможение Z80', [('DD26.9', 'blk', '1 = не тормозить', LIFT, '')]),
 ('DD34', 'данные в Z80', [(f'DD34.{p}', f'q[{i}]', f'бит {i}', LIFT, '') for i, p in enumerate((3, 6, 10, 13))]),
 ('DD35', 'данные в Z80', [(f'DD35.{p}', f'q[{i+4}]', f'бит {i+4}', LIFT, '') for i, p in enumerate((3, 6, 10, 13))]),
]
SHOW = {'DD43-DD50.4': 'выв. 4', 'DD43-DD50.15': 'выв. 15', 'DD43-DD50.3': 'выв. 3', 'DD38.2': 'выв. 2', 'DD33.1': '33.1 и 21.13'}

def check(path):
    nets = []
    for line in open(path, encoding='utf-8'):
        pins = set()
        for chip, tail in re.findall(r'(D\d+(?:-D\d+)?)((?:\(\d+\))+)', line):
            pins |= {f'{chip}.{n}' for n in re.findall(r'\d+', tail)}
        if pins: nets.append(pins)
    key = lambda s: s.replace('DD', 'D')
    net = lambda s: next((n for n in nets if key(s) in n), None)
    bad = 0
    def same(a, b):
        nonlocal bad
        ok = net(a) is not None and key(b) in net(a)
        bad += not ok
        print(('ok   ' if ok else 'НЕТ  ') + a + ' — ' + b)
    for _, _, rows in RIGHT:
        for r in rows:
            if r[4]: same(r[4], r[0])
    same('DD23.2', 'DD21.13'); same('DD23.2', 'DD27.11'); same('DD26.6', 'DD26.9')
    for i, b in enumerate(['DD34.3', 'DD34.6', 'DD34.10', 'DD34.13', 'DD35.3', 'DD35.6', 'DD35.10', 'DD35.13']): same(f'DD{43+i}.14', b)
    for a in ['DD2.2', 'DD42.6', 'DD42.19', 'DD42.21', 'DD42.28', 'DD19.10', 'DD14.11']:
        bad += net(a) is None; print(('ok   ' if net(a) else 'НЕТ  ') + a)
    same('DD11.20', 'DD11.21'); same('DD11.18', 'DD11.19')
    used = [r[1] for side in (LEFT, RIGHT) for _, _, rows in side for r in rows] + ['mode']
    if sorted(used) != sorted(PIN): bad += 1; print('НЕТ  порты:', set(PIN) ^ set(used))
    print('ошибок:', bad)
    return bad

o = []
def t(x, y, s, size=19, fill='#17202a', anchor='start', weight='normal'):
    o.append(f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}" text-anchor="{anchor}" font-weight="{weight}">{escape(str(s))}</text>')
def line(*p, c='#17202a', w=2.2, dash=''):
    o.append(f'<polyline points="{" ".join(f"{a},{b}" for a, b in p)}" fill="none" stroke="{c}" stroke-width="{w}"' + (f' stroke-dasharray="{dash}"' if dash else '') + '/>')
def box(x, y, w, h, fill='#fff', c='#17202a', sw=2.4):
    o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" stroke="{c}" stroke-width="{sw}"/>')
def dot(x, y, c='#17202a', r=5): o.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{c}"/>')
def ring(x, y, c): o.append(f'<circle cx="{x}" cy="{y}" r="7" fill="#fff" stroke="{c}" stroke-width="2.6"/>')
def gnd(x, y):
    line((x, y), (x, y + 14)); 
    for i, h in enumerate((18, 11, 4)): line((x - h, y + 14 + i * 7), (x + h, y + 14 + i * 7))
def res(x, y, name):               # резистор вверх на +5 В
    line((x, y), (x, y - 22)); box(x - 9, y - 66, 18, 44); line((x, y - 66), (x, y - 84)); t(x, y - 92, '+5 В', 17, anchor='middle'); t(x + 18, y - 38, name, 17)

W, H = 2400, 2330
STEP, GAP = 44, 34
CX, CW = 900, 600
t(W / 2, 62, '«Байт» → «Пентагон»: схема доработки на ПЛИС ATF1504AS', 38, anchor='middle', weight='bold')
t(W / 2, 98, 'Проект: логика проверена программно, на плате не собиралось. Нумерация — по заводской схеме «Байта»', 20, '#5b6675', 'middle')
TOP = 150
def side(groups, left):
    y = TOP
    for name, what, rows in groups:
        h = len(rows) * STEP + 34
        x = 60 if left else W - 360
        box(x, y, 300, h, '#eef3f9')
        t(x + 14, y + 25, name, 20, weight='bold'); t(x + 286, y + 25, what, 16, '#5b6675', 'end')
        for i, r in enumerate(rows):
            pin, port, sig, c = r[:4]
            wy = y + 34 + i * STEP + 20
            label = SHOW.get(pin) or (pin.replace('DD', '').join(('DD', '')) if name.startswith('DD43') else 'выв. ' + pin.split('.')[1])
            if left:
                t(x + 286, wy + 6, label, 18, anchor='end')
                line((360, wy), (CX, wy), c=c)
                if c == LIFT: ring(384, wy, c)
                t(630, wy - 7, sig, 17, c, 'middle')
                t(CX + 12, wy + 7, PIN[port], 20, weight='bold'); t(CX + 52, wy + 6, port, 16, '#5b6675')
                dot(CX, wy, c)
            else:
                t(x + 14, wy + 6, label, 18)
                line((CX + CW, wy), (x, wy), c=c)
                t(CX + CW - 12, wy + 7, PIN[port], 20, anchor='end', weight='bold'); t(CX + CW - 52, wy + 6, port, 16, '#5b6675', 'end')
                dot(CX + CW, wy, c)
                if c == LIFT: ring(x - 24, wy, c); t(1770, wy - 7, sig, 17, c, 'middle')
                else:
                    o.append(f'<rect x="1640" y="{wy-15}" width="190" height="30" rx="15" fill="#fff" stroke="{c}" stroke-width="2"/>')
                    t(1735, wy + 6, 'отв. ' + r[4].replace('.', ' выв. '), 17, c, 'middle'); t(1935, wy - 7, sig, 17, c, 'middle')
        y += h + GAP
    return y - GAP
yl, yr = side(LEFT, True), side(RIGHT, False)
bottom = max(yl, yr) + 80
o.insert(0, f'<rect x="{CX}" y="{TOP-14}" width="{CW}" height="{bottom-TOP+14}" fill="#fbf8e6" stroke="#17202a" stroke-width="3.4"/>')
m = CX + CW / 2
t(m, TOP + 26, 'DD1П  ATF1504AS', 28, anchor='middle', weight='bold'); t(m, TOP + 52, 'PLCC84, прошивка cpld/byte_nowait.v', 16, '#5b6675', 'middle')
def func(y, h, title, *lines):
    box(m - 150, y, 300, h, '#fff', '#8a8f98', 1.6); t(m, y + 25, title, 18, anchor='middle', weight='bold')
    for i, s in enumerate(lines): t(m, y + 50 + i * 22, s, 16, '#39434f', 'middle')
func(250, 126, 'Фазы памяти', 'CLK, сдвинутый по 14 МГц:', 'один цикл памяти', 'на каждый такт Z80')
func(420, 148, 'Арбитр', 'Z80 просит память —', 'следующий цикл его,', 'остальные — экрану', '(точки и цвет по очереди)')
func(612, 148, 'Новые сигналы', '/RAS0, /CAS0, /WE0,', 'выбор адреса,', 'стробы точек и цвета,', 'блокировка снята')
func(804, 126, 'Переключатель режима', '«Байт»: старые сигналы', 'проходят насквозь,', '«Пентагон»: новые')
func(974, 126, 'Защёлка чтения', 'держит байт MD0–MD7', 'для Z80, пока память', 'уже читает экран')
for a, b in ((376, 420), (568, 612), (760, 804)):
    line((m, a), (m, b - 4), c='#8a8f98', w=2); o.append(f'<path d="M{m-7} {b-12} L{m} {b-1} L{m+7} {b-12}" fill="none" stroke="#8a8f98" stroke-width="2"/>')

# --- тумблер и кадровая РТ5: отдельный ряд под ПЛИС
my = bottom - 30                      # вывод 11
B = bottom + 60
box(60, B, 1440, 560, '#fff', '#8a8f98', 1.6)
t(84, B + 36, 'Тумблер и кадровая РТ5: 320 строк, 71680 тактов вместо 312 строк, 69888', 22, weight='bold')
def prom(x, title, l1, l2, pinc):
    y = B + 84
    box(x, y, 320, 250, '#eef3f9'); t(x + 160, y + 34, title, 22, anchor='middle', weight='bold'); t(x + 160, y + 60, l1, 17, '#39434f', 'middle'); t(x + 160, y + 82, l2, 16, '#5b6675', 'middle')
    for i, (a, b) in enumerate((('1–8, 23', 'адрес A0–A8'), ('9–11, 13–17', 'данные D0–D7'), ('18 / 24', 'лог. 1 / +5 В'), ('12, 20, 21', 'земля'))):
        t(x + 16, y + 118 + i * 25, 'выв. ' + a, 17); t(x + 304, y + 118 + i * 25, b, 17, '#5b6675', 'end')
    t(x + 160, y + 236, 'выв. 19 — поднять', 18, LIFT, 'middle', 'bold')
    return x + 160, y + 250
ax, ay = prom(110, 'DD11', 'КР556РТ5, заводская', 'остаётся на плате', LIFT)
bx, by = prom(640, 'DD11П', 'КР556РТ5, новая', 'DD11_RT5_pentagon.rom', LIFT)
for i in range(4):
    yy = B + 84 + 112 + i * 25; line((430, yy), (640, yy), c='#8a8f98', w=2)
t(535, B + 168, 'припаять поверх DD11,', 16, '#39434f', 'middle'); t(535, B + 187, 'вывод к выводу', 16, '#39434f', 'middle')
ny = B + 420                           # общий уровень цепей выбора
sx = 535; sy = B + 480
ring(ax, ay + 8, LIFT); ring(bx, by + 8, LIFT)
line((ax, ay + 15), (ax, ny), (sx - 60, ny), (sx - 60, sy - 30), c=LIFT); line((bx, by + 15), (bx, ny), c=LIFT)
line((bx, ny), (sx + 60, ny), (sx + 60, sy - 30)); dot(bx, ny)
for x in (sx - 60, sx + 60): o.append(f'<circle cx="{x}" cy="{sy-24}" r="6" fill="#fff" stroke="#17202a" stroke-width="2.4"/>')
line((sx, sy + 16), (sx - 54, sy - 18), w=3.4); o.append(f'<circle cx="{sx}" cy="{sy+20}" r="6" fill="#fff" stroke="#17202a" stroke-width="2.4"/>')
gnd(sx, sy + 26)
t(sx - 78, sy - 16, '«Пентагон»', 19, anchor='end', weight='bold'); t(sx + 78, sy - 16, '«Байт»', 19, weight='bold'); t(sx + 24, sy + 26, 'SA1П, на два положения', 17)
t(84, sy + 22, 'Переключать только', 18, LIFT); t(84, sy + 45, 'при нажатом СБРОС', 18, LIFT)
# цепь MODE к выводу 11
line((bx, ny), (1200, ny), (1200, bottom)); dot(1200, bottom); t(1200, bottom - 14, f'{PIN["mode"]}  mode', 20, anchor='middle', weight='bold')
t(1185, ny - 10, 'цепь MODE: 1 = «Пентагон»', 17, anchor='end')
line((1200, ny), (1330, ny)); dot(1200, ny); res(1330, ny, 'R1П 1 кОм')
line((ax, ny), (ax - 120, ny), c=LIFT); dot(ax, ny, LIFT); o.append(''); 
rx = ax - 120; line((rx, ny), (rx, ny - 12)); 
# резистор R2П слева от DD11 (горизонтально не помещается, поэтому короткий)
box(rx - 8, ny - 46, 16, 34); line((rx, ny - 46), (rx, ny - 56)); t(rx - 12, ny - 62, '+5 В', 16, anchor='middle'); t(rx + 14, ny - 22, 'R2П 1 кОм', 16)
t(1000, B + 470, 'В каждом положении на землю замкнут выв. 19 той РТ5,', 17, '#39434f'); t(1000, B + 494, 'которая не нужна: её выходы отключены.', 17, '#39434f')
t(1000, B + 518, 'На выв. 18 обеих остаётся лог. 1 с платы (через R158).', 17, '#39434f')

# --- справа: питание, JTAG, обозначения
X = 1540; PW = W - 60 - X
box(X, B, PW, 250, '#fff', '#8a8f98', 1.6); t(X + 20, B + 34, 'Питание DD1П', 22, weight='bold')
t(X + 20, B + 68, '+5 В:  3, 13, 26, 38, 43, 53, 66, 78', 19, weight='bold'); t(X + 20, B + 98, 'земля:  7, 19, 32, 42, 47, 59, 72, 82', 19, weight='bold')
t(X + 20, B + 130, '0,1 мкФ от каждого вывода +5 В к ближайшей земле,', 17); t(X + 20, B + 153, 'ещё 47 мкФ на всю плату. Земля — коротким толстым проводом.', 17)
t(X + 20, B + 186, 'Свободные входы 1, 2, 84 — на землю.', 18, weight='bold'); t(X + 20, B + 216, 'Остальные неиспользуемые выводы не подключать.', 17, '#39434f')
J = B + 274
box(X, J, PW, 130, '#fff', '#8a8f98', 1.6); t(X + 20, J + 34, 'Программатор (JTAG)', 22, weight='bold')
t(X + 20, J + 68, 'TDI — 14,   TMS — 23,   TCK — 62,   TDO — 71', 19, weight='bold'); t(X + 20, J + 100, 'TDI и TMS подтянуть к +5 В через 10 кОм', 17)
L = J + 154
box(X, L, PW, 132, '#fff', '#8a8f98', 1.6)
for i, (c, s) in enumerate(((TAP, 'провод к выводу, на плате ничего не менять'), (LIFT, 'ножку выпаять, отогнуть, провод — к самой ножке'), (HOLE, 'провод в отверстие, оставшееся от поднятой ножки'))):
    yy = L + 30 + i * 36; line((X + 20, yy), (X + 90, yy), c=c, w=3.4); t(X + 106, yy + 6, s, 18, c)
    if c == LIFT: ring(X + 55, yy, c)
N = B + 584
t(60, N + 22, 'Память DD43–DD50: КР565РУ5Б или РУ5В; с РУ5Г запаса по времени почти нет, РУ5Д не успеет.', 19)
t(60, N + 50, 'Для «Пентагона» 128К сначала поставить плату С-1 и проверить компьютер на 128К; провода и прошивка те же.', 19)
H = N + 80
svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Arial, Helvetica, sans-serif"><rect width="{W}" height="{H}" fill="#fff"/>' + '\n'.join(o) + '</svg>\n'
open(os.path.join(ROOT, 'docs/PENTAGON_CPLD.svg'), 'w', encoding='utf-8').write(svg)
print('docs/PENTAGON_CPLD.svg', W, H)
if len(sys.argv) > 1: sys.exit(1 if check(sys.argv[1]) else 0)
