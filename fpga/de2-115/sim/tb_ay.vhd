-- AY: команды из ay.txt («0 регистр значение» — запись, «1 n 0» — n шагов), громкости каналов в ay.out
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use std.textio.all;
entity tb_ay is end;
architecture t of tb_ay is
  signal clk, ce, ws, wd : std_logic := '0'; signal d, q : std_logic_vector(7 downto 0) := x"00"; signal a, b, c : unsigned(7 downto 0);
begin
  u : entity work.ay8912 port map (clk => clk, ce => ce, reset => '0', wr_sel => ws, wr_dat => wd, d => d, q => q, a => a, b => b, c => c);
  process
    file f, g : text; variable l, o : line; variable k, x, y : integer;
    procedure tick is begin wait for 5 ns; clk <= '1'; wait for 5 ns; clk <= '0'; end;
  begin
    file_open(f, "ay.txt", read_mode); file_open(g, "ay.out", write_mode);
    while not endfile(f) loop
      readline(f, l); read(l, k); read(l, x); read(l, y);
      if k = 0 then
        d <= std_logic_vector(to_unsigned(x, 8)); ws <= '1'; tick; ws <= '0';
        d <= std_logic_vector(to_unsigned(y, 8)); wd <= '1'; tick; wd <= '0'; tick;
        write(o, string'("r ")); write(o, to_integer(unsigned(q))); writeline(g, o);
      else
        for i in 1 to x loop
          ce <= '1'; tick; ce <= '0'; tick; tick;
          write(o, to_integer(a)); write(o, string'(" ")); write(o, to_integer(b)); write(o, string'(" ")); write(o, to_integer(c)); writeline(g, o);
        end loop;
      end if;
    end loop;
    file_close(g); wait;
  end process;
end;
