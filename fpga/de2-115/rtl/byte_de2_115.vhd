-- Верхний уровень для Terasic DE2-115
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity byte_de2_115 is
  port (CLOCK_50 : in std_logic;
        KEY : in std_logic_vector(3 downto 0); SW : in std_logic_vector(17 downto 0);
        LEDR : out std_logic_vector(17 downto 0); LEDG : out std_logic_vector(8 downto 0);
        VGA_R, VGA_G, VGA_B : out std_logic_vector(7 downto 0);
        VGA_HS, VGA_VS, VGA_CLK, VGA_BLANK_N, VGA_SYNC_N : out std_logic;
        PS2_CLK, PS2_DAT : in std_logic;
        I2C_SCLK : out std_logic; I2C_SDAT : inout std_logic;
        AUD_XCK, AUD_BCLK, AUD_DACLRCK, AUD_ADCLRCK, AUD_DACDAT : out std_logic; AUD_ADCDAT : in std_logic;
        SD_CLK, SD_CMD : out std_logic; SD_DAT : inout std_logic_vector(3 downto 0);
        SRAM_ADDR : out std_logic_vector(19 downto 0); SRAM_DQ : inout std_logic_vector(15 downto 0);
        SRAM_CE_N, SRAM_OE_N, SRAM_WE_N, SRAM_LB_N, SRAM_UB_N : out std_logic);
end;
architecture rtl of byte_de2_115 is
  component altpll
    generic (operation_mode : string; inclk0_input_frequency : natural; clk0_multiply_by, clk0_divide_by, clk0_duty_cycle : natural;
             clk0_phase_shift : string; compensate_clock : string; intended_device_family : string; lpm_type : string;
             pll_type : string; width_clock : natural; port_locked : string);
    port (inclk : in std_logic_vector(1 downto 0); clk : out std_logic_vector(4 downto 0); locked : out std_logic);
  end component;
  signal pin : std_logic_vector(1 downto 0); signal pck : std_logic_vector(4 downto 0);
  signal clk, locked : std_logic;
  signal por : unsigned(19 downto 0) := (others => '0');
  signal rs : std_logic_vector(2 downto 0) := "111"; signal reset, f12 : std_logic := '1';
  signal s1, s2 : std_logic_vector(17 downto 0) := (others => '0');
  signal m128, pent, coldrst : std_logic := '0';
  signal ce7, hs, vs, vis, ls, beep, tapeout, ear, stb, sdl, bad : std_logic;
  signal color : std_logic_vector(3 downto 0); signal pit : std_logic_vector(2 downto 0);
  signal kbd : std_logic_vector(63 downto 0); signal joy : std_logic_vector(4 downto 0); signal pg : std_logic_vector(5 downto 0);
  signal menu, paper, beta, dosrst, s_rst, s_dos, sact, fbusy, sd_cs, freq, fwe, fack, sreq, swe, sack, dwr, x_oe, srst : std_logic := '0';
  signal scnt : unsigned(3 downto 0) := "0000"; signal mkeys : std_logic_vector(11 downto 0); signal cmix : std_logic_vector(3 downto 0);
  signal fa, sa : std_logic_vector(20 downto 0); signal fd, sd, mq, t_q : std_logic_vector(7 downto 0); signal nca, ncb : std_logic_vector(6 downto 0);
  signal t_a : std_logic_vector(9 downto 0); signal hl : std_logic_vector(4 downto 0); signal x_do : std_logic_vector(15 downto 0); signal pit_m : std_logic_vector(2 downto 0);
  signal a, b, c : unsigned(7 downto 0); signal l, r, inl : signed(15 downto 0); signal lr, not_sw4 : std_logic;
begin
  pin <= '0' & CLOCK_50; clk <= pck(0);
  u_pll : altpll                                             -- 50 * 14 / 25 = 28 МГц
    generic map (operation_mode => "NORMAL", inclk0_input_frequency => 20000, clk0_multiply_by => 14, clk0_divide_by => 25,
      clk0_duty_cycle => 50, clk0_phase_shift => "0", compensate_clock => "CLK0", intended_device_family => "Cyclone IV E",
      lpm_type => "altpll", pll_type => "AUTO", width_clock => 5, port_locked => "PORT_USED")
    port map (inclk => pin, clk => pck, locked => locked);

  -- сброс: включение питания, KEY0 или F12, не короче 37 мс. Режимы читаются только во время сброса
  process (clk, locked) begin
    if locked = '0' then por <= (others => '0'); reset <= '1';
    elsif rising_edge(clk) then
      rs <= rs(1 downto 0) & (not KEY(0)); s1 <= SW; s2 <= s1;
      if s_rst = '1' then dosrst <= s_dos; elsif rs(2) = '1' or f12 = '1' then dosrst <= '0'; end if;
      if rs(2) = '1' or f12 = '1' or s_rst = '1' then por <= (others => '0'); reset <= '1';
      elsif por = 1048575 then reset <= '0';
      else por <= por + 1; reset <= '1'; end if;
      if reset = '1' then m128 <= not s2(0); pent <= s2(1); beta <= not s2(5); end if;
    end if;
  end process;
  coldrst <= not locked;
  process (clk, locked) begin                                -- служебный процессор KEY0 не сбрасывает: диски остаются
    if locked = '0' then scnt <= "0000"; srst <= '1';
    elsif rising_edge(clk) then if scnt = 15 then srst <= '0'; else scnt <= scnt + 1; end if; end if;
  end process;

  u_core : entity work.byte_core port map (clk => clk, reset => reset, m128 => m128, pent => pent, compat => s2(2),
    kbd => kbd, joy => joy, ear => ear, ce7 => ce7, color => color, hs => hs, vs => vs, vis => vis, line_start => ls,
    beep => beep, tapeout => tapeout, pit_o => pit, ay_a => a, ay_b => b, ay_c => c, page => pg, paper => paper,
    pause => menu, beta => beta, dosrst => dosrst, nca => nca, ncb => ncb, fm_req => freq, fm_we => fwe, fm_a => fa, fm_d => fd, fm_q => mq,
    fm_ack => fack, fbusy => fbusy,
    t_int => open, t_m1 => open, t_cen => open, t_a => open);
  -- дисковод: служебный процессор читает карту в ОЗУ платы, ВГ93 работает с образом там
  dwr <= freq and fwe and fack;
  u_svc : entity work.svc port map (clk => clk, reset => srst, keys => mkeys, sd_clk => SD_CLK, sd_cs_n => sd_cs, sd_mosi => SD_CMD, sd_miso => SD_DAT(0),
    mreq => sreq, mwe => swe, ma => sa, md => sd, mq => mq, mack => sack, dwr => dwr, dwa => fa(20 downto 8), nca => nca, ncb => ncb,
    menu => menu, rst => s_rst, rst_dos => s_dos, act => sact, t_a => t_a, t_q => t_q, hl => hl);
  SD_DAT(0) <= 'Z'; SD_DAT(1) <= 'Z'; SD_DAT(2) <= 'Z'; SD_DAT(3) <= sd_cs;
  u_mem : entity work.sram8 port map (clk => clk, freq => freq, fwe => fwe, fa => fa, fd => fd, fack => fack, sreq => sreq, swe => swe, sa => sa, sd => sd,
    sack => sack, q => mq, x_a => SRAM_ADDR, x_do => x_do, x_oe => x_oe, x_di => SRAM_DQ, x_we_n => SRAM_WE_N, x_oe_n => SRAM_OE_N, x_lb_n => SRAM_LB_N, x_ub_n => SRAM_UB_N);
  SRAM_DQ <= x_do when x_oe = '1' else (others => 'Z'); SRAM_CE_N <= '0';
  u_osd : entity work.osd port map (clk => clk, ce7 => ce7, on_i => menu, paper => paper, vs => vs, ci => color, co => cmix, t_a => t_a, t_q => t_q, hl => hl);
  u_vga : entity work.vga port map (clk => clk, ce7 => ce7, line_start => ls, hs_in => hs, vs_in => vs, vis => vis,
    color => cmix, r => VGA_R, g => VGA_G, b => VGA_B, hs_n => VGA_HS, vs_n => VGA_VS, blank_n => VGA_BLANK_N, pclk => VGA_CLK);
  not_sw4 <= not s2(4) and not menu; pit_m <= pit when menu = '0' else "000";   -- в меню звук молчит
  VGA_SYNC_N <= '0';
  u_kbd : entity work.ps2kbd port map (clk => clk, reset => coldrst, ps2_clk => PS2_CLK, ps2_dat => PS2_DAT,
    kbd => kbd, joy => joy, f12 => f12, menu => mkeys);
  u_snd : entity work.sound port map (clk => clk, stb => stb, mono => s2(3), ay_on => not_sw4, beep => beep, tapeout => tapeout,
    pit => pit_m, a => a, b => b, c => c, inl => inl, l => l, r => r, ear => ear);
  u_cod : entity work.codec port map (clk => clk, reset => coldrst, l => l, r => r, inl => inl, stb => stb, sclk => I2C_SCLK,
    sda_low => sdl, sda_in => I2C_SDAT, ack_err => bad, xck => AUD_XCK, bclk => AUD_BCLK, lrck => lr, dacdat => AUD_DACDAT,
    adcdat => AUD_ADCDAT);
  I2C_SDAT <= '0' when sdl = '1' else 'Z';
  AUD_DACLRCK <= lr; AUD_ADCLRCK <= lr;

  LEDR <= (0 => m128, 1 => pent, 2 => s2(2), 3 => s2(3), 4 => s2(4), 5 => beta, 12 => pg(0), 13 => pg(1), 14 => pg(2), 15 => pg(3),
           16 => pg(4), 17 => pg(5), others => '0');
  LEDG <= (0 => not reset, 1 => locked, 2 => ear, 3 => beep, 4 => bad, 5 => sact, 6 => fbusy, 7 => menu, others => '0');
end;
