create_clock -name CLOCK_50 -period 20.000 [get_ports CLOCK_50]
derive_pll_clocks
derive_clock_uncertainty
# медленные входы и выходы, синхронизируются внутри
set_false_path -from [get_ports {KEY[*] SW[*] PS2_* I2C_SDAT AUD_ADCDAT}]
set_false_path -to [get_ports {LEDR[*] LEDG[*] I2C_* AUD_* VGA_*}]
