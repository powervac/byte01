-- КР580ВИ53 (DD68). Входы G0..G2 на плате подтянуты к 1, поэтому режимы 1 и 5 никогда не запускаются.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity pit8253 is
  port (clk, ce : in std_logic;                          -- ce: спад CLK счётчиков (3,5 МГц)
        wr, rd_end : in std_logic;                       -- импульсы в один такт clk: запись; конец чтения
        a : in std_logic_vector(1 downto 0); d : in std_logic_vector(7 downto 0);
        q : out std_logic_vector(7 downto 0); o : out std_logic_vector(2 downto 0));
end;
architecture rtl of pit8253 is
  function dec1(x : unsigned(15 downto 0); bcd : std_logic) return unsigned is
    variable r : unsigned(15 downto 0) := x; variable b : boolean := true;
  begin
    if bcd = '0' then return x - 1; end if;
    for i in 0 to 3 loop
      if b then
        if r(4*i+3 downto 4*i) = 0 then r(4*i+3 downto 4*i) := "1001";
        else r(4*i+3 downto 4*i) := r(4*i+3 downto 4*i) - 1; b := false; end if;
      end if;
    end loop;
    return r;
  end;
  type byte3 is array (0 to 2) of std_logic_vector(7 downto 0);
  signal qq : byte3;
begin
  g : for n in 0 to 2 generate
    signal mode : std_logic_vector(2 downto 0) := "011";
    signal rw : std_logic_vector(1 downto 0) := "11";
    signal bcd, wflip, rflip, ready, load, run, first, latched, outp, fired : std_logic := '0';
    signal cr, cnt, ol : unsigned(15 downto 0) := (others => '0');
    signal lsb : std_logic_vector(7 downto 0) := (others => '0');
    signal sel : std_logic;
    signal rv : unsigned(15 downto 0);
  begin
    sel <= '1' when unsigned(a) = n else '0';
    o(n) <= outp;
    rv <= ol when latched = '1' else cnt;
    qq(n) <= std_logic_vector(rv(15 downto 8)) when rw = "10" or (rw = "11" and rflip = '1') else std_logic_vector(rv(7 downto 0));
    process (clk)
      variable c1, c2 : unsigned(15 downto 0);
    begin
      if rising_edge(clk) then
        if ce = '1' and ready = '1' then
          c1 := dec1(cnt, bcd); c2 := dec1(c1, bcd);
          if load = '1' then
            cnt <= cr; load <= '0'; run <= '1'; first <= '1';
          elsif run = '1' then
            first <= '0';
            case mode is
              when "000" => cnt <= c1; if c1 = 0 then outp <= '1'; end if;
              when "010" | "110" =>                      -- делитель: один такт нуля
                if c1 = 1 then outp <= '0'; end if;
                if cnt = 1 then cnt <= cr; outp <= '1'; else cnt <= c1; end if;
              when "011" | "111" =>                      -- меандр; нечётное N: (N+1)/2 единица, (N-1)/2 ноль
                if first = '1' and cr(0) = '1' then
                  if outp = '1' then cnt <= c1;
                    if c1 = 0 then cnt <= cr; outp <= '0'; first <= '1'; end if;
                  else
                    c2 := dec1(c2, bcd);
                    if c2 = 0 then cnt <= cr; outp <= '1'; first <= '1'; else cnt <= c2; end if;
                  end if;
                elsif c2 = 0 then cnt <= cr; outp <= not outp; first <= '1';
                else cnt <= c2; end if;
              when "100" =>                              -- один импульс после счёта
                cnt <= c1; outp <= '1';
                if c1 = 0 and fired = '0' then outp <= '0'; fired <= '1'; end if;
              when others => null;
            end case;
          end if;
        end if;
        if rd_end = '1' and sel = '1' then
          if rw = "11" then rflip <= not rflip; if rflip = '1' then latched <= '0'; end if;
          else latched <= '0'; end if;
        end if;
        if wr = '1' and a = "11" and unsigned(d(7 downto 6)) = n then
          if d(5 downto 4) = "00" then
            if latched = '0' then ol <= cnt; latched <= '1'; end if;
          else
            rw <= d(5 downto 4); mode <= d(3 downto 1); bcd <= d(0);
            wflip <= '0'; rflip <= '0'; latched <= '0'; ready <= '0'; run <= '0'; load <= '0'; fired <= '0';
            if d(3 downto 1) = "000" then outp <= '0'; else outp <= '1'; end if;
          end if;
        elsif wr = '1' and sel = '1' then
          if rw = "11" and wflip = '0' then
            lsb <= d; wflip <= '1';
            if mode = "000" then run <= '0'; end if;
          else
            wflip <= '0';
            case rw is
              when "01" => cr <= x"00" & unsigned(d);
              when "10" => cr <= unsigned(d) & x"00";
              when others => cr <= unsigned(d) & unsigned(lsb);
            end case;
            ready <= '1';
            -- режимы 2 и 3 берут новое число в конце периода, остальные сразу
            if run = '0' or mode = "000" or mode = "100" then
              load <= '1'; fired <= '0';
              if mode = "000" then outp <= '0'; end if;
            end if;
          end if;
        end if;
      end if;
    end process;
  end generate;
  q <= qq(0) when a = "00" else qq(1) when a = "01" else qq(2) when a = "10" else x"FF";
end;
