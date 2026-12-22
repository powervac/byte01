-- Внешнее ОЗУ платы (1М x 16) как 2 МБ байтами, два клиента: f — ВГ93, s — служебный процессор. 6 тактов на байт.
library ieee; use ieee.std_logic_1164.all;
entity sram8 is
  port (clk : in std_logic;
        freq, fwe : in std_logic; fa : in std_logic_vector(20 downto 0); fd : in std_logic_vector(7 downto 0); fack : out std_logic;
        sreq, swe : in std_logic; sa : in std_logic_vector(20 downto 0); sd : in std_logic_vector(7 downto 0); sack : out std_logic;
        q : out std_logic_vector(7 downto 0);
        x_a : out std_logic_vector(19 downto 0); x_do : out std_logic_vector(15 downto 0); x_oe : out std_logic; x_di : in std_logic_vector(15 downto 0);
        x_we_n, x_oe_n, x_lb_n, x_ub_n : out std_logic := '1');
end;
architecture rtl of sram8 is
  signal n : integer range 0 to 5 := 0; signal who, w, lo : std_logic := '0';
begin
  process (clk) begin
    if rising_edge(clk) then
      fack <= '0'; sack <= '0';
      case n is
        when 0 =>
          x_we_n <= '1'; x_oe_n <= '1'; x_oe <= '0'; x_lb_n <= '1'; x_ub_n <= '1';
          if freq = '1' then who <= '0'; w <= fwe; lo <= fa(0); x_a <= fa(20 downto 1); x_do <= fd & fd; x_lb_n <= fa(0); x_ub_n <= not fa(0); x_oe <= fwe; x_oe_n <= fwe; n <= 1;
          elsif sreq = '1' then who <= '1'; w <= swe; lo <= sa(0); x_a <= sa(20 downto 1); x_do <= sd & sd; x_lb_n <= sa(0); x_ub_n <= not sa(0); x_oe <= swe; x_oe_n <= swe; n <= 1; end if;
        when 1 => x_we_n <= not w; n <= 2;
        when 2 => x_we_n <= '1'; n <= 3;
        when 3 =>
          if lo = '0' then q <= x_di(7 downto 0); else q <= x_di(15 downto 8); end if;
          fack <= not who; sack <= who; n <= 4;
        when 4 => x_oe <= '0'; x_oe_n <= '1'; n <= 5;       -- клиент успевает снять запрос
        when others => n <= 0; end case;
    end if;
  end process;
end;
