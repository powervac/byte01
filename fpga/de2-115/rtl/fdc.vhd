-- КР1818ВГ93 и регистр Beta Disk (#FF). Поведение и времена — как в web/fdc.js: диск отдаёт байты без ожидания.
-- Образ TRD лежит во внешнем ОЗУ: дисковод & цилиндр & сторона & сектор & байт.
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity fdc is
  port (clk, reset, tick : in std_logic;                    -- tick = 3,5 МГц
        rd, wr, beta, acc : in std_logic;                   -- начало чтения или записи порта, один такт; beta = порт #FF (rd всё время чтения); acc = идёт обращение к ВГ93
        rg : in std_logic_vector(1 downto 0); d : in std_logic_vector(7 downto 0); q : out std_logic_vector(7 downto 0);
        nca, ncb : in std_logic_vector(6 downto 0);         -- число цилиндров на дисках A и B, 0 = диска нет
        mreq, mwe : out std_logic; ma : out std_logic_vector(20 downto 0); md : out std_logic_vector(7 downto 0);
        mq : in std_logic_vector(7 downto 0); mack : in std_logic;
        busy : out std_logic);
end;
architecture rtl of fdc is
  subtype byte is std_logic_vector(7 downto 0);
  type tcyl is array (0 to 3) of unsigned(6 downto 0);
  signal cyl : tcyl := (others => (others => '0'));
  signal track, sector, data : unsigned(7 downto 0) := x"00"; signal st, sys, cmd, nxt : byte := x"00";
  signal mode : integer range 0 to 4 := 0;                  -- 0 нет, 1 чтение, 2 запись, 3 адрес, 4 запись дорожки
  signal typ1, intrq, trk, up : std_logic := '0';           -- trk: чтение дорожки (отдаётся #4E)
  signal pos, len : unsigned(12 downto 0) := (others => '0'); signal idx : unsigned(3 downto 0) := x"0";
  signal tk : integer range 0 to 3 := 0;                    -- что отсчитывает таймер: 1 шаг головки, 2 сектор не найден, 3 запись дорожки
  signal tm, idle, rot : unsigned(19 downto 0) := (others => '0');
  signal need, req, we, fill, wany : std_logic := '0'; signal fa : unsigned(11 downto 0) := (others => '0');
  signal fc : unsigned(6 downto 0) := (others => '0'); signal fs, fd : std_logic := '0';
  -- номер цилиндра и стороны, записанные при разметке: признак, цилиндр, сторона. По ним TR-DOS узнаёт, двухсторонний ли дисковод
  type tids is array (0 to 511) of std_logic_vector(16 downto 0); signal ids : tids := (others => (others => '0'));
  signal ia, iwa, sw : std_logic_vector(8 downto 0) := (others => '0'); signal iq, iwd : std_logic_vector(16 downto 0) := (others => '0');
  signal iwe : std_logic := '0'; signal wid : integer range 0 to 4 := 0; signal icyl, iside, wcyl : byte := x"00";
  signal drv : integer range 0 to 3; signal side, have : std_logic; signal nc : unsigned(6 downto 0);
begin
  drv <= to_integer(unsigned(sys(1 downto 0))); side <= not sys(4);
  nc <= unsigned(nca) when drv = 0 else unsigned(ncb) when drv = 1 else "0000000";
  have <= '0' when nc = 0 else '1';
  mreq <= req; mwe <= we; busy <= '1' when mode /= 0 else '0';
  ia <= sys(0) & std_logic_vector(cyl(drv)) & side;
  icyl <= iq(15 downto 8) when iq(16) = '1' else '0' & std_logic_vector(cyl(drv));
  iside <= iq(7 downto 0) when iq(16) = '1' else "0000000" & side;
  process (clk) begin
    if rising_edge(clk) then iq <= ids(to_integer(unsigned(ia))); if iwe = '1' then ids(to_integer(unsigned(iwa))) <= iwd; end if; end if;
  end process;
  process (clk)
    variable s : byte; variable c : unsigned(7 downto 0); variable sc : unsigned(7 downto 0); variable lim : unsigned(19 downto 0);
    procedure finish(v : byte) is begin st <= v; mode <= 0; intrq <= '1'; tk <= 0; end;
    procedure next_byte is                                  -- сектор кончился или идёт дальше
    begin
      if pos + 1 >= len then
        if mode = 3 or trk = '1' or cmd(4) = '0' then finish(x"00");
        else                                                -- несколько секторов подряд
          sector <= sector + 1;
          if sector >= 1 and sector <= 15 then pos <= (others => '0'); need <= '1'; else finish(x"10"); end if;
        end if;
      else pos <= pos + 1; need <= '1'; end if;
    end;
  begin
    if rising_edge(clk) then
      iwe <= '0';                                           -- диска нет: разметка забывается
      if (sw(8) = '0' and nca = "0000000") or (sw(8) = '1' and ncb = "0000000") then iwe <= '1'; iwa <= sw; iwd <= (others => '0'); end if;
      sw <= std_logic_vector(unsigned(sw) + 1);
      if tick = '1' then
        if rot = 699999 then rot <= (others => '0'); else rot <= rot + 1; end if;
        if acc = '1' and (rg = "00" or rg = "11") then idle <= (others => '0');   -- цикл может быть растянут видеоконтроллером
        elsif idle /= 1048575 then idle <= idle + 1; end if;
        if tk /= 0 and not (acc = '1' and rg = "00" and (tm = 699999 or (tk = 1 and tm = 10499))) then   -- отсчёт с конца цикла самой команды; другие обращения его не держат
          if tm = 0 then
            case tk is
              when 1 => st(0) <= '0'; intrq <= '1'; tk <= 0;
              when 2 => finish(x"10");
              when others => finish(x"00"); end case;
          else tm <= tm - 1; end if;
        end if;
      end if;

      -- обмен с внешним ОЗУ
      if req = '1' then
        if mack = '1' then
          req <= '0'; if we = '0' then nxt <= mq; end if;
          if fill = '1' then fa <= fa + 1; if fa = 4095 then fill <= '0'; end if; end if;
        end if;
      elsif fill = '1' then
        req <= '1'; we <= '1'; ma <= fd & std_logic_vector(fc) & fs & std_logic_vector(fa); md <= x"E5";
      elsif need = '1' then
        need <= '0';
        if mode = 1 and trk = '0' then
          req <= '1'; we <= '0';
          sc := sector - 1; ma <= sys(0) & std_logic_vector(cyl(drv)) & side & std_logic_vector(sc(3 downto 0)) & std_logic_vector(pos(7 downto 0));
        end if;
      end if;

      if rd = '1' and beta = '1' then
        lim := shift_left(resize(len - pos + 2, 20), 7) - shift_left(resize(len - pos + 2, 20), 4);      -- 112 тактов на байт
        s := "00111111"; s(7) := intrq; if mode /= 0 then s(6) := st(1); end if;
        if (mode = 1 or mode = 2 or mode = 3) and idle > lim then
          if mode = 3 then finish(x"00"); else finish(x"04"); end if; s := "10111111";
        elsif mode = 4 and wany = '0' and idle > 336 then finish(x"04"); s := "10111111"; end if;
        q <= s;
      elsif rd = '1' then
        case rg is
          when "00" =>
            intrq <= '0'; s := st; if have = '0' then s(7) := '1'; end if;
            if typ1 = '1' then
              s(2 downto 1) := "00"; if cyl(drv) = 0 then s(2) := '1'; end if;
              if have = '1' and rot < 14000 then s(1) := '1'; end if;
            end if;
            q <= s;
          when "01" => q <= std_logic_vector(track);
          when "10" => q <= std_logic_vector(sector);
          when others =>
            idle <= (others => '0'); q <= std_logic_vector(data);
            if mode = 1 or mode = 3 then
              if mode = 1 and trk = '1' then s := x"4E"; elsif mode = 1 then s := nxt;
              else
                case to_integer(pos(2 downto 0)) is
                  when 0 => s := icyl; when 1 => s := iside;
                  when 2 => s := std_logic_vector("0000" & idx + 1); when 3 => s := x"01"; when others => s := x"00"; end case;
              end if;
              q <= s; data <= unsigned(s); next_byte;
            end if;
        end case;
      elsif wr = '1' and beta = '1' then
        if d(2) = '0' and sys(2) = '1' then mode <= 0; tk <= 0; st <= x"00"; intrq <= '0'; end if;
        sys <= d;
      elsif wr = '1' then
        case rg is
          when "00" =>
            idle <= (others => '0');
            if d(7 downto 4) = "1101" then                  -- прервать
              mode <= 0; tk <= 0; typ1 <= '1'; if d(3) = '1' then intrq <= '1'; end if;   -- #D8: INTRQ сразу, на этом держится FORMAT
              if st(0) = '1' then st(0) <= '0'; else st <= x"00"; end if;
            elsif st(0) = '1' and mode /= 0 then null;
            else
              intrq <= '0'; cmd <= d; tk <= 0; trk <= '0';
              if d(7) = '0' then                            -- тип I: позиционирование
                typ1 <= '1'; c := '0' & cyl(drv); sc := track;
                case d(6 downto 4) is
                  when "000" => c := x"00"; sc := x"00";
                  when "001" => c := c + data - track; sc := data;
                    if data < track and track - data > '0' & cyl(drv) then c := x"00"; elsif data > track and data - track > 85 then c := to_unsigned(85, 8); end if;
                  when others =>
                    if d(6) = '1' then up <= not d(5); end if;
                    if (d(6) = '1' and d(5) = '0') or (d(6) = '0' and up = '1') then c := c + 1; if d(4) = '1' then sc := sc + 1; end if;
                    else if c /= 0 then c := c - 1; end if; if d(4) = '1' then sc := sc - 1; end if; end if;
                end case;
                if c > 85 then c := to_unsigned(85, 8); end if;
                cyl(drv) <= c(6 downto 0); track <= sc;
                s := x"01"; if have = '0' then s(7) := '1'; elsif d(2) = '1' and c /= sc then s(4) := '1'; end if;
                if c = 0 then s(2) := '1'; end if; s(5) := d(3); st <= s;
                tk <= 1; tm <= to_unsigned(10499, 20);
              else
                typ1 <= '0'; pos <= (others => '0');
                if have = '0' then st <= x"80"; mode <= 0;
                elsif d(6) = '0' then                       -- чтение и запись сектора
                  if sector >= 1 and sector <= 16 and unsigned(icyl) = track and cyl(drv) < nc then
                    st <= x"03"; len <= to_unsigned(256, 13); if d(5) = '0' then mode <= 1; need <= '1'; else mode <= 2; end if;
                  else st <= x"01"; mode <= 0; tk <= 2; tm <= to_unsigned(699999, 20); end if;
                elsif d(5) = '0' then                       -- чтение адреса
                  mode <= 3; st <= x"03"; len <= to_unsigned(6, 13); idx <= idx + 1; sector <= unsigned(icyl);
                elsif d(4) = '0' then mode <= 1; trk <= '1'; st <= x"03"; len <= to_unsigned(6250, 13);
                else mode <= 4; wany <= '0'; wid <= 0; st <= x"03"; len <= (others => '0'); fc <= cyl(drv); fs <= side; fd <= sys(0); tk <= 3; tm <= to_unsigned(699999, 20); end if;
              end if;
            end if;
          when "01" => if st(0) = '0' or mode = 0 then track <= unsigned(d); end if;
          when "10" => if st(0) = '0' or mode = 0 then sector <= unsigned(d); end if;
          when others =>
            idle <= (others => '0'); data <= unsigned(d);
            if mode = 2 then
              req <= '1'; we <= '1'; md <= d;
              sc := sector - 1; ma <= sys(0) & std_logic_vector(cyl(drv)) & side & std_logic_vector(sc(3 downto 0)) & std_logic_vector(pos(7 downto 0));
              next_byte;
            elsif mode = 4 then
              if wany = '0' and fc < nc then fill <= '1'; fa <= (others => '0'); end if;
              case wid is                                   -- поле адреса: #F5 #FE, цилиндр, сторона
                when 0 => if d = x"F5" then wid <= 1; end if;
                when 1 => if d = x"FE" then wid <= 2; elsif d /= x"F5" then wid <= 0; end if;
                when 2 => wcyl <= d; wid <= 3;
                when 3 => iwe <= '1'; iwa <= fd & std_logic_vector(fc) & fs; iwd <= '1' & wcyl & d; wid <= 4;
                when others => null; end case;
              wany <= '1'; pos <= pos + 1; if pos = 7250 then finish(x"00"); end if;
            end if;
        end case;
      end if;
      if reset = '1' then
        cyl <= (others => (others => '0')); track <= x"00"; sector <= x"01"; data <= x"00"; st <= x"00"; sys <= x"00"; cmd <= x"00";
        mode <= 0; typ1 <= '0'; intrq <= '0'; tk <= 0; up <= '1'; need <= '0'; trk <= '0'; idx <= x"F"; rot <= (others => '0');
      end if;
    end if;
  end process;
end;
