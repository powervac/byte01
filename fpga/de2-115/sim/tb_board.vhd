-- Плата целиком через настоящие выводы: PS/2, кодек I2C и I2S, переключатели, VGA, светодиоды.
-- ПЗУ заменены тестовой программой (sim/board.js). Всё пишется в board.out, сверяет board.js
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use std.textio.all;
entity tb_board is generic (SWI : integer := 0; CODEC : integer := 1); end;
architecture t of tb_board is
  signal ck : std_logic := '0'; signal stop : boolean := false;
  signal sw, ledr : std_logic_vector(17 downto 0); signal ledg : std_logic_vector(8 downto 0);
  signal r, g, b : std_logic_vector(7 downto 0); signal hs, vs, pc, bl, sy, kc, kd, sclk, sda : std_logic := '1';
  signal xck, bclk, dl, al, dac, adc : std_logic := '0'; signal ack : std_logic := '1';
  signal ain : signed(15 downto 0) := to_signed(9000, 16);
  signal cap, snd : boolean := false;
  file f : text open write_mode is "board.out";
begin
  ck <= not ck after 10 ns when not stop else '0';
  sw <= std_logic_vector(to_unsigned(SWI, 18));
  sda <= 'H'; sda <= '0' when ack = '0' else 'Z';
  u : entity work.byte_de2_115 port map (CLOCK_50 => ck, KEY => "1111", SW => sw, LEDR => ledr, LEDG => ledg, VGA_R => r, VGA_G => g, VGA_B => b,
    VGA_HS => hs, VGA_VS => vs, VGA_CLK => pc, VGA_BLANK_N => bl, VGA_SYNC_N => sy, PS2_CLK => kc, PS2_DAT => kd, I2C_SCLK => sclk, I2C_SDAT => sda,
    AUD_XCK => xck, AUD_BCLK => bclk, AUD_DACLRCK => dl, AUD_ADCLRCK => al, AUD_DACDAT => dac, AUD_ADCDAT => adc);

  i2c : process (sclk, sda)                                    -- только подтверждения: содержимое проверяет tb_periph
    variable n : integer := 0; variable on_bus : boolean := false;
  begin
    if CODEC = 1 then
      if sda'event and to_x01(sclk) = '1' and not sclk'event and ack = '1' then
        on_bus := to_x01(sda) = '0'; n := 0;
      elsif sclk'event and sclk = '1' and on_bus then n := n + 1;
      elsif sclk'event and sclk = '0' and on_bus then
        if n = 8 then ack <= '0' after 1 us; elsif n = 9 then ack <= '1' after 1 us; n := 0; end if;
      end if;
    end if;
  end process;
  i2s : process (bclk)
    variable p, q : std_logic := '1'; variable n, m : integer := 99; variable v : signed(15 downto 0); variable l : line;
  begin
    if rising_edge(bclk) then
      if dl /= p then n := 0; p := dl; else n := n + 1; end if;
      if n >= 1 and n <= 16 then v := v(14 downto 0) & dac; end if;
      if n = 16 and snd then if p = '1' then write(l, string'("R ")); else write(l, string'("L ")); end if; write(l, to_integer(v)); writeline(f, l); end if;
    elsif falling_edge(bclk) then
      if n >= 0 and n < 16 and p = '0' and al = p then adc <= ain(15 - n) after 20 ns; else adc <= '0'; end if;
    end if;
  end process;
  vga : process (pc, hs, vs)                                   -- монитор: точка по фронту VGA_CLK
    variable l : line; variable c : integer; variable x : integer := 0; constant H : string(1 to 16) := "0123456789ABCDEF";
  begin
    if cap then
      if vs'event and vs = '0' then write(l, string'("VS")); writeline(f, l); end if;
      if hs'event and hs = '0' and x > 0 then writeline(f, l); x := 0; end if;
      if rising_edge(pc) and bl = '1' then
        c := 0; if b /= x"00" then c := c + 1; end if; if r /= x"00" then c := c + 2; end if; if g /= x"00" then c := c + 4; end if;
        if r = x"FF" or g = x"FF" or b = x"FF" then c := c + 8; end if;
        write(l, H(c + 1)); x := x + 1;
      end if;
    end if;
  end process;

  main : process
    variable l : line;
    procedure bitk(v : std_logic) is begin kd <= v; wait for 15 us; kc <= '0'; wait for 35 us; kc <= '1'; wait for 20 us; end;
    procedure key(c : integer) is variable v : std_logic_vector(7 downto 0) := std_logic_vector(to_unsigned(c, 8)); variable p : std_logic := '1'; begin
      bitk('0'); for i in 0 to 7 loop bitk(v(i)); p := p xor v(i); end loop; bitk(p); bitk('1'); wait for 60 us; end;
    procedure leds(s : string) is begin
      write(l, s & " "); for i in 17 downto 0 loop if ledr(i) = '1' then write(l, 1); else write(l, 0); end if; end loop; write(l, string'(" "));
      for i in 8 downto 0 loop if ledg(i) = '1' then write(l, 1); else write(l, 0); end if; end loop; writeline(f, l); end;
    procedure shot(s : string) is begin
      wait until falling_edge(vs); wait for 1 us; write(l, s); writeline(f, l); cap <= true; wait until falling_edge(vs); wait for 1 us; cap <= false; leds("LED"); end;
  begin
    wait for 1 ms; key(16#74#); key(16#12#); key(16#29#); key(16#5A#);        -- цифровой 6, левый Shift, пробел, Enter
    wait for 10 ms; leds("RST");
    if ledg(0) = '0' then wait until ledg(0) = '1'; end if;
    wait for 2 ms; snd <= true; wait for 3 ms; snd <= false;
    shot("SHOT1");
    ain <= to_signed(-9000, 16);
    key(16#F0#); key(16#74#); key(16#F0#); key(16#12#); key(16#F0#); key(16#29#); key(16#F0#); key(16#5A#); key(16#75#); -- отпустить, цифровой 8
    shot("SHOT2");
    stop <= true; wait for 1 us; assert false report "end" severity failure;
  end process;
end;
