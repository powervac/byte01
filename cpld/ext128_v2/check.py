"""Проверка byte_ext128.v на модели «Байта».

Формулы читаются прямо из Verilog. Шаг модели — полпериода 14 МГц (35,7 нс). Моделируются: счётчики
видеоконтроллера с настоящей прошивкой DD10, заводское торможение (DD19, DD21, DD26), мультиплексоры
DD33, DD38-DD41, статическая память, регистры DD27/DD28 и DD30/DD31, шина Z80 со
случайными задержками сигналов 1-3 шага. Точные задержки считает timing.py.

    python3 cpld/ext128_v2/check.py            проверка
    python3 cpld/ext128_v2/check.py --factory-a0   то же с заводским DD38 выв. 3 (должно найти ошибки)
"""
import multiprocessing, os, random, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = re.sub(r'//.*', '', open(os.environ.get('EXT128_V') or os.path.join(HERE, 'byte_ext128.v'), encoding='utf-8').read())
ROMS = os.path.join(HERE, '../../web/roms/')
LINE = open(ROMS + 'DD9_RT5.rom', 'rb').read()      # на плате 48К это DD10
A0_BIT = 2 if '--factory-a0' in sys.argv else 3

def py(e):
    e = re.sub(r"1'b([01])", r'\1', ' '.join(e.split()))
    return re.sub(r'\b([a-z_]\w*)\b', r"s['\1']", e)

# двунаправленные выводы: «assign x = en ? val : 1'bz». На линии val, если ПЛИС её ведёт, иначе внешний x__x
TRI = re.findall(r"assign\s+(\w+)\s*=\s*(\w+)\s*\?\s*(.*?)\s*:\s*1'bz;", SRC)
SRC2 = re.sub(r"assign[^;]*1'bz;", '', SRC)
comb = [(n, py(e)) for n, e in re.findall(r'assign\s+(\w+)\s*=\s*(.*?);', SRC2, re.S)]
comb += [(n, f"(({py(v)}) & 1) if s['{en}'] else s['{n}__x']") for n, en, v in TRI]
comb += [(o, f"s['{i}']") for i, o in re.findall(r'lcell \w+ \(\.in\((\w+)\), \.out\((\w+)\)\);', SRC)]
seq = re.findall(r'always @\((posedge|negedge) clk14\)\s*(?:if \((\w+)\)\s*)?(\w+)\s*<=\s*(.*?);', SRC)
ports = re.findall(r'(input|output|inout) +wire +(\w+)', SRC)
regs = re.findall(r'\breg (\w+);', SRC)
assert sorted(regs) == sorted(r[2] for r in seq), 'регистры и always не совпадают'
assert {n for n, _ in comb} >= {n for d, n in ports if d != 'input'}, 'не все выходы описаны'

def function(name, lines):
    env = {}
    exec(f'def {name}(s):\n ' + '\n '.join(lines), env)
    return env[name]
pas = [f"s['{n}'] = ({e}) & 1" for n, e in comb]
settle = function('settle', pas * 4)
def edge(which):
    L = [x for x in seq if x[0] == which]
    calc = [f"v{i} = (({py(e)}) & 1)" + (f" if s['{c}'] else s['{n}']" if c else '') for i, (_, c, n, e) in enumerate(L)]
    return function('edge', calc + [f"s['{x[2]}'] = v{i}" for i, x in enumerate(L)])
rise, fall = edge('posedge'), edge('negedge')

def line_sequence():
    out, a, prev = [], 0, 0x1ff
    while True:
        out.append(a)
        n = (a + 1) & 0x1ff
        if a & 15 == 15 and not LINE[prev] & 2: n = 0x140
        prev, a = a, n
        if a == 0: return out
HSEQ = line_sequence()
assert len(HSEQ) == 448

class Machine:
    def __init__(self, pent, m128, seed):
        self.r = random.Random(seed)
        self.s = s = {n: 0 for n in regs}
        s.update({n: 0 for _, n in ports}); s.update({n: 0 for n, _ in comb}); s.update({n + '__x': 1 for n, _, _ in TRI})
        s.update(n_mreq=1, n_iorq=1, n_rd=1, n_wr=1, n_rfsh=1, n_res=0, old_blk=1, pent=pent, m128=m128)
        self.mem = [self.r.randrange(256) for _ in range(1 << 19)]     # статическая память
        self.ref = {}                                                  # что должно лежать: (страница, адрес)
        for p in range(8):
            for a in range(0x4000): self.ref[p, a] = self.mem[p << 14 | a]
        self.n = 0; self.pix = 0; self.hist = [0, 0, 0]; self.y = 0; self.line = 0
        self.clk = 0; self.addr = 0; self.data = 0xff; self.todo = {}
        self.va = 0; self.row = 0; self.ma_hist = []; self.md = 0; self.dbus = [0xff] * 3; self.q = 0
        self.attr = self.dots = 0; self.drv = 0; self.touched = {}; self.swap = -999
        self.port = 0; self.lock = 0; self.bad = []; self.count = dict(rd=0, m1=0, wr=0, cell=0, wait=0)
        self.ops = self.program(); self.op = None; self.t = 0; self.lastclk = 0; self.last_v = []; self.fblk = 1
        settle(s)

    # --- Z80 ---
    def program(self):
        r = self.r
        yield ('nop', 0, 0, 2)
        while True:
            k = r.choices(['m1', 'rd', 'wr', 'nop', 'out', 'in', 'ay'], [40, 25, 25, 12, 4, 2, 2])[0]
            a = r.randrange(0x10000)
            if r.random() < .5: a = 0x4000 | a & 0x3fff if r.random() < .5 else 0xc000 | a & 0x3fff
            if r.random() < .3: a = a & 0xc000 | r.randrange(0x1b00)
            yield (k, a, r.randrange(256), r.randint(1, 5))
    def later(self, name, val, lo=1, hi=3):
        self.todo.setdefault(self.n + self.r.randint(lo, hi), []).append((name, val))
    def page(self, a):
        return {1: 5, 2: 2, 3: self.port & 7}[a >> 14]
    def expect(self, a): return self.ref[self.page(a), a & 0x3fff]
    def sample(self, kind, a):
        if a < 0x4000: return
        self.count[kind] += 1
        want = self.expect(a)
        # данные должны стоять на шине за шаг до выборки (установка 35-50 нс)
        if self.dbus[-1] != want or self.dbus[-2] != want: self.bad.append((kind, hex(a), self.n, want, self.dbus))
    def z80(self, up):
        if up:
            self.t += 1
            if self.op is None or self.t > self.len:
                self.op = next(self.ops); self.t = 1
                k = self.op[0]
                self.len = {'m1': 4, 'rd': 3, 'wr': 3, 'out': 4, 'in': 4, 'ay': 4, 'nop': self.op[3]}[k]
                self.a = self.op[1]
                if k == 'out': self.a = self.r.choice([0x7ffd, 0x7ffd, 0x3ffd, 0xfe, 0xbf, 0x7ffc, 0xfffd & 0x7fff])
                if k == 'ay': self.a = self.r.choice([0xfffd, 0xbffd, 0xffff, 0xbfff, 0xfffe])
                if k == 'in': self.a = self.r.choice([0xfffd, 0xffff, 0xbffd, 0xfe, 0x1f, 0x7ffd])
                self.later('n_rfsh', 1); self.later('addr', self.a)
        k, _, v, _ = self.op; t = self.t
        L = self.later
        if k == 'm1':
            if t == 1 and not up: L('n_mreq', 0); L('n_rd', 0)
            if t == 3 and up:
                self.sample('m1', self.a)
                L('n_mreq', 1); L('n_rd', 1); L('n_rfsh', 0); L('addr', self.r.randrange(0x10000), 2, 3)
            if t == 3 and not up: L('n_mreq', 0)
            if t == 4 and not up: L('n_mreq', 1)
        elif k == 'rd':
            if t == 1 and not up: L('n_mreq', 0); L('n_rd', 0)
            if t == 3 and not up: self.sample('rd', self.a); L('n_mreq', 1); L('n_rd', 1)
        elif k == 'wr':
            if t == 1 and not up: L('n_mreq', 0); L('data', v, 1, 4)
            if t == 2 and not up: L('n_wr', 0)
            if t == 3 and not up:
                L('n_mreq', 1); L('n_wr', 1); L('data', None, 4, 5)
                if self.a >= 0x4000:
                    self.count['wr'] += 1; pg = self.page(self.a)
                    self.ref[pg, self.a & 0x3fff] = v; self.touched[pg, self.a & 0x3fff] = self.n
        elif k in ('out', 'ay'):
            if t == 1 and not up: L('data', v, 1, 4)
            if t == 2 and up: L('n_iorq', 0); L('n_wr', 0); L('port', v, 7, 7)   # Z80 может быть заторможен дальше
            if t == 3 and up: self.check_io(v)
            if t == 4 and not up: L('n_iorq', 1); L('n_wr', 1); L('data', None, 4, 5)
        elif k == 'in':
            if t == 2 and up: L('n_iorq', 0); L('n_rd', 0)
            if t == 3 and up: self.check_io(None)
            if t == 4 and not up: L('n_iorq', 1); L('n_rd', 1)
    def check_io(self, v):
        s, a = self.s, self.a
        ay = a & 0xc002
        want = (int(v is not None and ay in (0xc000, 0x8000)), int(ay == 0xc000))
        if (s['bdir'], s['bc1']) != want: self.bad.append(('AY', hex(a), v, want))

    # --- плата ---
    def mux(self):
        s, a, x, y = self.s, self.addr, self.hist[0], self.y
        if not s['sel20']: return a & 0x7f if s['sel47'] else a >> 7 & 0x7f
        if s['sel47']: return x >> A0_BIT & 1 | (x >> 4 & 15) << 1 | (y >> 3 & 3) << 5
        hi = (y & 7) | (y >> 6) << 3 if s['sel24'] else (y >> 6) | 3 << 3
        return y >> 5 & 1 | hi << 1

    def step(self):
        s, n = self.s, self.n
        was = s['lat_attr'], s['lat_pix']
        # 1. фронт 14 МГц: ПЛИС видит то, что было до него
        (fall if n & 1 else rise)(s)
        # 2. счётчики платы: точка длится 4 шага
        if n % 4 == 0:
            old = HSEQ[self.pix]
            self.pix += 1
            if self.pix == 448: self.pix = 0; self.y = self.r.randrange(192); self.line = n
            x = HSEQ[self.pix]
            self.n23 = LINE[old] >> 5 & 1
            if x & 7 == 0: self.load(x)
            s['c0'] = x & 1
        self.hist = self.hist[1:] + [HSEQ[self.pix]]           # DD3, DD4 отстают
        # 3. Z80
        for name, val in self.todo.pop(n, []):
            if name == 'addr':
                self.addr = val
                for b in (0, 1, 14, 15): s[f'a{b}'] = val >> b & 1
            elif name == 'port':
                if self.a & 0x8003 == 1 and s['m128'] and not self.port & 32:
                    if (val ^ self.port) & 8: self.swap = n
                    self.port = val & 63
            elif name == 'data':
                self.drv = val is not None; self.data = 0xff if val is None else val
                for b in range(8): s[f'd{b}__x'] = self.data >> b & 1
            else: s[name] = val
        settle(s)
        # 4. торможение: DD26.2, DD26.3
        vsel = self.addr >> 14 == 1
        for _ in range(3):
            clk = 1 - ((1 - s['c0']) & s['blk'])
            s['old_blk'] = 1 - (clk & s['n_mreq'] & self.n23 & vsel)
            settle(s)
        # тот же узел на заводской плате, без ПЛИС; в «Пентагоне» CLK не должен останавливаться вообще
        for _ in range(3):
            fclk = 1 - ((1 - s['c0']) & (s['pent'] | self.fblk))
            self.fblk = 1 - (fclk & s['n_mreq'] & self.n23 & vsel)
        if clk != fclk: self.bad.append(('CLK не как на заводской плате', n))
        self.count['wait'] += clk != s['c0']
        # 5. адрес: мультиплексоры отстают на шаг, память ещё на два (71 нс при памяти 55 нс)
        va, self.va = self.va, self.mux()
        for b in range(7): s[f'va{b}'] = va >> b & 1
        self.row = sum(s[f'ra{b}'] << b for b in range(7))
        full = s['ma17'] << 17 | s['ma16'] << 16 | s['ma15'] << 15 | s['ma14'] << 14 | va << 7 | self.row
        self.ma_hist = (self.ma_hist + [full])[-3:]
        if not s['n_moe'] and s['wroe']: self.bad.append(('две микросхемы на шине MD', n))
        if s['rdoe'] and self.drv: self.bad.append(('ПЛИС и Z80 вместе на шине данных', n))
        if s['wroe'] and s['rdoe']: self.bad.append(('кольцо: оба направления включены', n))
        if s['wroe']: md = sum(s[f'md{b}'] << b for b in range(8))      # то, что вывела ПЛИС
        elif not s['n_moe'] and len(set(self.ma_hist)) == 1: md = self.mem[full]
        else: md = None                                                 # данных ещё нет
        # 6. запись: адрес не должен меняться, пока /WE = 0
        if not s['n_mwe']:
            if self.last_v and self.last_v[0] != full: self.bad.append(('адрес изменился при записи', n))
            if not s['wroe']: self.bad.append(('запись без данных', n))
            if not self.last_v and len(self.ma_hist) > 1 and self.ma_hist[-2] != full: self.bad.append(('адрес не успел к /WE', n))
            self.last_v = [full, md]
        elif self.last_v:
            if not s['wroe'] or md != self.last_v[1]: self.bad.append(('данные не удержаны после /WE', n))
            if full != self.last_v[0]: self.bad.append(('адрес не удержан после /WE', n))
            self.mem[self.last_v[0]] = self.last_v[1]; self.last_v = []
        # 7. регистры
        self.mdok = md is not None
        for b in range(8): s[f'md{b}__x'] = (md if self.mdok else self.r.randrange(256)) >> b & 1   # неготовые данные случайны
        settle(s)
        self.dbus = self.dbus[1:] + [sum(s[f'd{b}'] << b for b in range(8)) if s['rdoe'] else None]
        if not was[0] and s['lat_attr']: self.attr = self.prev_md
        if not was[1] and s['lat_pix']: self.dots = self.prev_md
        self.prev_md = md
        # 8. фронты CLK доходят до Z80 через шаг
        if clk != self.lastclk: self.edge_at = n + 1; self.lastclk = clk
        if getattr(self, 'edge_at', -1) == n and n > 40: self.z80(self.lastclk)
        if n == 20: s['n_res'] = 1
        self.n += 1

    def load(self, x):                    # DD30, DD31 берут байты знакоместа, которое закончилось
        cell = (x >> 3) - 1
        if x > 0x100 or cell < 0 or self.n < 2000: return
        y, pg = self.y, 7 if self.port & 8 else 5
        for what, got, a in (('цвет', self.attr, 0x1800 + (y >> 3) * 32 + cell),
                             ('точки', self.dots, (y & 0xc0) << 5 | (y & 7) << 8 | (y & 0x38) << 2 | cell)):
            if self.n - self.touched.get((pg, a), -999) < 60 or self.n - self.swap < 60: continue
            if self.line > self.n - 8: continue
            self.count['cell'] += 1
            if got != self.ref[pg, a]: self.bad.append((what, 'знакоместо', cell, self.n, got, self.ref[pg, a]))

def one(job):
    pent, m128, seed = job
    m = Machine(pent, m128, seed)
    for _ in range(30000): m.step()
    # в памяти лежит то же, что в эталоне (последняя запись могла не закончиться)
    if m.op[0] == 'wr' and m.a >= 0x4000: m.touched[m.page(m.a), m.a & 0x3fff] = m.n     # запись в процессе
    diff = [k for k, v in m.ref.items() if m.mem[k[0] << 14 | k[1]] != v and m.n - m.touched.get(k, -999) > 60]
    if diff: m.bad.append(('содержимое памяти', len(diff)))
    s = m.s
    if (s['rom15'], s['rom14'], s['n_compat']) != ((0, m.port >> 4 & 1, 0) if m128 else (1, 0, 1)): m.bad.append(('ПЗУ',))
    return job, m.count, m.bad

if __name__ == '__main__':
    seeds = 2 if os.environ.get('EXT128_V') else 12
    jobs = [(p, k, seed) for p in (1, 0) for k in (1, 0) for seed in range(seeds)]
    with multiprocessing.Pool(min(6, os.cpu_count() or 1)) as pool: res = pool.map(one, jobs, 1)
    failed = 0
    for pent in (1, 0):
        for m128 in (1, 0):
            part = [x for x in res if x[0][:2] == (pent, m128)]
            c = {k: sum(x[1][k] for x in part) for k in ('m1', 'rd', 'wr', 'cell', 'wait')}
            bad = [b for x in part for b in x[2]]
            print(f"{'Пентагон' if pent else 'Байт':9}{'128К' if m128 else '48К':5} выборок {c['m1']}, чтений {c['rd']}, "
                  f"записей {c['wr']}, байтов экрана {c['cell']}, торможение {c['wait'] // 8} тактов: ошибок {len(bad)}")
            for b in bad[:3]: print('   ', b)
            if (c['wait'] == 0) != bool(pent): bad.append('торможение не соответствует режиму'); print('   ', bad[-1])
            failed += len(bad)
    raise SystemExit(1 if failed else 0)
