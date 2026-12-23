// «Байт» 48К -> 128К: статическая память, порт #7FFD, «Пентагон», AY-3-8912.
// ПЛИС ATF1504AS / EPM7064S, корпус PLCC84. Собран в Quartus II 13.0sp1, на железе не проверен.
//
// Вся память — одна статическая микросхема. Цикл памяти занимает один такт 3,5 МГц (4 периода 14 МГц):
//   A: адрес строки, B, C, D: адрес столбца. Запись в фазе C.
// Фазы идут от счётчика видеоконтроллера DD2, поэтому не останавливаются, когда Z80 заторможен.
// На знакоместо приходится четыре цикла. В первом меняется адрес знакоместа, его результат не нужен
// и всегда перезаписывается. Z80 обращается к памяти не чаще раза в три такта, поэтому из трёх
// остальных циклов экрану достаются не меньше двух, то есть и цвет, и точки.
//
// ВАЖНО: DD38 выв. 3 надо поднять и соединить с DD3 выв. 14. Заводской адрес A0 экрана (DD2 выв. 11)
// рассчитан на заводской порядок чтения и здесь путает соседние знакоместа.
//
// Формулы намеренно по одной в строке: их же исполняет проверка check.py.

module byte_ext128 (
    input  wire clk14,      // 14 МГц, DD2 выв. 2
    input  wire c0,         // 3,5 МГц, DD2 выв. 13
    input  wire n_mreq,     // Z80 выв. 19
    input  wire n_iorq,     // Z80 выв. 20
    input  wire n_rd,       // Z80 выв. 21
    input  wire n_wr,       // Z80 выв. 22
    input  wire n_rfsh,     // Z80 выв. 28
    input  wire n_res,      // Z80 выв. 26
    input  wire a0,         // Z80 выв. 30
    input  wire a1,         // Z80 выв. 31
    input  wire a14,        // Z80 выв. 4
    input  wire a15,        // Z80 выв. 5
    input  wire d0,         // Z80 выв. 14
    input  wire d1,         // Z80 выв. 15
    input  wire d2,         // Z80 выв. 12
    input  wire d3,         // Z80 выв. 8
    input  wire d4,         // Z80 выв. 7
    input  wire d5,         // Z80 выв. 9
    input  wire old_blk,    // DD26 выв. 6: заводское торможение
    input  wire pent,       // тумблер: 1 = «Пентагон», 0 = «Байт»
    input  wire m128,       // тумблер: 1 = 128К, 0 = 48К

    output wire sel20,      // DD38-DD41 выв. 2: 1 = адрес экрана, 0 = адрес Z80
    output wire sel47,      // DD38-DD41 выв. 14: 1 = строка, 0 = столбец
    output wire sel24,      // DD33 выв. 1, DD21 выв. 13: 0 = цвет, 1 = точки
    output wire lat_attr,   // DD27 выв. 11
    output wire lat_pix,    // DD28 выв. 11
    output wire blk,        // DD26 выв. 9
    output wire row_le,     // регистр строки, LE
    output wire n_mwe,      // статическая память, /WE
    output wire n_moe,      // статическая память, /OE
    output wire ma14,       // статическая память, A14
    output wire ma15,       // A15
    output wire ma16,       // A16
    output wire ma17,       // A17, запас
    output wire ma18,       // A18, запас
    output wire rd_le,      // регистр чтения, LE
    output wire n_rdoe,     // регистр чтения, /OE
    output wire n_wroe,     // буфер записи, /OE
    output wire rom14,      // DD72 выв. 27
    output wire rom15,      // DD72 выв. 1
    output wire n_compat,   // DD29 выв. 13
    output wire bdir,       // AY-3-8912
    output wire bc1         // AY-3-8912
);

    reg s1;      // 3,5 МГц, принятые по фронту 14 МГц: DD2 меняется почти сразу после фронта
    reg s2;      // инверсия с задержкой на два периода = снова в фазе с 3,5 МГц
    reg p0;      // фазы: p0 p1 = 10 (A), 11 (B), 01 (C), 00 (D)
    reg p1;
    reg h;       // p1, задержанный на половину периода
    reg cpu;     // 1 = цикл принадлежит Z80
    reg wrc;     // 1 = это запись
    reg served;  // обращение Z80 уже выполнено
    reg tg;      // экран читает: 0 цвет, 1 точки
    reg w1;      // запись в #7FFD, принятая по 14 МГц
    reg w2;
    reg pg0;     // порт #7FFD
    reg pg1;
    reg pg2;
    reg pg3;
    reg pg4;
    reg pg5;

    wire start;
    wire req;
    wire opn;
    wire w;
    wire ld;
    wire run;
    wire rowd;

    // --- циклы памяти ---
    assign start  = s2 & ~p0;
    assign req    = ~n_mreq & n_rfsh & (a14 | a15) & ~served & ~cpu;
    assign opn    = p1 | h;

    always @(posedge clk14) s1 <= c0;
    always @(posedge clk14) s2 <= ~s1;
    always @(negedge clk14) p0 <= s2;
    always @(negedge clk14) p1 <= p0;
    always @(posedge clk14) h <= p1;
    always @(negedge clk14) if (start) cpu <= req;
    always @(negedge clk14) if (start) wrc <= n_rd;
    always @(negedge clk14) served <= ~n_mreq & (served | cpu);
    always @(negedge clk14) if (start) tg <= tg ^ ~cpu;

    // адрес переключается на столбец чуть позже, чем закрывается регистр строки
    assign row_le = p0 & ~p1;
    lcell u_row (.in(row_le), .out(rowd));
    assign sel47  = row_le | rowd;

    assign sel20  = ~cpu;
    assign sel24  = tg;
    assign lat_attr = ~(~cpu & ~tg & opn);
    assign lat_pix  = ~(~cpu & tg & opn);
    assign blk    = pent | old_blk;

    assign n_mwe  = ~(cpu & wrc & ~p0 & p1);
    assign n_moe  = row_le | (cpu & wrc);
    assign n_wroe = row_le | ~(cpu & wrc);
    assign rd_le  = cpu & ~wrc & opn;
    assign n_rdoe = ~(~n_mreq & ~n_rd & (a14 | a15));

    // --- страницы: Z80 — 5, 2, из порта; экран — 5 или 7 ---
    assign ma14   = ~cpu | (a14 & (~a15 | pg0));
    assign ma15   = (~cpu & pg3) | (cpu & a15 & (~a14 | pg1));
    assign ma16   = ~cpu | (a14 & (~a15 | pg2));
    assign ma17   = 1'b0;
    assign ma18   = 1'b0;

    // --- порт #7FFD: A15=0, A1=0, A0=1; одна запись за обращение ---
    assign run    = n_res & m128;
    assign w      = ~n_iorq & ~n_wr & ~a15 & ~a1 & a0;
    assign ld     = w1 & ~w2 & ~pg5;
    always @(negedge clk14) w1 <= w;
    always @(negedge clk14) w2 <= w1;
    always @(negedge clk14) pg0 <= run & ((ld & d0) | (~ld & pg0));
    always @(negedge clk14) pg1 <= run & ((ld & d1) | (~ld & pg1));
    always @(negedge clk14) pg2 <= run & ((ld & d2) | (~ld & pg2));
    always @(negedge clk14) pg3 <= run & ((ld & d3) | (~ld & pg3));
    always @(negedge clk14) pg4 <= run & ((ld & d4) | (~ld & pg4));
    always @(negedge clk14) pg5 <= run & ((ld & d5) | (~ld & pg5));

    // --- ПЗУ 27C512: 0 и 1 — Spectrum 128, 2 — «Байт» ---
    assign rom14  = m128 & pg4;
    assign rom15  = ~m128;
    assign n_compat = n_res & ~m128;

    // --- AY-3-8912: #FFFD, #BFFD ---
    assign bdir   = ~n_iorq & ~n_wr & a15 & ~a1;
    assign bc1    = ~n_iorq & (~n_wr | ~n_rd) & a15 & a14 & ~a1;

endmodule
