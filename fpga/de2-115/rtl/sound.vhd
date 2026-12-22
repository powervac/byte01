-- Смешивание звука и приём с ленты.
-- Веса точки FX0 на плате: SOUND и три выхода ВИ53 через 8,2 кОм, TAPEOUT через 24 кОм (около 1/3).
-- AY на плате «Байта» нет, его уровень и стерео ACB взяты из эмулятора и docs/EXT128_CPLD.md.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity sound is
  port (clk, stb, mono, ay_on : in std_logic; beep, tapeout : in std_logic; pit : in std_logic_vector(2 downto 0);
        a, b, c : in unsigned(7 downto 0); inl : in signed(15 downto 0);
        l, r : out signed(15 downto 0); ear : out std_logic);
end;
architecture rtl of sound is
  signal e : std_logic := '0';
  signal dcl, dcr : signed(27 downto 0) := (others => '0');
begin
  ear <= e;
  process (clk)
    variable f, x, y, t, m : integer range 0 to 65535;
    variable vl, vr : signed(27 downto 0);
    function b2i(s : std_logic; w : integer) return integer is begin if s = '1' then return w; end if; return 0; end;
  begin
    if rising_edge(clk) then
      if stb = '1' then
        f := b2i(beep, 4500) + b2i(tapeout, 1500) + b2i(pit(0), 4500) + b2i(pit(1), 4500) + b2i(pit(2), 4500);
        x := 0; y := 0;
        if ay_on = '1' then
          m := to_integer(c) * 16;
          x := to_integer(a) * 24 + m; y := to_integer(b) * 24 + m;
          if mono = '1' then t := (x + y) / 2; x := t; y := t; end if;
        end if;
        -- убрать постоянную составляющую, около 2 Гц
        vl := shift_left(to_signed(f + x, 28), 12); vr := shift_left(to_signed(f + y, 28), 12);
        dcl <= dcl + shift_right(vl - dcl, 12); dcr <= dcr + shift_right(vr - dcr, 12);
        vl := shift_right(vl - dcl, 12); vr := shift_right(vr - dcr, 12);
        l <= resize(vl, 16); r <= resize(vr, 16);
        -- лента: порог с гистерезисом
        if inl > 1200 then e <= '1'; elsif inl < -1200 then e <= '0'; end if;
      end if;
    end if;
  end process;
end;
