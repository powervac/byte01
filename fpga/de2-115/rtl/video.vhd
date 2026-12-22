-- Видеоконтроллер «Байта» по схеме и настоящим ПЗУ РТ5 (DD10 строчное, DD11 кадровое).
-- clk 28 МГц; точка 7 МГц = 4 такта clk. Все сигналы схемы меняются на границе точки (ce7).
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity video is
  port (clk, reset, pent : in std_logic;
        border   : in std_logic_vector(2 downto 0);
        page7    : in std_logic;                        -- 1 = экран в странице 7
        va       : out std_logic_vector(16 downto 0);   -- адрес ОЗУ экрана
        vd       : in std_logic_vector(7 downto 0);     -- данные через такт clk
        ce7      : out std_logic;                       -- последний такт точки
        q1_next  : out std_logic;                       -- 3,5 МГц (DD2 выв. 13) в следующей точке
        blk_next : out std_logic;                       -- «23»: блокировка Z80 в следующей точке
        int_n    : out std_logic;
        color    : out std_logic_vector(3 downto 0);    -- яркость, G, R, B; верно в такте ce7
        hs, vs, line_start : out std_logic;             -- ССИ, КСИ (1 = импульс), начало строки
        vis, paper : out std_logic);                    -- paper: окно 256 x 192
end;
architecture rtl of video is
  signal ph : unsigned(1 downto 0) := "00";
  signal a, an : unsigned(8 downto 0) := (others => '0');       -- DD2..DD4
  signal v : unsigned(8 downto 0) := "011110111";           -- DD5..DD7
  signal lq, fq, fq0, fq1 : std_logic_vector(7 downto 0);
  signal r : std_logic_vector(7 downto 0) := (others => '0');   -- DD22, DD23
  signal vload, ce, win, intff : std_logic := '0';
  signal at_rd, px_rd, at_l, px_l, attr, sr : std_logic_vector(7 downto 0) := (others => '0');
  signal fr : unsigned(4 downto 0) := (others => '0');          -- DD8
  signal ink : std_logic;
begin
  u_l : entity work.rom_line port map (clk => clk, a => std_logic_vector(a), q => lq);
  u_f : entity work.rom_frame port map (clk => clk, a => std_logic_vector(v), q => fq0);
  u_p : entity work.rom_frame_pent port map (clk => clk, a => std_logic_vector(v), q => fq1);
  fq <= fq1 when pent = '1' else fq0;

  ce <= '1' when ph = 3 else '0';
  ce7 <= ce;
  an <= "101000000" when a(3 downto 0) = "1111" and r(1) = '0' else a + 1;
  q1_next  <= an(0);
  blk_next <= lq(5) and not fq(4);
  int_n    <= intff or fq(7);

  -- за одну точку читаются и цвет, и точки; защёлкиваются они в момент, заданный сигналом «24»
  va(16 downto 14) <= '1' & page7 & '1';
  va(13 downto 0) <= "0110" & std_logic_vector(v(7 downto 3)) & std_logic_vector(an(7 downto 3)) when ph = 0 else
                     '0' & std_logic_vector(v(7 downto 6)) & std_logic_vector(v(2 downto 0)) &
                     std_logic_vector(v(5 downto 3)) & std_logic_vector(an(7 downto 3));
  process (clk) begin
    if rising_edge(clk) then
      ph <= ph + 1;
      if ph = 1 then at_rd <= vd; end if;
      if ph = 2 then px_rd <= vd; end if;
      if vload = '1' then v <= v(8) & x"F0"; end if;            -- асинхронная загрузка DD5, DD6
      if ce = '1' then
        a <= an; r <= lq;
        vload <= not fq(1);
        if r(7) = '1' and lq(7) = '0' then                      -- «142»: начало гашения строки
          v <= v + 1;
          if v = 511 then fr <= fr + 1; end if;
        end if;
        if lq(7) = '1' then intff <= '1';                       -- DD80.2
        elsif lq(0) = '1' and r(0) = '0' then intff <= '0'; end if;
        if an(2 downto 0) = 0 then                              -- DD26.1: граница знакоместа
          sr <= px_l; attr <= at_l; win <= not a(8);
        else sr <= sr(6 downto 0) & '0'; end if;
        if an(8) = '0' then
          if lq(6) = '1' and r(6) = '0' then at_l <= at_rd; end if;   -- DD27
          if lq(6) = '0' and r(6) = '1' then px_l <= px_rd; end if;   -- DD28
        end if;
      end if;
    end if;
  end process;

  ink <= sr(7) xor (attr(7) and fr(4));
  color <= attr(6) & attr(2 downto 0) when win = '1' and fq(5) = '1' and ink = '1' else
           attr(6) & attr(5 downto 3) when win = '1' and fq(5) = '1' else
           '0' & border               when fq(6) = '1' and r(7) = '1' else "0000";
  hs <= r(0); vs <= fq(0);
  vis <= fq(6) and r(7);
  paper <= win and fq(5);
  line_start <= ce when r(7) = '1' and lq(7) = '0' else '0';
end;
