#!/usr/bin/env python3
"""Сверяет .jed для ATF1504 с отчётом Quartus: контрольная сумма, JTAG, входы каждой ячейки, задержка sel47."""
import os, re, sys
from collections import Counter, defaultdict
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build'))
t = open('byte_ext128_atf1504as.jed', errors='replace').read()
fuse = ['0'] * 34192
for m in re.finditer(r'L(\d+)\s+([01\s]+)\*', t):
    b = re.sub(r'\s', '', m[2]); a = int(m[1]); fuse[a:a + len(b)] = b
s = sum(int(''.join(fuse[i:i + 8])[::-1], 2) for i in range(0, 34192, 8)) & 0xffff
bad = []
if s != int(re.search(r'\*?C([0-9A-Fa-f]{4})\*', t)[1], 16): bad.append('контрольная сумма')
if ''.join(fuse[34166:34170]) != '1111': bad.append('JTAG выключен')
jed = defaultdict(set)                      # ячейка -> номера пар столбцов (прямой/инверсный)
for b, mc in re.findall(r'L\d+\s+([01\s]+)\*\s*NOTE PT \d of MC (\d+)', t):
    for i, c in enumerate(re.sub(r'\s', '', b)):
        if c == '0': jed[int(mc)].add(i)
rpt = {}
for lab, lc, ins in re.findall(r'^;\s+([A-D])\s+; LC(\d+)\s*; ([^;]*);', open('byte_ext128.fit.rpt', errors='replace').read(), re.M):
    rpt[int(lc)] = {x.strip() for x in ins.split(',')} - {'clk14', ''}
if set(rpt) - {k for k in rpt if not rpt[k]} != set(jed): bad.append('набор ячеек')
if set(jed) & {8, 32, 48, 56}: bad.append('логика в ячейке за выводом JTAG')
for lab in range(4):                        # сигнал <-> столбцы: одинаковые наборы ячеек-потребителей
    mcs = range(16 * lab + 1, 16 * lab + 17); a, b = defaultdict(set), defaultdict(set)
    for mc in mcs:
        for x in rpt.get(mc, ()): a[x].add(mc)
        for i in jed.get(mc, ()): b[i].add(mc)
    best = None
    for shift in (0, 1):                    # пары (2k, 2k+1) или (2k+1, 2k+2)
        p = defaultdict(set)
        for i, m in b.items(): p[(i + shift) // 2] |= m
        if Counter(map(frozenset, p.values())) == Counter(map(frozenset, a.values())): best = shift
    print('блок', 'ABCD'[lab], 'сигналов', len(a), 'совпадает' if best is not None else 'НЕ совпадает')
    if best is None: bad.append('блок ' + 'ABCD'[lab]); print(dict(a), dict(b))
sel = [lc for lc, i in rpt.items() if len(i) == 3 and 'u_row' in i]
if len(sel) != 1: bad.append('нет задержки u_row')
print('ошибок', len(bad), bad); sys.exit(bool(bad))
