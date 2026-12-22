-- Real Commander 2.6e (RealSoft) с приложениями, SCL: сборка из 10 частей по 16К. Сделано tools/gen_roms.py
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity rom_rc is port (clk : in std_logic; a : in std_logic_vector(17 downto 0); q : out std_logic_vector(7 downto 0)); end;
architecture rtl of rom_rc is
  type t is array (0 to 15) of std_logic_vector(7 downto 0); signal p : t := (others => x"00"); signal h : std_logic_vector(3 downto 0) := x"0";
begin
  u0 : entity work.rom_commander0 port map (clk => clk, a => a(13 downto 0), q => p(0));
  u1 : entity work.rom_commander1 port map (clk => clk, a => a(13 downto 0), q => p(1));
  u2 : entity work.rom_commander2 port map (clk => clk, a => a(13 downto 0), q => p(2));
  u3 : entity work.rom_commander3 port map (clk => clk, a => a(13 downto 0), q => p(3));
  u4 : entity work.rom_commander4 port map (clk => clk, a => a(13 downto 0), q => p(4));
  u5 : entity work.rom_commander5 port map (clk => clk, a => a(13 downto 0), q => p(5));
  u6 : entity work.rom_commander6 port map (clk => clk, a => a(13 downto 0), q => p(6));
  u7 : entity work.rom_commander7 port map (clk => clk, a => a(13 downto 0), q => p(7));
  u8 : entity work.rom_commander8 port map (clk => clk, a => a(13 downto 0), q => p(8));
  u9 : entity work.rom_commander9 port map (clk => clk, a => a(13 downto 0), q => p(9));
  process (clk) begin if rising_edge(clk) then h <= a(17 downto 14); end if; end process;
  q <= p(to_integer(unsigned(h)));
end;
