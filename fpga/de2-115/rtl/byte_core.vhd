-- Компьютер «Байт» целиком: Z80, видеоконтроллер, торможение, 48К/128К, #FE, #7FFD, #1F, ВИ53, AY.
-- Источники: заводская схема и список проводников платы 48К; #7FFD и AY — cpld/ext128/byte_ext128.v.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity byte_core is
  port (clk, reset : in std_logic;                        -- 28 МГц
        m128, pent, compat : in std_logic;                -- 128К; «Пентагон»; кнопка «Совмест.» нажата
        kbd   : in std_logic_vector(63 downto 0);         -- ряд*8+бит, 0 = нажата; ряды A8..A15
        joy   : in std_logic_vector(4 downto 0);          -- 1 = нажато: огонь, вверх, вниз, влево, вправо
        ear   : in std_logic;
        ce7   : out std_logic; color : out std_logic_vector(3 downto 0);
        hs, vs, vis, line_start : out std_logic;
        beep, tapeout : out std_logic; pit_o : out std_logic_vector(2 downto 0);
        ay_a, ay_b, ay_c : out unsigned(7 downto 0);
        page  : out std_logic_vector(5 downto 0); paper : out std_logic;
        pause, beta, dosrst : in std_logic := '0';        -- остановить Z80 (меню); дисковод подключён; сброс в TR-DOS
        nca, ncb : in std_logic_vector(6 downto 0) := (others => '0');
        fm_req, fm_we : out std_logic; fm_a : out std_logic_vector(20 downto 0); fm_d : out std_logic_vector(7 downto 0);
        fm_q : in std_logic_vector(7 downto 0) := x"00"; fm_ack : in std_logic := '0'; fbusy : out std_logic;
        t_int, t_m1, t_cen : out std_logic; t_a : out std_logic_vector(15 downto 0);   -- для проверки
        st_load : in std_logic := '0'; st_cpu : in std_logic_vector(211 downto 0) := (others => '0');
        st_ay : in std_logic_vector(131 downto 0) := (others => '0');
        st_io : in std_logic_vector(10 downto 0) := (others => '0'));   -- загрузка состояния, только для модели
end;
architecture rtl of byte_core is
  signal ce, q1n, blk, int_n, clkh, hold, cen_p, cen_n, rst_n : std_logic := '0';
  signal m1_n, mreq_n, iorq_n, rd_n, wr_n, rfsh_n : std_logic;
  signal a : std_logic_vector(15 downto 0);
  signal do, di, qram, q48, q71, q66, q0, q1, qpit, qay, kb, qvid : std_logic_vector(7 downto 0);
  signal ra, va : std_logic_vector(16 downto 0);
  signal ra66 : std_logic_vector(8 downto 0);
  signal ra71 : std_logic_vector(10 downto 0);
  signal ramwe, fe, rd1f, pitcs, io, memrd : std_logic;
  signal border : std_logic_vector(2 downto 0) := "000";
  signal pg : std_logic_vector(5 downto 0) := "000000";
  signal wr_s, wr_d, rdp_d, g1f : std_logic := '0';
  signal facc, m1rd, dos, dos_on, fport, freg, fbeta, frd, fwr, rdf_d, tick : std_logic := '0'; signal qdos, qfdc : std_logic_vector(7 downto 0);
  signal wr_begin, pit_wr, pit_re, ay_s, ay_w, aysel : std_logic;
  signal ce_ay, ce_pit : std_logic := '0';
  function b2s(x : boolean) return std_logic is begin if x then return '1'; end if; return '0'; end;
begin
  rst_n <= not reset;
  u_v : entity work.video port map (clk => clk, reset => reset, pent => pent, border => border, page7 => pg(3),
    va => va, vd => qvid, ce7 => ce, q1_next => q1n, blk_next => blk, int_n => int_n, color => color,
    hs => hs, vs => vs, line_start => line_start, vis => vis, paper => paper);
  ce7 <= ce;

  -- CLK процессора: DD19.4, DD26.3, DD26.2, DD21.1, DD21.3. Держится в 1, пока «23» = 1,
  -- /MREQ неактивен и адрес #4000-#7FFF. В режиме «Пентагон» торможение отключено.
  hold  <= blk and mreq_n and a(14) and not a(15) and not pent;
  cen_p <= ce and q1n and not clkh and not pause;
  cen_n <= ce and not q1n and clkh and not hold and not pause;
  process (clk) begin
    if rising_edge(clk) then
      if cen_p = '1' then clkh <= '1'; elsif cen_n = '1' then clkh <= '0'; end if;
    end if;
  end process;

  u_z : entity work.T80pa port map (RESET_n => rst_n, CLK => clk, CEN_p => cen_p, CEN_n => cen_n, WAIT_n => '1',
    INT_n => int_n, NMI_n => '1', BUSRQ_n => '1', M1_n => m1_n, MREQ_n => mreq_n, IORQ_n => iorq_n, RD_n => rd_n,
    WR_n => wr_n, RFSH_n => rfsh_n, HALT_n => open, BUSAK_n => open, A => a, DI => di, DO => do, REG => open,
    DIRSet => st_load, DIR => st_cpu);

  -- ОЗУ: #4000 — 5, #8000 — 2, #C000 — по #7FFD
  ra(16 downto 14) <= "101" when a(15 downto 14) = "01" else "010" when a(15 downto 14) = "10" else pg(2 downto 0);
  ra(13 downto 0)  <= a(13 downto 0);
  ramwe <= not mreq_n and not wr_n and (a(15) or a(14));
  u_r : entity work.ram128 port map (clk => clk, we => ramwe, aa => ra, d => do, qa => qram, ab => va, qb => qvid);

  -- ПЗУ. «Совмест.» (48К): после чтения #1F DD66 подменяет блоки по 128 байт из DD71
  u48 : entity work.rom_byte48 port map (clk => clk, a => a(13 downto 0), q => q48);
  u80 : entity work.rom_128_0  port map (clk => clk, a => a(13 downto 0), q => q0);
  u81 : entity work.rom_128_1  port map (clk => clk, a => a(13 downto 0), q => q1);
  ra66 <= (not compat) & a(14 downto 7);
  u66 : entity work.rom_dd66 port map (clk => clk, a => ra66, q => q66);
  ra71 <= q66(3 downto 0) & a(6 downto 0);
  u71 : entity work.rom_dd71 port map (clk => clk, a => ra71, q => q71);

  -- порты: DD69 (A0, A4, A5; A2 = 1), DD64
  -- Beta Disk: ПЗУ TR-DOS включает выборка команды из #3Dxx при ПЗУ Бейсика 48, выключает выборка из #4000 и выше.
  -- Порты ВГ93 #1F, #3F, #5F, #7F и #FF видны, только пока оно включено
  m1rd   <= not m1_n and not mreq_n and not rd_n;
  dos_on <= dos or (m1rd and beta and b2s(a(15 downto 8) = x"3D") and (not m128 or pg(4)));
  u_dos : entity work.rom_trdos port map (clk => clk, a => a(13 downto 0), q => qdos);
  freg  <= io and dos and a(0) and a(1) and not a(7);
  fbeta <= io and dos and a(0) and a(1) and a(7);
  fport <= freg or fbeta;
  frd   <= fport and not rd_n and (fbeta or not rdf_d);   -- #FF — просто буфер: отдаёт то, что есть в конце цикла
  facc  <= freg and (not rd_n or not wr_n);
  fwr   <= fport and wr_begin;
  tick  <= ce and q1n and not pause;
  u_fdc : entity work.fdc port map (clk => clk, reset => reset, tick => tick, rd => frd, wr => fwr, acc => facc, beta => fbeta, rg => a(6 downto 5), d => do, q => qfdc,
    nca => nca, ncb => ncb, mreq => fm_req, mwe => fm_we, ma => fm_a, md => fm_d, mq => fm_q, mack => fm_ack, busy => fbusy);

  io    <= not iorq_n and m1_n;
  fe    <= io and a(2) and a(5) and a(4) and not a(0);
  rd1f  <= io and a(2) and not a(5) and a(4) and a(0) and not a(6) and not rd_n and not fport;
  pitcs <= io and a(2) and not a(4) and not a(0);
  aysel <= io and a(15) and a(14) and not a(1);

  process (a, kbd)                                        -- клавиатура: DD62, диоды, DD34, DD35
    variable k : std_logic_vector(7 downto 0);
  begin
    k := x"FF";
    for r in 0 to 7 loop
      if a(8 + r) = '0' then k := k and kbd(8*r + 7 downto 8*r); end if;
    end loop;
    kb <= k;
  end process;

  memrd <= not mreq_n and not rd_n;
  di <= qram when memrd = '1' and a(15 downto 14) /= "00" else
        qdos when memrd = '1' and dos_on = '1' else
        q0   when memrd = '1' and m128 = '1' and pg(4) = '0' else
        q1   when memrd = '1' and m128 = '1' else
        q71  when memrd = '1' and g1f = '1' and q66(4) = '0' else
        q48  when memrd = '1' else
        qfdc when fport = '1' and rd_n = '0' else
        kb(7) & ear & kb(5 downto 0) when fe = '1' and rd_n = '0' else
        "000" & joy when rd1f = '1' else
        qpit when pitcs = '1' and rd_n = '0' else
        qay  when aysel = '1' and rd_n = '0' else x"FF";   -- шина подтянута R31-R38

  wr_s     <= io and not wr_n;
  wr_begin <= wr_s and not wr_d;
  process (clk) begin
    if rising_edge(clk) then
      wr_d  <= wr_s;
      rdp_d <= pitcs and not rd_n; rdf_d <= fport and not rd_n;
      if m1rd = '1' then dos <= dos_on and not (a(15) or a(14)); end if;
      if wr_s = '1' and fe = '1' and cen_n = '1' then      -- DD25: фронт конца /WR
        border <= do(2 downto 0); tapeout <= do(3); beep <= do(4);
      end if;
      if rd1f = '1' then g1f <= not m128; end if;          -- DD29.2; в 128К узел выключен
      if wr_begin = '1' and a(15) = '0' and a(1) = '0' and a(0) = '1' and pg(5) = '0' then pg <= do(5 downto 0); end if;
      if reset = '1' or m128 = '0' then pg <= '0' & (dosrst and beta and m128) & "0000"; end if;
      if reset = '1' then dos <= dosrst and beta; end if;
      if st_load = '1' then border <= st_io(2 downto 0); pg <= st_io(8 downto 3); g1f <= st_io(9); dos <= st_io(10); end if;
      if reset = '1' then g1f <= '0'; border <= "000"; tapeout <= '0'; beep <= '0'; end if;
    end if;
  end process;

  ce_pit <= ce and not q1n;
  pit_wr <= wr_begin and pitcs;
  pit_re <= rdp_d and not (pitcs and not rd_n);
  u_pit : entity work.pit8253 port map (clk => clk, ce => ce_pit, wr => pit_wr, rd_end => pit_re,
    a => a(6 downto 5), d => do, q => qpit, o => pit_o);

  ay_s  <= wr_begin and a(15) and a(14) and not a(1);
  ay_w  <= wr_begin and a(15) and not a(14) and not a(1);
  -- 1,75 МГц / 8 = 3,5 МГц / 16
  u_ay : entity work.ay8912 port map (clk => clk, ce => ce_ay, reset => reset, wr_sel => ay_s, wr_dat => ay_w,
    st_load => st_load, st => st_ay, d => do, q => qay, a => ay_a, b => ay_b, c => ay_c);
  process (clk)
    variable n : unsigned(3 downto 0) := "0000";
  begin
    if rising_edge(clk) then
      ce_ay <= '0';
      if ce = '1' and q1n = '1' then n := n + 1; if n = 0 then ce_ay <= '1'; end if; end if;
    end if;
  end process;

  page <= pg;
  t_int <= int_n; t_m1 <= m1_n or mreq_n or rd_n; t_cen <= cen_p; t_a <= a;
end;
