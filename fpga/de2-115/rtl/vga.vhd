-- Удвоение строк для VGA: 448 точек по 14 МГц, 31,25 кГц. Кадровая частота родная (50,08 или 48,83 Гц).
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity vga is
  port (clk, ce7, line_start, hs_in, vs_in, vis : in std_logic; color : in std_logic_vector(3 downto 0);
        r, g, b : out std_logic_vector(7 downto 0); hs_n, vs_n, blank_n, pclk : out std_logic);
end;
architecture rtl of vga is
  type t is array (0 to 1023) of std_logic_vector(5 downto 0);
  signal m : t := (others => (others => '0'));
  signal bank, half, hs : std_logic := '0';
  signal wx, rx : unsigned(8 downto 0) := (others => '0');
  signal q : std_logic_vector(5 downto 0) := (others => '0');
  signal vsl, vs1 : std_logic := '0';
  function lev(c, br : std_logic) return std_logic_vector is      -- уровни как в эмуляторе
  begin if c = '0' then return x"00"; elsif br = '1' then return x"FF"; else return x"C0"; end if; end;
begin
  process (clk) begin
    if rising_edge(clk) then
      if ce7 = '1' then m(to_integer(unsigned'(bank & wx))) <= hs_in & vis & color; end if;
      q <= m(to_integer(unsigned'((not bank) & rx)));
    end if;
  end process;
  process (clk) begin
    if rising_edge(clk) then
      half <= not half;
      if half = '1' then
        if rx = 447 then rx <= (others => '0'); else rx <= rx + 1; end if;
        hs_n <= not q(5); blank_n <= q(4);
        -- КСИ меняется вместе с началом строчного импульса
        if q(5) = '1' and hs = '0' then vs1 <= vsl; end if;
        hs <= q(5); vs_n <= not vs1;
        if q(4) = '1' then r <= lev(q(1), q(3)); g <= lev(q(2), q(3)); b <= lev(q(0), q(3));
        else r <= x"00"; g <= x"00"; b <= x"00"; end if;
      end if;
      if ce7 = '1' then
        wx <= wx + 1;
        if line_start = '1' then wx <= (others => '0'); bank <= not bank; rx <= (others => '0'); half <= '0'; vsl <= vs_in; end if;
      end if;
    end if;
  end process;
  pclk <= half;
end;
