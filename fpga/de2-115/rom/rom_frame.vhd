-- кадровая РТ5, на плате 48К это DD11. Сделано tools/gen_roms.py из web/roms/DD10_RT5.rom
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity rom_frame is port (clk : in std_logic; a : in std_logic_vector(8 downto 0); q : out std_logic_vector(7 downto 0)); end;
architecture rtl of rom_frame is
  type t is array (0 to 511) of std_logic_vector(7 downto 0);
  constant ROM : t := (
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",x"EE",
    x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"92",
    x"82",x"92",x"93",x"93",x"93",x"92",x"92",x"92",x"02",x"96",x"96",x"96",x"96",x"96",x"96",x"96",
    x"86",x"96",x"92",x"92",x"92",x"92",x"92",x"92",x"82",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"C4",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",
    x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"C6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6",x"D6");
begin
  process (clk) begin
    if rising_edge(clk) then q <= ROM(to_integer(unsigned(a))); end if;
  end process;
end;
