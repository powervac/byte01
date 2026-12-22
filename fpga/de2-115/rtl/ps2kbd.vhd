-- Клавиатура PS/2 (набор кодов 2) -> матрица «Байта» 8x8. Соответствие клавиш — KEYMAP из web/byte01.js.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity ps2kbd is
  port (clk, reset, ps2_clk, ps2_dat : in std_logic;
        kbd : out std_logic_vector(63 downto 0);          -- ряд*8+бит, 0 = нажата
        joy : out std_logic_vector(4 downto 0);           -- цифровой блок: 5 или 0 огонь, 8, 2, 4, 6
        f12 : out std_logic;
        menu : out std_logic_vector(11 downto 0));        -- Del, T, S, F11, PgDn, PgUp, Esc, Enter, вправо, влево, вниз, вверх
end;
architecture rtl of ps2kbd is
  signal cs, ds : std_logic_vector(2 downto 0) := "111";
  signal flt : unsigned(6 downto 0) := (others => '0');
  signal cf, cfd : std_logic := '1';
  signal sh : std_logic_vector(10 downto 0) := (others => '1');
  signal n : unsigned(3 downto 0) := "0000";
  signal tmo : unsigned(16 downto 0) := (others => '0');
  signal ext, rel : std_logic := '0';
  signal k : std_logic_vector(255 downto 0) := (others => '0');   -- 0..127 обычные, 128..255 с E0
  signal skip : unsigned(2 downto 0) := "000";
begin
  process (clk)
    variable c : std_logic_vector(7 downto 0); variable s : std_logic_vector(10 downto 0); variable p : std_logic;
  begin
    if rising_edge(clk) then
      cs <= cs(1 downto 0) & ps2_clk; ds <= ds(1 downto 0) & ps2_dat;
      if cs(2) = cf then flt <= (others => '0');
      else flt <= flt + 1; if flt = 127 then cf <= cs(2); end if; end if;
      cfd <= cf; tmo <= tmo + 1;
      if tmo = 131071 then n <= "0000"; end if;            -- 4,7 мс без тактов: начать байт заново
      if cfd = '1' and cf = '0' then
        tmo <= (others => '0');
        s := ds(2) & sh(10 downto 1); sh <= s;
        if n = 10 then
          n <= "0000"; c := s(8 downto 1);
          p := s(9); for i in 0 to 7 loop p := p xor c(i); end loop;
          if s(0) = '0' and s(10) = '1' and p = '1' then
            if skip /= 0 then skip <= skip - 1;
            elsif c = x"E1" then skip <= "111";             -- Pause: 8 байт, пропустить
            elsif c = x"E0" then ext <= '1';
            elsif c = x"F0" then rel <= '1';
            else
              if c(7) = '0' then k(to_integer(unsigned'(ext & unsigned(c(6 downto 0))))) <= not rel; end if;
              if c = x"AA" or c = x"FC" then k <= (others => '0'); end if;   -- клавиатуру подключили заново
              ext <= '0'; rel <= '0';
            end if;
          end if;
        else n <= n + 1; end if;
      end if;
      if reset = '1' then k <= (others => '0'); ext <= '0'; rel <= '0'; skip <= "000"; n <= "0000"; end if;
    end if;
  end process;

  process (k)
    variable m : std_logic_vector(63 downto 0);
    procedure key(code : integer; row, bitn : integer) is
    begin if k(code) = '1' then m(row*8 + bitn) := '0'; end if; end;
    procedure two(code : integer; row1, bit1, row2, bit2 : integer) is
    begin if k(code) = '1' then m(row1*8 + bit1) := '0'; m(row2*8 + bit2) := '0'; end if; end;
    constant E : integer := 128;
  begin
    m := (others => '1');
    key(16#12#,0,0); key(16#59#,0,0); key(16#14#,7,1); key(E+16#14#,7,1);                -- Shift = CS, Ctrl = SS
    key(16#1A#,0,1); key(16#22#,0,2); key(16#21#,0,3); key(16#2A#,0,4); key(16#49#,0,7);  -- Z X C V .
    key(16#1C#,1,0); key(16#1B#,1,1); key(16#23#,1,2); key(16#2B#,1,3); key(16#34#,1,4);  -- A S D F G
    key(16#4E#,1,5); key(16#52#,1,7);                                                    -- - '
    key(16#15#,2,0); key(16#1D#,2,1); key(16#24#,2,2); key(16#2D#,2,3); key(16#2C#,2,4);  -- Q W E R T
    key(16#16#,3,0); key(16#1E#,3,1); key(16#26#,3,2); key(16#25#,3,3); key(16#2E#,3,4);  -- 1..5
    key(16#45#,4,0); key(16#46#,4,1); key(16#3E#,4,2); key(16#3D#,4,3); key(16#36#,4,4);  -- 0 9 8 7 6
    key(16#5D#,4,5); key(16#5B#,4,7);                                                    -- \ ]
    key(16#4D#,5,0); key(16#44#,5,1); key(16#43#,5,2); key(16#3C#,5,3); key(16#35#,5,4);  -- P O I U Y
    key(16#55#,5,5); key(16#54#,5,7);                                                    -- = [
    key(16#5A#,6,0); key(E+16#5A#,6,0); key(16#4B#,6,1); key(16#42#,6,2); key(16#3B#,6,3); key(16#33#,6,4);
    key(16#4C#,6,7);                                                                     -- ;
    key(16#29#,7,0); key(16#3A#,7,2); key(16#31#,7,3); key(16#32#,7,4); key(16#41#,7,7);  -- пробел M N B ,
    two(16#66#,0,0,4,0); two(E+16#6B#,0,0,3,4); two(E+16#72#,0,0,4,4);                    -- Backspace, влево, вниз
    two(E+16#75#,0,0,4,3); two(E+16#74#,0,0,4,2); two(16#76#,0,0,7,0);                    -- вверх, вправо, Esc
    two(16#58#,0,0,3,1); two(16#0D#,0,0,7,1); two(E+16#70#,0,0,3,0);                      -- Caps Lock, Tab, Insert
    two(E+16#6C#,0,0,3,2); two(E+16#69#,0,0,3,3); two(16#0E#,0,0,4,1);                    -- Home, End, `
    two(16#11#,7,1,0,1); two(E+16#11#,7,1,5,0);                                          -- левый и правый Alt
    kbd <= m;
  end process;
  joy <= (k(16#73#) or k(16#70#)) & k(16#75#) & k(16#72#) & k(16#6B#) & k(16#74#);
  f12 <= k(16#07#);
  menu <= k(128+16#71#) & k(16#2C#) & k(16#1B#) & k(16#78#) & k(128+16#7A#) & k(128+16#7D#) & k(16#76#) & (k(16#5A#) or k(128+16#5A#)) &
          k(128+16#74#) & k(128+16#6B#) & k(128+16#72#) & k(128+16#75#);
end;
