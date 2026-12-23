#!/usr/bin/env python3
"""Собирает board.json для платы: микросхемы и провода берёт из draw.py (той же схемы), добавляет мелкие детали."""
import json, os, sys, contextlib, io, types
HERE = os.path.dirname(os.path.abspath(__file__))
sys.argv = [sys.argv[0]]
D = os.path.join(HERE, '../draw.py'); ns = {'__file__': D, '__name__': 'draw'}
with contextlib.redirect_stdout(io.StringIO()):
    try: exec(compile(open(D, encoding='utf-8').read(), D, 'exec'), ns)
    except SystemExit as e: assert not e.code, 'ошибки в схеме'
draw = types.SimpleNamespace(**ns)
P5, G = '+5V', 'GND'
fix = lambda n: P5 if n == '+5В' else n
DIP = 'Package_DIP:DIP-{}_W{}mm_Socket_LongPads'
FP = {'D1': 'Package_LCC:PLCC-84_THT-Socket', 'D2': DIP.format(32, '15.24'), 'D3': DIP.format(20, '7.62'), 'D4': DIP.format(20, '7.62'),
      'D5': DIP.format(20, '7.62'), 'D6': DIP.format(28, '15.24')}
parts = {r: dict(fp=FP[r], val=v, pads={str(p): fix(n) for p, n in pins.items()}) for r, (v, _, pins) in draw.CHIPS.items()}
R, C = 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal', 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm'
E10, E47 = 'Capacitor_THT:CP_Radial_D5.0mm_P2.00mm', 'Capacitor_THT:CP_Radial_D6.3mm_P2.50mm'
def two(ref, fp, val, a, b): parts[ref] = dict(fp=fp, val=val, pads={'1': a, '2': b})
two('R1', R, '1k', P5, 'PENT'); two('R2', R, '1k', P5, 'M128'); two('R3', R, '10k', P5, 'TDI'); two('R4', R, '10k', P5, 'TMS'); two('R5', R, '10k', 'TCK', G)
for i, ch in enumerate('ABC'): two(f'R{6+i}', R, '1k', 'AY' + ch, G); two(f'R{9+i}', R, '8k2', 'AY' + ch, 'FX0')
two('R12', R, '4k7', 'AYA', 'MIXL'); two('R13', R, '10k', 'AYC', 'MIXL'); two('R14', R, '4k7', 'AYB', 'MIXR'); two('R15', R, '10k', 'AYC', 'MIXR')
two('C14', E10, '10u', 'MIXL', 'OUTL'); two('C15', E10, '10u', 'MIXR', 'OUTR'); two('C16', E47, '47u', P5, G)
for i in range(1, 14): two(f'C{i}', C, '100n', P5, G)
# последовательные резисторы в самых быстрых длинных проводах: 33 Ом или перемычка
wire = {n: pin for n, pin, _ in draw.LINKS}
for i, n in enumerate(('14MHZ', 'SEL47', 'LATTR', 'LPIX')):
    ref = f'R{16+i}'; two(ref, R, '33', n + '_W', n)
def row(ref, nets, title):
    parts[ref] = dict(fp=f'Connector_PinHeader_2.54mm:PinHeader_1x{len(nets):02d}_P2.54mm_Vertical', val=title, pads={str(i + 1): n for i, n in enumerate(nets)}, wires=True)
W = lambda n: n + '_W' if n in ('14MHZ', 'SEL47', 'LATTR', 'LPIX') else n
row('J1', ['/RES', '/RFSH', '/WR', '/RD', '/IORQ', '/MREQ', G, 'A0', 'A1', 'A14', 'A15', G] + [f'D{i}' for i in range(8)] + [G], 'Z80 DD42')
row('J2', [f'MD{i}' for i in range(8)] + [G] + [f'VA{i}' for i in range(7)] + [G], 'DD43-DD50')
row('J3', [W('14MHZ'), G, '3.5MHZ', G, '1.75MHZ', G, 'OLDBLK', '/COMPAT', 'ROM15', 'ROM14'], 'CLK, ROM')
row('J4', ['SEL20', W('SEL47'), G, 'SEL24', W('LATTR'), G, W('LPIX'), 'BLK'], 'VIDEO')
row('J5', ['PENT', G, 'PENT', 'M128', G], 'SWITCH')
row('J6', ['FX0', G, 'OUTL', G, 'OUTR'], 'AUDIO')
parts['J7'] = dict(fp='TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', val='POWER', pads={'1': P5, '2': G})
parts['J8'] = dict(fp='Connector_PinHeader_2.54mm:PinHeader_2x05_P2.54mm_Vertical', val='JTAG', pads={'1': 'TCK', '2': G, '3': 'TDO', '4': P5, '5': 'TMS', '9': 'TDI', '10': G})
label = {}
for n, pin in wire.items(): label[W(n)] = f"{n} {pin[2:]}"
extra = {'PENT': 'PENT', 'M128': 'M128', 'FX0': 'FX0', 'OUTL': 'LEFT', 'OUTR': 'RIGHT'}
json.dump(dict(parts=parts, label={**label, **extra, G: 'GND'}), open(os.path.join(HERE, 'board.json'), 'w'), ensure_ascii=False, indent=1)
got = {n for p in ('J1', 'J2', 'J3', 'J4') for n in parts[p]['pads'].values()} - {G}
miss = {W(n) for n in wire} ^ got
ends = {}
for r, p in parts.items():
    for k, n in p['pads'].items(): ends.setdefault(n, []).append(f'{r}.{k}')
lone = [n for n, e in ends.items() if len(e) < 2]
print('деталей', len(parts), 'цепей', len(ends), 'проводов', len(got), 'расхождений', miss, 'одиночных цепей', lone)
