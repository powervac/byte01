-- То же, что rtl/ram128.vhd, но на переменной: модель считается во много раз быстрее. Только для GHDL.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity ram128 is
  port (clk : in std_logic;
        we : in std_logic; aa : in std_logic_vector(16 downto 0); d : in std_logic_vector(7 downto 0);
        qa : out std_logic_vector(7 downto 0);
        ab : in std_logic_vector(16 downto 0); qb : out std_logic_vector(7 downto 0));
end;
architecture sim of ram128 is
begin
  process (clk)
    type t is array (0 to 131071) of integer range 0 to 255;
    variable m : t := (others => 0); variable i : integer;
    type cf is file of character; file f : cf; variable ks : file_open_status; variable c : character; variable init : boolean := true;
  begin
    if init then
      init := false; file_open(ks, f, "state.ram", read_mode);
      if ks = open_ok then for k in m'range loop read(f, c); m(k) := character'pos(c); end loop; end if;
    end if;
    if rising_edge(clk) then
      i := to_integer(unsigned(aa));
      qa <= std_logic_vector(to_unsigned(m(i), 8));
      qb <= std_logic_vector(to_unsigned(m(to_integer(unsigned(ab))), 8));
      if we = '1' then m(i) := to_integer(unsigned(d)); end if;
    end if;
  end process;
end;
