-- Удвоение строк: родные строки в vga.a, строки VGA в vga.b, длительности импульсов в vga.t
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use std.textio.all;
entity tb_vga is generic (PENT : integer := 0); end;
architecture t of tb_vga is
  signal clk, sp : std_logic := '0'; signal stop : boolean := false; signal ce7, hs, vs, ls, vis, i_n : std_logic; signal va : std_logic_vector(16 downto 0); signal vd : std_logic_vector(7 downto 0) := x"00";
  signal col : std_logic_vector(3 downto 0); signal r, g, b : std_logic_vector(7 downto 0); signal h, v, bl, pc : std_logic;
begin
  sp <= '1' when PENT = 1 else '0';
  clk <= not clk after 17857 ps when not stop else '0';
  process (clk) begin if rising_edge(clk) then vd <= va(7 downto 0) xor va(13 downto 6); end if; end process;
  u : entity work.video port map (clk => clk, reset => '0', pent => sp, border => "101", page7 => '0', va => va, vd => vd, ce7 => ce7, q1_next => open,
    blk_next => open, int_n => i_n, color => col, hs => hs, vs => vs, line_start => ls, vis => vis);
  w : entity work.vga port map (clk, ce7, ls, hs, vs, vis, col, r, g, b, h, v, bl, pc);
  process (clk)
    file fa : text open write_mode is "vga.a"; file fb : text open write_mode is "vga.b"; file ft : text open write_mode is "vga.t";
    variable la, lb, lt : line; variable n, na, nb, hl, vl, fr : integer := 0; variable hd, vd1, pd : std_logic := '1';
    type lut is array (0 to 15) of character; constant X : lut := "0123456789ABCDEF";
  begin
    if rising_edge(clk) then
      n := n + 1;
      if ce7 = '1' then if vis = '1' then if col(2 downto 0) = "000" then write(la, string'("0")); else write(la, X(to_integer(unsigned(col)))); end if; na := 1; elsif na = 1 then writeline(fa, la); na := 0; end if; end if;
      if pc = '1' and pd = '0' then
        if bl = '1' then write(lb, X(to_integer(unsigned'((r(5) or g(5) or b(5)) & g(7) & r(7) & b(7))))); nb := 1; elsif nb = 1 then writeline(fb, lb); nb := 0; end if;
      end if; pd := pc;
      if h /= hd then write(lt, string'("h ")); if h = '1' then write(lt, 1); else write(lt, 0); end if; write(lt, string'(" ")); write(lt, n); writeline(ft, lt); hd := h; end if;
      if v /= vd1 then write(lt, string'("v ")); if v = '1' then write(lt, 1); else write(lt, 0); end if; write(lt, string'(" ")); write(lt, n); writeline(ft, lt); vd1 := v; if v = '0' then fr := fr + 1; end if; end if;
      if fr = 3 then stop <= true; end if;
    end if;
  end process;
end;
