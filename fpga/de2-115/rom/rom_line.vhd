-- строчная РТ5, на плате 48К это DD10. Сделано tools/gen_roms.py из web/roms/DD9_RT5.rom
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity rom_line is port (clk : in std_logic; a : in std_logic_vector(8 downto 0); q : out std_logic_vector(7 downto 0)); end;
architecture rtl of rom_line is
  type t is array (0 to 511) of std_logic_vector(7 downto 0);
  constant ROM : t := (
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"A2",x"A2",x"A2",x"A6",
    x"A6",x"AE",x"BE",x"EE",x"FE",x"A6",x"AE",x"BE",x"EE",x"FE",x"82",x"82",x"82",x"82",x"80",x"80",
    x"80",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"82",x"82",x"82",x"82",x"82",x"82",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",
    x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",
    x"02",x"02",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",
    x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",x"03",
    x"03",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",
    x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",x"02",
    x"02",x"02",x"02",x"02",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",
    x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"82",x"A2",x"A2",x"A2",x"A2",x"A6");
begin
  process (clk) begin
    if rising_edge(clk) then q <= ROM(to_integer(unsigned(a))); end if;
  end process;
end;
