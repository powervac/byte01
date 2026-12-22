-- Меню поверх окна экрана 256 x 192: 32 x 24 знака, шрифт из ПЗУ «Байта»
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity osd is
  port (clk, ce7, on_i, paper, vs : in std_logic; ci : in std_logic_vector(3 downto 0); co : out std_logic_vector(3 downto 0);
        t_a : out std_logic_vector(9 downto 0); t_q : in std_logic_vector(7 downto 0); hl : in std_logic_vector(4 downto 0));
end;
architecture rtl of osd is
  signal x, y : unsigned(7 downto 0) := x"00"; signal pd : std_logic := '0'; signal fa : std_logic_vector(10 downto 0); signal f : std_logic_vector(7 downto 0);
  signal px : std_logic; signal bg, ink : std_logic_vector(3 downto 0);
begin
  t_a <= std_logic_vector(y(7 downto 3)) & std_logic_vector(x(7 downto 3));
  fa <= t_q & std_logic_vector(y(2 downto 0));
  u_f : entity work.rom_font port map (clk => clk, a => fa, q => f);
  px <= f(7 - to_integer(x(2 downto 0)));
  process (clk) begin
    if rising_edge(clk) then
      if ce7 = '1' then
        pd <= paper;
        if paper = '1' then x <= x + 1; else x <= x"00"; end if;
        if paper = '0' and pd = '1' then y <= y + 1; end if;
        if vs = '1' then y <= x"00"; end if;
      end if;
    end if;
  end process;
  bg  <= "0101" when std_logic_vector(y(7 downto 3)) = hl else "0111" when y(7 downto 3) = 0 or y(7 downto 3) >= 23 else "0001";
  ink <= "1111" when bg = "0001" else "0000";
  co <= ci when on_i = '0' or paper = '0' else ink when px = '1' else bg;
end;
