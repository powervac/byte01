-- Замена altpll для модели: 28 МГц и locked через 10 мкс. Только для GHDL.
library ieee; use ieee.std_logic_1164.all;
entity altpll is
  generic (operation_mode : string := ""; inclk0_input_frequency : natural := 0; clk0_multiply_by, clk0_divide_by, clk0_duty_cycle : natural := 1;
           clk0_phase_shift : string := ""; compensate_clock : string := ""; intended_device_family : string := ""; lpm_type : string := "";
           pll_type : string := ""; width_clock : natural := 5; port_locked : string := "");
  port (inclk : in std_logic_vector(1 downto 0); clk : out std_logic_vector(4 downto 0); locked : out std_logic);
end;
architecture sim of altpll is
  signal c : std_logic := '0';
begin
  assert inclk0_input_frequency = 20000 and clk0_multiply_by * 1000 / clk0_divide_by = 560 report "PLL: not 28 MHz" severity failure;
  c <= not c after 17857 ps; clk <= "0000" & c; locked <= '0', '1' after 10 us;
end;
