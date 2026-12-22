-- WM8731: настройка по I2C и обмен звуком I2S, 16 бит. XCK = 14 МГц, 256 тактов на отсчёт: 54,7 кГц.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity codec is
  port (clk, reset : in std_logic;                          -- 28 МГц
        l, r : in signed(15 downto 0); inl : out signed(15 downto 0); stb : out std_logic;
        sclk, sda_low : out std_logic; ack_err : out std_logic; sda_in : in std_logic;
        xck, bclk, lrck, dacdat : out std_logic; adcdat : in std_logic);
end;
architecture rtl of codec is
  type t is array (0 to 10) of std_logic_vector(15 downto 0);   -- 7 бит номер регистра, 9 бит значение
  constant C : t := (x"1E00",   -- R15 сброс
    x"0017", x"0217",           -- R0, R1  линейный вход, 0 дБ
    x"0479", x"0679",           -- R2, R3  наушники, 0 дБ
    x"0812",                    -- R4  ЦАП на выход, вход АЦП — линейный, микрофон выключен
    x"0A00",                    -- R5  фильтр постоянной составляющей АЦП включён
    x"0C62",                    -- R6  выключены микрофон, генератор и CLKOUT
    x"0E02",                    -- R7  I2S, 16 бит, ведомый
    x"1000",                    -- R8  256 тактов на отсчёт
    x"1201");                   -- R9  включить
  signal d : unsigned(7 downto 0) := (others => '0');           -- делитель I2C: 28 МГц / 256 / 4 = 27 кГц
  signal q : unsigned(1 downto 0) := "00";
  signal w : integer range 0 to 11 := 0; signal b : integer range 0 to 31 := 0;
  signal sh : std_logic_vector(26 downto 0) := (others => '1');
  signal sc, sd, bad : std_logic := '1';
  signal cnt : unsigned(8 downto 0) := (others => '0');
  signal o : std_logic_vector(31 downto 0) := (others => '0'); signal i : std_logic_vector(15 downto 0) := (others => '0');
  signal ad : std_logic_vector(1 downto 0) := "00";
begin
  sclk <= sc; sda_low <= not sd; ack_err <= bad;
  process (clk) begin
    if rising_edge(clk) then
      d <= d + 1;
      if d = 255 then
        q <= q + 1;
        if w /= 11 then
          case b is
            when 0 =>                                           -- старт
              case q is
                when "00" => sc <= '1'; sd <= '1'; sh <= x"34" & '1' & C(w)(15 downto 8) & '1' & C(w)(7 downto 0) & '1';
                when "01" => sd <= '0';
                when "10" => null;
                when others => sc <= '0'; b <= 1; end case;
            when 28 =>                                          -- стоп
              case q is
                when "00" => sd <= '0'; when "01" => sc <= '1'; when "10" => sd <= '1';
                when others => b <= 29; end case;
            when 29 | 30 => if q = 3 then b <= b + 1; end if;
            when 31 => if q = 3 then b <= 0; w <= w + 1; end if;
            when others =>
              case q is
                when "00" => sd <= sh(26);
                when "01" => sc <= '1';
                when "10" => if (b = 9 or b = 18 or b = 27) and sda_in /= '0' then bad <= '1'; end if;
                when others => sc <= '0'; sh <= sh(25 downto 0) & '1'; b <= b + 1; end case;
          end case;
        end if;
      end if;
      if reset = '1' then w <= 0; b <= 0; q <= "00"; d <= (others => '0'); sc <= '1'; sd <= '1'; bad <= '0'; end if;
    end if;
  end process;

  -- cnt(0): XCK; бит = 8 тактов clk; 64 бита на отсчёт
  xck <= cnt(0); bclk <= cnt(2); lrck <= cnt(8);
  process (clk) begin
    if rising_edge(clk) then
      cnt <= cnt + 1; stb <= '0'; ad <= ad(0) & adcdat;
      if cnt(2 downto 0) = 7 then                               -- спад BCLK: новый бит; первый — через такт после LRCK
        if cnt(7 downto 3) = 0 then
          if cnt(8) = '0' then o <= std_logic_vector(l) & x"0000"; else o <= std_logic_vector(r) & x"0000"; end if;
        else o <= o(30 downto 0) & '0'; end if;
      end if;
      if cnt(2 downto 0) = 5 and cnt(8) = '0' and cnt(7 downto 3) >= 1 and cnt(7 downto 3) <= 16 then i <= i(14 downto 0) & ad(1); end if;
      if cnt = 255 then inl <= signed(i); stb <= '1'; end if;
    end if;
  end process;
  dacdat <= o(31);
end;
