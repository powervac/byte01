"""Делает из прошивок ПЗУ эмулятора файлы VHDL в rom/.   python3 fpga/de2-115/tools/gen_roms.py"""
import os, subprocess
H = os.path.dirname(os.path.abspath(__file__)); R = os.path.join(H, '../../../web/roms/'); O = os.path.join(H, '../rom/')
LIST = [('rom_line', 'DD9_RT5.rom', 'строчная РТ5, на плате 48К это DD10'),
        ('rom_frame', 'DD10_RT5.rom', 'кадровая РТ5, на плате 48К это DD11'),
        ('rom_frame_pent', 'DD11_RT5_pentagon.rom', 'кадровая РТ5 с кадром «Пентагона»'),
        ('rom_byte48', 'byte/byte_dd72_dd73.rom', 'ПЗУ «Байта» 48К, DD72 + DD73'),
        ('rom_dd66', 'byte/dd66_rt5.bin', 'РТ5 кнопки «Совмест.»'),
        ('rom_dd71', 'byte/dd71_rt7.bin', 'РТ7 кнопки «Совмест.»'),
        ('rom_128_0', 'byte128/128p-0.rom', 'ПЗУ 0 Spectrum 128, меню с пунктом TR-DOS'),
        ('rom_128_1', 'byte128/128-1.rom', 'ПЗУ 1 Spectrum 128 (Бейсик 48)'),
        ('rom_trdos', 'byte128/trdos504t.rom', 'теневое ПЗУ TR-DOS 5.04T'),
        ('rom_rc', '../disks/rc26e.scl', 'Real Commander 2.6e (RealSoft) с приложениями, SCL'),
        ('rom_font', 'byte/byte_dd72_dd73.rom', 'шрифт меню, кодировка 1251: буквы из ПЗУ «Байта»'),
        ('rom_svc', '../../fpga/de2-115/fw/fw.asm', 'программа служебного процессора')]
def font(b):                                              # в ПЗУ: #3B00 прописные, #3C00 строчные (порядок КОИ), #3D00 латиница
    f = bytearray(2048); f[256:1024] = b[0x3d00:0x4000]
    for i, c in enumerate('юабцдефгхийклмнопярстужвьызшэщчъ'):
        for up in (0, 1): k = (c.upper() if up else c).encode('cp1251')[0] * 8; j = (0x3b00 if up else 0x3c00) + i * 8; f[k:k + 8] = b[j:j + 8]
    f[0xa8 * 8:0xa9 * 8] = f[0xc5 * 8:0xc6 * 8]; f[0xb8 * 8:0xb9 * 8] = f[0xe5 * 8:0xe6 * 8]   # Ё как Е
    return bytes(f)
def load(name, src):
    if name == 'rom_svc':
        o = O + 'svc.tmp'; subprocess.run(['node', H + '/asm.js', H + '/../fw/fw.asm', o], check=True); b = open(o, 'rb').read(); os.remove(o); return b
    b = open(R + src, 'rb').read(); return font(b) if name == 'rom_font' else b
def write(name, src, what, d):
    n = len(d); w = (n - 1).bit_length()
    rows = ',\n'.join('    ' + ','.join('x"%02X"' % b for b in d[i:i + 16]) for i in range(0, n, 16))
    open(O + name + '.vhd', 'w', encoding='utf-8').write(f'''-- {what}. Сделано tools/gen_roms.py из web/roms/{src}
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity {name} is port (clk : in std_logic; a : in std_logic_vector({w-1} downto 0); q : out std_logic_vector(7 downto 0)); end;
architecture rtl of {name} is
  type t is array (0 to {n-1}) of std_logic_vector(7 downto 0);
  constant ROM : t := (
{rows});
begin
  process (clk) begin
    if rising_edge(clk) then q <= ROM(to_integer(unsigned(a))); end if;
  end process;
end;
''')
for name, src, what in LIST:
    d = load(name, src)
    if name != 'rom_rc':
        assert len(d) & (len(d) - 1) == 0, src
        write(name, src, what, d); continue
    d += bytes(-len(d) % 16384); k = len(d) // 16384      # большое ПЗУ — кусками по 16К: целиком Quartus разбирает очень долго
    for i in range(k): write(f'rom_commander{i}', src, f'{what}, часть {i}', d[i * 16384:(i + 1) * 16384])
    open(O + 'rom_rc.vhd', 'w', encoding='utf-8').write(f'''-- {what}: сборка из {k} частей по 16К. Сделано tools/gen_roms.py
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity rom_rc is port (clk : in std_logic; a : in std_logic_vector(17 downto 0); q : out std_logic_vector(7 downto 0)); end;
architecture rtl of rom_rc is
  type t is array (0 to 15) of std_logic_vector(7 downto 0); signal p : t := (others => x"00"); signal h : std_logic_vector(3 downto 0) := x"0";
begin
''' + ''.join(f'  u{i} : entity work.rom_commander{i} port map (clk => clk, a => a(13 downto 0), q => p({i}));\n' for i in range(k)) +
    '''  process (clk) begin if rising_edge(clk) then h <= a(17 downto 14); end if; end process;
  q <= p(to_integer(unsigned(h)));
end;
''')
