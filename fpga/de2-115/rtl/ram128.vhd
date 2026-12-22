-- 128К ОЗУ внутри ПЛИС: порт A — Z80, порт B — экран (только чтение)
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity ram128 is
  port (clk : in std_logic;
        we : in std_logic; aa : in std_logic_vector(16 downto 0); d : in std_logic_vector(7 downto 0);
        qa : out std_logic_vector(7 downto 0);
        ab : in std_logic_vector(16 downto 0); qb : out std_logic_vector(7 downto 0));
end;
architecture rtl of ram128 is
  type t is array (0 to 131071) of std_logic_vector(7 downto 0);
  signal m : t := (others => (others => '0'));
begin
  process (clk) begin
    if rising_edge(clk) then
      if we = '1' then m(to_integer(unsigned(aa))) <= d; end if;
      qa <= m(to_integer(unsigned(aa)));
    end if;
  end process;
  process (clk) begin
    if rising_edge(clk) then qb <= m(to_integer(unsigned(ab))); end if;
  end process;
end;
