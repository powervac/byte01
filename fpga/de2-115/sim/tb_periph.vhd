-- ВИ53, клавиатура PS/2, кодек (I2C, I2S), лента. Всё печатается в periph.out, сверяет periph.js
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use std.textio.all;
entity tb_periph is end;
architecture t of tb_periph is
  signal clk : std_logic := '0'; signal stop : boolean := false;
  signal ce, wr, re : std_logic := '0'; signal pa : std_logic_vector(1 downto 0) := "00"; signal pd, pq : std_logic_vector(7 downto 0) := x"00"; signal po : std_logic_vector(2 downto 0);
  signal kc, kd : std_logic := '1'; signal kbd : std_logic_vector(63 downto 0); signal joy : std_logic_vector(4 downto 0); signal f12 : std_logic;
  signal rst, sclk, slow, sda, xck, bclk, lrck, dac, adc, stb, bad, ack, ear : std_logic := '1'; signal inl, sl, sr : signed(15 downto 0);
  signal ain : signed(15 downto 0) := x"5A3C";
  file g : text open write_mode is "periph.out";
begin
  clk <= not clk after 17857 ps when not stop else '0';
  u1 : entity work.pit8253 port map (clk, ce, wr, re, pa, pd, pq, po);
  u2 : entity work.ps2kbd port map (clk, rst, kc, kd, kbd, joy, f12);
  sda <= '0' when slow = '1' or ack = '0' else '1';
  u3 : entity work.codec port map (clk => clk, reset => rst, l => x"1234", r => x"89AB", inl => inl, stb => stb, sclk => sclk, sda_low => slow,
    ack_err => bad, sda_in => sda, xck => xck, bclk => bclk, lrck => lrck, dacdat => dac, adcdat => adc);
  u4 : entity work.sound port map (clk => clk, stb => stb, mono => '0', ay_on => '1', beep => '0', tapeout => '0', pit => "000",
    a => x"00", b => x"00", c => x"00", inl => inl, l => sl, r => sr, ear => ear);

  i2c : process (sclk, slow, rst)
    variable n, w : integer := 0; variable v : unsigned(7 downto 0); variable l : line; variable on_bus : boolean := false;
  begin
    if rst = '0' then
      if slow'event and sclk = '1' and not sclk'event then
        if slow = '1' then on_bus := true; n := 0; w := 0;
        elsif on_bus then on_bus := false; write(l, string'("i2c")); writeline(g, l); end if;
      elsif sclk'event and sclk = '1' and on_bus then
        if n < 8 then v := v(6 downto 0) & sda; end if; n := n + 1;
      elsif sclk'event and sclk = '0' and on_bus then
        if n = 8 then ack <= '0' after 1 us; write(l, string'("b ")); write(l, to_integer(v)); writeline(g, l);
        elsif n = 9 then ack <= '1' after 1 us; n := 0; end if;
      end if;
    end if;
  end process;
  i2s : process (bclk)                                         -- так принимает и передаёт WM8731
    variable p : std_logic := '1'; variable n : integer := 99; variable v : unsigned(15 downto 0); variable l : line; variable cnt : integer := 0;
  begin
    if rising_edge(bclk) then
      if lrck /= p then n := 0; p := lrck; else n := n + 1; end if;
      if n >= 1 and n <= 16 then v := v(14 downto 0) & dac; end if;
      if n = 16 and cnt < 8 then cnt := cnt + 1; write(l, string'("dac ")); if p = '1' then write(l, string'("R ")); else write(l, string'("L ")); end if; write(l, to_integer(v)); writeline(g, l); end if;
    elsif falling_edge(bclk) then
      if lrck /= p then adc <= '0'; elsif n >= 0 and n < 16 and p = '0' then adc <= ain(15 - n) after 20 ns; else adc <= '0'; end if;
    end if;
  end process;

  main : process
    variable l : line; variable run : integer; variable last : std_logic;
    procedure put(s : string) is begin write(l, s); writeline(g, l); end;
    procedure w(a : integer; d : integer) is begin
      wait until falling_edge(clk); pa <= std_logic_vector(to_unsigned(a, 2)); pd <= std_logic_vector(to_unsigned(d, 8)); wr <= '1'; wait until falling_edge(clk); wr <= '0'; end;
    procedure tk is begin wait until falling_edge(clk); ce <= '1'; wait until falling_edge(clk); ce <= '0'; end;
    procedure wave(s : string; ch, n : integer) is begin
      write(l, s & " "); for i in 1 to n loop tk; if po(ch) = '1' then write(l, string'("1")); else write(l, string'("0")); end if; end loop; writeline(g, l); end;
    procedure rd(a : integer) is begin
      wait until falling_edge(clk); pa <= std_logic_vector(to_unsigned(a, 2)); wait until falling_edge(clk); write(l, string'("rd ")); write(l, to_integer(unsigned(pq))); writeline(g, l);
      re <= '1'; wait until falling_edge(clk); re <= '0'; end;
    procedure bitk(b : std_logic) is begin kd <= b; wait for 15 us; kc <= '0'; wait for 35 us; kc <= '1'; wait for 20 us; end;
    procedure key(c : integer) is variable v : std_logic_vector(7 downto 0) := std_logic_vector(to_unsigned(c, 8)); variable p : std_logic := '1'; begin
      bitk('0'); for i in 0 to 7 loop bitk(v(i)); p := p xor v(i); end loop; bitk(p); bitk('1'); wait for 60 us; end;
    procedure show(c : integer) is begin
      write(l, string'("key ")); write(l, c); for i in 0 to 63 loop if kbd(i) = '0' then write(l, string'(" ")); write(l, i); end if; end loop;
      for i in 0 to 4 loop if joy(i) = '1' then write(l, string'(" j")); write(l, i); end if; end loop; if f12 = '1' then write(l, string'(" f12")); end if; writeline(g, l); end;
    file kf : text open read_mode is "keys.lst"; variable kl : line; variable c : integer;
  begin
    wait for 1 us; rst <= '0';
    w(3, 16#36#); w(0, 4); w(0, 0); wave("m3n4", 0, 14);
    w(3, 16#36#); w(0, 5); w(0, 0); wave("m3n5", 0, 17);
    w(3, 16#74#); w(1, 3); w(1, 0); wave("m2n3", 1, 12);
    w(3, 16#B0#); w(2, 4); w(2, 0); wave("m0n4", 2, 9);
    w(3, 16#98#); w(2, 3); wave("m4n3", 2, 9);
    w(3, 16#B1#); w(2, 16#00#); w(2, 16#10#); tk; tk; w(3, 16#80#); tk; tk; rd(2); rd(2); rd(2);   -- BCD 1000 -> 999, защёлкнуто
    while not endfile(kf) loop
      readline(kf, kl); read(kl, c);
      if c >= 256 then key(16#E0#); end if; key(c mod 256); show(c);
      if c >= 256 then key(16#E0#); end if; key(16#F0#); key(c mod 256);
    end loop;
    show(0);
    wait until stb = '1'; wait for 40 us; write(l, string'("adc ")); write(l, to_integer(inl)); if ear = '1' then write(l, string'(" 1")); else write(l, string'(" 0")); end if; writeline(g, l);
    ain <= to_signed(-9000, 16); wait for 60 us; write(l, string'("adc ")); write(l, to_integer(inl)); if ear = '1' then write(l, string'(" 1")); else write(l, string'(" 0")); end if; writeline(g, l);
    if bad = '0' then put("ack ok"); else put("ack bad"); end if;
    stop <= true; wait;
  end process;
end;
