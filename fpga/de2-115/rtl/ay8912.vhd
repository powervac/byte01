-- AY-3-8912. ce: 1,75 МГц / 8. Громкости по таблице эмулятора (web/byte01.js, AY_VOL), 0..255.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity ay8912 is
  port (clk, ce, reset : in std_logic;
        wr_sel, wr_dat : in std_logic;                   -- импульсы: #FFFD, #BFFD
        d : in std_logic_vector(7 downto 0); q : out std_logic_vector(7 downto 0);
        a, b, c : out unsigned(7 downto 0);
        st_load : in std_logic := '0'; st : in std_logic_vector(131 downto 0) := (others => '0'));  -- только для модели
end;
architecture rtl of ay8912 is
  type regs is array (0 to 15) of std_logic_vector(7 downto 0);
  signal r : regs := (others => (others => '0'));
  signal sel : unsigned(3 downto 0) := "0000";
  type c12 is array (0 to 2) of unsigned(11 downto 0);
  signal tc : c12 := (others => (others => '0'));
  signal t : std_logic_vector(2 downto 0) := "000";
  signal nc : unsigned(4 downto 0) := "00000";
  signal lfsr : std_logic_vector(16 downto 0) := (0 => '1', others => '0');
  signal ec : unsigned(15 downto 0) := (others => '0');
  signal ep : unsigned(3 downto 0) := "0000";
  signal hold, half, att : std_logic := '0';
  signal held, ev : unsigned(3 downto 0) := "0000";
  type vt is array (0 to 15) of integer range 0 to 255;
  constant VOL : vt := (0,3,5,7,11,16,22,35,43,67,90,115,145,175,216,255);
  function mask(n : unsigned(3 downto 0)) return std_logic_vector is
  begin
    case to_integer(n) is
      when 1 | 3 | 5 | 13 => return x"0F";
      when 6 | 8 | 9 | 10 => return x"1F";
      when others => return x"FF";
    end case;
  end;
  function atl(x, y : unsigned) return boolean is   -- период 0 работает как 1
  begin return x + 1 >= y; end;
begin
  -- порты A и B: выход — читается регистр, вход — свободные ножки с подтяжкой к 1
  q <= x"FF" when (sel = 14 and r(7)(6) = '0') or (sel = 15 and r(7)(7) = '0') else r(to_integer(sel));
  ev <= held when hold = '1' else ep when att = '1' else not ep;
  process (clk)
    variable s : std_logic_vector(7 downto 0);
  begin
    if rising_edge(clk) then
      if ce = '1' then
        for i in 0 to 2 loop
          if atl(tc(i), unsigned(r(2*i+1)(3 downto 0)) & unsigned(r(2*i))) then tc(i) <= (others => '0'); t(i) <= not t(i);
          else tc(i) <= tc(i) + 1; end if;
        end loop;
        half <= not half;
        if half = '1' then
          if atl(nc, unsigned(r(6)(4 downto 0))) then
            nc <= "00000"; lfsr <= (lfsr(0) xor lfsr(3)) & lfsr(16 downto 1);
          else nc <= nc + 1; end if;
          if atl(ec, unsigned(r(12)) & unsigned(r(11))) then
            ec <= (others => '0');
            if hold = '0' then
              ep <= ep + 1;
              if ep = 15 then
                s := r(13);
                if s(3) = '0' then hold <= '1'; held <= "0000";
                elsif s(0) = '1' then hold <= '1'; held <= (others => s(2) xor s(1));
                elsif s(1) = '1' then att <= not att; end if;
              end if;
            end if;
          else ec <= ec + 1; end if;
        end if;
      end if;
      if wr_sel = '1' then sel <= unsigned(d(3 downto 0)); end if;
      if wr_dat = '1' then
        r(to_integer(sel)) <= d and mask(sel);
        if sel = 13 then ep <= "0000"; ec <= (others => '0'); hold <= '0'; att <= d(2); end if;
      end if;
      if st_load = '1' then
        for i in 0 to 15 loop r(i) <= st(8*i + 7 downto 8*i); end loop; sel <= unsigned(st(131 downto 128));
      end if;
      if reset = '1' then r <= (others => (others => '0')); sel <= "0000"; hold <= '0'; end if;
    end if;
  end process;
  process (clk)
    variable v : unsigned(3 downto 0);
    type o3 is array (0 to 2) of unsigned(7 downto 0); variable o : o3;
  begin
    if rising_edge(clk) then
      for i in 0 to 2 loop
        if r(8+i)(4) = '1' then v := ev; else v := unsigned(r(8+i)(3 downto 0)); end if;
        if (t(i) or r(7)(i)) = '1' and (lfsr(0) or r(7)(i+3)) = '1' then o(i) := to_unsigned(VOL(to_integer(v)), 8);
        else o(i) := (others => '0'); end if;
      end loop;
      a <= o(0); b <= o(1); c <= o(2);
    end if;
  end process;
end;
