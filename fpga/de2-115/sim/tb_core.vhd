-- Прогон ядра из состояния эмулятора (файлы state.txt, state.ram в текущей папке; без них — холодный старт).
-- out.m1: выборки команд «точка от спада INT, адрес». out.scr: последние два кадра, цвет каждой точки.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use std.textio.all;
entity tb_core is generic (M128, PENT, COMPAT, FRAMES, LOGFRAMES : integer := 0); end;
architecture t of tb_core is
  signal clk, ce7, hs, vs, vis, ls, i_n, m1, cen : std_logic := '1';
  signal reset, load : std_logic := '1';
  signal cpu : std_logic_vector(211 downto 0) := (others => '0');
  signal ay : std_logic_vector(131 downto 0) := (others => '0');
  signal io : std_logic_vector(10 downto 0) := (others => '0');
  signal color : std_logic_vector(3 downto 0); signal a : std_logic_vector(15 downto 0);
  signal kbd : std_logic_vector(63 downto 0) := (others => '1');
  signal stop : boolean := false;
  signal sm, sp, sc, ear : std_logic := '0';
  function b(x : integer) return std_logic is begin if x /= 0 then return '1'; end if; return '0'; end;
begin
  sm <= b(M128); sp <= b(PENT); sc <= b(COMPAT);
  clk <= not clk after 17857 ps when not stop else '0';
  u : entity work.byte_core port map (clk => clk, reset => reset, m128 => sm, pent => sp, compat => sc, kbd => kbd,
    joy => "00000", ear => ear, ce7 => ce7, color => color, hs => hs, vs => vs, vis => vis, line_start => ls, beep => open,
    tapeout => open, pit_o => open, ay_a => open, ay_b => open, ay_c => open, page => open, t_int => i_n, t_m1 => m1,
    t_cen => cen, t_a => a, st_load => load, st_cpu => cpu, st_io => io, st_ay => ay);
  process (clk)
    file f, g, sf, kf : text; variable l, lm, lg : line; variable init, cold : boolean := true;
    variable fr : integer := -1; variable px, vd, t0, x : integer := 0; variable id, md : std_logic := '1';
    type lut is array (0 to 15) of character; constant H : lut := "0123456789ABCDEF";
    file tf : text; variable te : integer := -1;          -- tape.txt: уровень, затем точки фронтов ленты
    variable ks : file_open_status; variable kfr, kr, kb : integer; variable have : boolean := false;
  begin
    if rising_edge(clk) then
      if init then
        init := false; t0 := 1;
        file_open(f, "out.m1", write_mode); file_open(g, "out.scr", write_mode);
        file_open(ks, sf, "state.txt", read_mode);
        if ks = open_ok then                       -- T, порты, регистры Z80 от младших бит, регистры AY
          cold := false; readline(sf, l); read(l, t0); read(l, x); io <= std_logic_vector(to_unsigned(x, 11));
          for i in 0 to 25 loop read(l, x); cpu(8*i + 7 downto 8*i) <= std_logic_vector(to_unsigned(x, 8)); end loop;
          read(l, x); cpu(211 downto 208) <= std_logic_vector(to_unsigned(x, 4));
          for i in 0 to 15 loop read(l, x); ay(8*i + 7 downto 8*i) <= std_logic_vector(to_unsigned(x, 8)); end loop;
          read(l, x); ay(131 downto 128) <= std_logic_vector(to_unsigned(x, 4));
        end if;
        file_open(ks, tf, "tape.txt", read_mode);
        if ks = open_ok then readline(tf, l); read(l, x); ear <= b(x); readline(tf, l); read(l, te); end if;
        file_open(ks, kf, "keys.txt", read_mode);   -- «кадр ряд бит»: клавиша нажата 80 мс
        if ks = open_ok and not endfile(kf) then readline(kf, l); read(l, kfr); read(l, kr); read(l, kb); have := true; end if;
      end if;
      if ce7 = '1' then px := px + 1; end if;
      if i_n = '0' and id = '1' then
        fr := fr + 1;
        if fr = 0 then reset <= '0'; px := 0; if cold then load <= '0'; end if; end if;
        write(lg, string'("F")); write(lg, fr); writeline(g, lg);
        while have and kfr <= fr loop
          kbd(kr*8 + kb) <= '0', '1' after 80 ms;
          if endfile(kf) then have := false; else readline(kf, l); read(l, kfr); read(l, kr); read(l, kb); end if;
        end loop;
        if fr = FRAMES then stop <= true; end if;
      end if;
      id := i_n;
      if fr >= 0 and te >= 0 and px >= te then
        ear <= not ear; if endfile(tf) then te := -1; else readline(tf, l); read(l, te); end if;
      end if;
      if fr = 0 and load = '1' and px >= 2*(t0 - 1) then load <= '0'; end if;
      if fr >= 0 and fr < LOGFRAMES and m1 = '0' and md = '1' then
        write(lm, px); write(lm, ' ');
        for i in 3 downto 0 loop write(lm, H(to_integer(unsigned(a(4*i+3 downto 4*i))))); end loop;
        writeline(f, lm);
      end if;
      md := m1;
      if fr >= FRAMES - 2 and fr >= 0 and ce7 = '1' then
        if vis = '1' then write(lg, H(to_integer(unsigned(color)))); vd := 1;
        elsif vd = 1 then writeline(g, lg); vd := 0; end if;
      end if;
    end if;
  end process;
end;
