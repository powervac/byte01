// «Байт»: отключаемое торможение (режим «Пентагон»).
// ПЛИС ATF1504AS / EPM7064S, корпус PLCC84. Проект, на железе не проверен.
// Для «Байта» 48К и 128К с платой расширения С-1.
//
// mode = 0: все сигналы проходят насквозь, как на заводской плате.
// mode = 1: один цикл памяти на такт процессора, арбитр «процессор / видео».
// Переключать только при нажатом СБРОС.
//
// Формулы намеренно по одной в строке: их же исполняет проверка cpld/check.py.

module byte_nowait (
    input  wire       clk14,      // 14 МГц, DD2 выв. 2
    input  wire       cpuclk,     // Z80 выв. 6
    input  wire       n_mreq,     // Z80 выв. 19
    input  wire       n_rd,       // Z80 выв. 21
    input  wire       n_rfsh,     // Z80 выв. 28
    input  wire       n_vsel,     // DD19 выв. 10: 0 = адрес видеопамяти
    input  wire       row47,      // DD14 выв. 11: задержанный /RAS0
    input  wire       mode,       // тумблер: 1 = «Пентагон»

    input  wire       old_ras,    // DD18 выв. 11
    input  wire       old_cas,    // DD18 выв. 8
    input  wire       old_we,     // DD17 выв. 3
    input  wire       old_20,     // DD22 выв. 10
    input  wire       old_24,     // DD23 выв. 2
    input  wire       old_n24,    // DD23 выв. 3
    input  wire       old_blk,    // DD26 выв. 6

    input  wire [7:0] md,         // выходы видеопамяти DD43-DD50, выв. 14

    output wire       ras0,       // DD43-DD50 выв. 4 и R15
    output wire       cas0,       // DD43-DD50 выв. 15
    output wire       we0,        // DD43-DD50 выв. 3
    output wire       sel20,      // DD38-DD41 выв. 2
    output wire       sel24,      // DD33 выв. 1 и DD21 выв. 13
    output wire       lat_attr,   // DD27 выв. 11
    output wire       lat_pix,    // DD28 выв. 11
    output wire       blk,        // DD26 выв. 9
    output wire [7:0] q           // входы B DD34, DD35
);

    reg k26;     // тактовые процессора, задержанные на период 14 МГц
    reg k32;     // то же, на два периода
    reg k26h;    // k26, задержанный ещё на половину периода
    reg cpu;     // 1 = этот цикл памяти принадлежит процессору
    reg tg;      // что читает видео: 0 цвет, 1 точки

    wire arb;    // начало нового цикла памяти
    wire req;
    wire vid;
    wire strobe;
    wire tail;
    wire d47a;
    wire d47;

    assign arb    = k32 & ~k26;
    assign req    = ~n_mreq & ~n_vsel & n_rfsh & ~cpu;
    assign vid    = ~cpu;
    assign strobe = k26 | k26h;
    assign tail   = k26h & ~k26;

    always @(posedge clk14) k26 <= cpuclk;
    always @(posedge clk14) k32 <= k26;
    always @(negedge clk14) k26h <= k26;
    always @(posedge clk14) if (arb) cpu <= req;
    always @(posedge clk14) if (arb) tg <= tg ^ ~cpu;

    // задержка /CAS после переключения адреса на столбец (две макроячейки)
    lcell u_d1 (.in(row47), .out(d47a));
    lcell u_d2 (.in(d47a), .out(d47));

    assign ras0     = mode ? ~k26 : old_ras;
    assign cas0     = mode ? d47 & ~tail : old_cas;
    assign we0      = mode ? ~(cpu & k26 & n_rd) : old_we;
    assign sel20    = mode ? vid : old_20;
    assign sel24    = mode ? tg : old_24;
    assign lat_attr = mode ? ~(vid & strobe & ~tg) : old_24;
    assign lat_pix  = mode ? ~(vid & strobe & tg) : old_n24;
    assign blk      = mode ? 1'b1 : old_blk;

    // защёлка чтения: открыта в цикле процессора; в обычном режиме открыта всегда.
    // Третье слагаемое убирает иглу при закрывании.
    wire le;
    assign le = ~mode | (cpu & strobe);
    assign q  = ({8{le}} & md) | ({8{~le}} & q) | (md & q);

endmodule
