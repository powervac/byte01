// Замена PLL для виртуальной платы: на CLOCK_50 подаются сразу 28 МГц, locked — через 16 тактов
module altpll #(parameter operation_mode = "", inclk0_input_frequency = 0, clk0_multiply_by = 1, clk0_divide_by = 1, clk0_duty_cycle = 50,
  clk0_phase_shift = "", compensate_clock = "", intended_device_family = "", lpm_type = "", pll_type = "", width_clock = 5, port_locked = "") (input [1:0] inclk, output [4:0] clk, output locked);
  reg [4:0] n = 0;
  always @(posedge inclk[0]) if (!n[4]) n <= n + 5'd1;
  assign clk = {4'b0, inclk[0]};
  assign locked = n[4];
endmodule
