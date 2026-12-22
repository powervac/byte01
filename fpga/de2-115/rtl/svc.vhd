-- Служебный процессор: SD-карта, меню образов, загрузка в ОЗУ платы. Программа — fw/fw.asm.
-- Память: 0000 ПЗУ 8К, 4000 ОЗУ 16К, 8000 экран меню 32 x 24. Порты описаны в fw/fw.asm.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity svc is
  port (clk, reset : in std_logic; keys : in std_logic_vector(11 downto 0);
        sd_clk, sd_cs_n, sd_mosi : out std_logic; sd_miso : in std_logic;
        mreq, mwe : out std_logic; ma : out std_logic_vector(20 downto 0); md : out std_logic_vector(7 downto 0);
        mq : in std_logic_vector(7 downto 0); mack : in std_logic;
        dwr : in std_logic; dwa : in std_logic_vector(12 downto 0);       -- запись программы на диск: дисковод & номер сектора
        nca, ncb : out std_logic_vector(6 downto 0); menu, rst, rst_dos, act : out std_logic;
        t_a : in std_logic_vector(9 downto 0); t_q : out std_logic_vector(7 downto 0); hl : out std_logic_vector(4 downto 0));
end;
architecture rtl of svc is
  subtype byte is std_logic_vector(7 downto 0);
  type tram is array (0 to 16383) of byte; signal ram : tram := (others => (others => '0'));
  type ttxt is array (0 to 1023) of byte; signal txt : ttxt := (others => x"20");
  signal ph, m1_n, mreq_n, iorq_n, rd_n, wr_n, rst_n, cp, cn : std_logic := '0';
  signal a : std_logic_vector(15 downto 0); signal do, di, qrom, qram, pin : byte := x"FF";
  signal io, wd, rdd, wb, rb, ramwe, txtwe : std_logic := '0';
  signal cs, fast, on_i, sck, spi_busy, spi_go : std_logic := '0'; signal sh, spi_in, rx : byte := x"FF"; signal bitn : integer range 0 to 7 := 0;
  signal dv : unsigned(5 downto 0) := (others => '0');
  signal ad : unsigned(20 downto 0) := (others => '0'); signal req, we, inc : std_logic := '0'; signal sq : byte := x"00"; signal wdat : byte := x"00";
  signal dm : integer range 0 to 4 := 0; signal ds : integer range 0 to 3 := 0; signal dc : unsigned(24 downto 0) := (others => '0'); signal cnt : std_logic_vector(15 downto 0) := x"0000";
  signal dirty : std_logic_vector(1 downto 0) := "00"; type tmax is array (0 to 1) of unsigned(11 downto 0); signal mx : tmax := (others => (others => '0'));
  signal ra : unsigned(17 downto 0) := (others => '0'); signal rq : byte;                -- набор Real Commander
  signal ms : unsigned(24 downto 0) := (others => '0'); signal na, nb : std_logic_vector(6 downto 0) := (others => '0');
begin
  rst_n <= not reset;
  process (clk) begin if rising_edge(clk) then ph <= not ph; end if; end process;     -- 14 МГц
  cp <= ph; cn <= not ph;
  u_z : entity work.T80pa port map (RESET_n => rst_n, CLK => clk, CEN_p => cp, CEN_n => cn, WAIT_n => '1', INT_n => '1', NMI_n => '1', BUSRQ_n => '1',
    M1_n => m1_n, MREQ_n => mreq_n, IORQ_n => iorq_n, RD_n => rd_n, WR_n => wr_n, RFSH_n => open, HALT_n => open, BUSAK_n => open, A => a, DI => di, DO => do, REG => open);
  u_rom : entity work.rom_svc port map (clk => clk, a => a(12 downto 0), q => qrom);
  u_rc : entity work.rom_rc port map (clk => clk, a => std_logic_vector(ra), q => rq);
  ramwe <= not mreq_n and not wr_n and a(14) and not a(15);
  txtwe <= not mreq_n and not wr_n and a(15);
  process (clk) begin if rising_edge(clk) then if ramwe = '1' then ram(to_integer(unsigned(a(13 downto 0)))) <= do; end if; qram <= ram(to_integer(unsigned(a(13 downto 0)))); end if; end process;
  process (clk) begin if rising_edge(clk) then if txtwe = '1' then txt(to_integer(unsigned(a(9 downto 0)))) <= do; end if; t_q <= txt(to_integer(unsigned(t_a))); end if; end process;
  io <= not iorq_n and m1_n; di <= pin when io = '1' else qram when a(14) = '1' else qrom;
  wb <= io and not wr_n and not wd; rb <= io and not rd_n and not rdd;

  mreq <= req; mwe <= we; ma <= std_logic_vector(ad); md <= wdat;
  sd_clk <= sck; sd_cs_n <= cs; sd_mosi <= sh(7); menu <= on_i; nca <= na; ncb <= nb;
  act <= '1' when dm /= 0 or spi_busy = '1' else '0';

  process (clk)
    procedure spi(v : byte) is begin sh <= v; spi_busy <= '1'; bitn <= 0; dv <= (others => '0'); sck <= '0'; end;
  begin
    if rising_edge(clk) then
      wd <= io and not wr_n; rdd <= io and not rd_n; ms <= ms + 1; rst <= '0';
      -- SPI, режим 0: 14 МГц или 219 кГц. Бит с карты берётся в конце высокого уровня SCK
      if spi_busy = '1' then
        dv <= dv + 1;
        if fast = '1' or dv = 63 then
          if sck = '0' then sck <= '1';
          else
            sck <= '0'; spi_in <= spi_in(6 downto 0) & sd_miso; sh <= sh(6 downto 0) & '1';
            if bitn = 7 then spi_busy <= '0'; rx <= spi_in(6 downto 0) & sd_miso; else bitn <= bitn + 1; end if;
          end if;
        end if;
      end if;
      -- ОЗУ платы
      if req = '1' and mack = '1' then
        req <= '0'; if we = '0' then sq <= mq; end if; if inc = '1' then ad <= ad + 1; end if;
      end if;
      -- пересылка блоков
      if dm /= 0 and req = '0' and spi_busy = '0' then
        if dc = 0 and ds = 0 then dm <= 0;
        else
          case dm is
            when 1 => if ds = 0 then spi(x"FF"); ds <= 1; else wdat <= rx; we <= '1'; inc <= '1'; req <= '1'; dc <= dc - 1; ds <= 0; end if;   -- карта -> ОЗУ
            when 2 => if ds = 0 then we <= '0'; inc <= '1'; req <= '1'; ds <= 1; else spi(sq); dc <= dc - 1; ds <= 0; end if;                  -- ОЗУ -> карта
            when 4 => if ds < 2 then ds <= ds + 1; else wdat <= rq; we <= '1'; inc <= '1'; req <= '1'; ra <= ra + 1; dc <= dc - 1; ds <= 0; end if;   -- Real Commander -> ОЗУ
            when others => wdat <= x"00"; we <= '1'; inc <= '1'; req <= '1'; dc <= dc - 1; end case;                                          -- нули
        end if;
      end if;

      if wb = '1' then
        case a(7 downto 0) is
          when x"00" => on_i <= do(0); cs <= do(1); fast <= do(2);
          when x"03" => hl <= do(4 downto 0);
          when x"10" => spi(do);
          when x"20" => ad(7 downto 0) <= unsigned(do);
          when x"21" => ad(15 downto 8) <= unsigned(do);
          when x"22" => ad(20 downto 16) <= unsigned(do(4 downto 0));
          when x"23" => wdat <= do; we <= '1'; inc <= '1'; req <= '1';
          when x"24" => dm <= to_integer(unsigned(do(2 downto 0))); ds <= 0;
            if do(2) = '1' then dc <= '0' & unsigned(cnt) & "00000000"; elsif do(1 downto 0) = "11" then dc <= unsigned(cnt) & "000000000"; else dc <= to_unsigned(512, 25); end if;
          when x"25" => cnt(7 downto 0) <= do;
          when x"26" => cnt(15 downto 8) <= do;
          when x"27" => we <= '0'; inc <= '1'; req <= '1';                    -- прочитать следующий байт
          when x"40" => ra(7 downto 0) <= unsigned(do);
          when x"41" => ra(15 downto 8) <= unsigned(do);
          when x"42" => ra(17 downto 16) <= unsigned(do(1 downto 0));
          when x"30" => na <= do(6 downto 0);
          when x"31" => nb <= do(6 downto 0);
          when x"32" => rst <= do(0); rst_dos <= do(1);
          when x"34" => for i in 0 to 1 loop if do(i) = '1' then dirty(i) <= '0'; mx(i) <= (others => '0'); end if; end loop;
          when others => null; end case;
      end if;
      if rb = '1' then
        case a(7 downto 0) is
          when x"00" => pin <= keys(7 downto 0);
          when x"01" => pin <= "0000" & keys(11 downto 8);
          when x"02" => pin <= std_logic_vector(ms(24 downto 17));            -- 4,7 мс
          when x"10" => pin <= rx;
          when x"11" => pin <= "0000000" & spi_busy;
          when x"23" => pin <= sq;
          when x"24" => pin <= x"00"; if dm /= 0 or req = '1' then pin(0) <= '1'; end if;
          when x"43" => pin <= rq; ra <= ra + 1;
          when x"34" => pin <= "000000" & dirty;
          when x"35" => pin <= std_logic_vector(mx(0)(7 downto 0));
          when x"36" => pin <= "0000" & std_logic_vector(mx(0)(11 downto 8));
          when x"37" => pin <= std_logic_vector(mx(1)(7 downto 0));
          when x"38" => pin <= "0000" & std_logic_vector(mx(1)(11 downto 8));
          when others => pin <= x"FF"; end case;
      end if;
      if dwr = '1' then
        if dwa(12) = '0' then dirty(0) <= '1'; if unsigned(dwa(11 downto 0)) > mx(0) then mx(0) <= unsigned(dwa(11 downto 0)); end if;
        else dirty(1) <= '1'; if unsigned(dwa(11 downto 0)) > mx(1) then mx(1) <= unsigned(dwa(11 downto 0)); end if; end if;
      end if;
      if reset = '1' then on_i <= '0'; cs <= '1'; fast <= '0'; dm <= 0; ds <= 0; spi_busy <= '0'; sck <= '0'; sh <= x"FF"; req <= '0'; na <= (others => '0'); nb <= (others => '0'); dirty <= "00"; rst_dos <= '0'; end if;
    end if;
  end process;
end;
