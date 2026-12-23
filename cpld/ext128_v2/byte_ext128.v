// «Байт» 48К -> 128К: статическая память, порт #7FFD, «Пентагон», AY-3-8912.
// Вариант с тремя микросхемами: регистры адреса и данных внутри ПЛИС.
// ПЛИС ATF1508AS / EPM7128S, корпус PLCC84. На железе не проверен.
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
    input  wire old_blk,    // DD26 выв. 6: заводское торможение
    input  wire pent,       // тумблер: 1 = «Пентагон», 0 = «Байт»
    input  wire m128,       // тумблер: 1 = 128К, 0 = 48К
    input  wire va0,        // DD43 выв. 5: адрес от мультиплексоров
    input  wire va1,        // DD43 выв. 7: адрес от мультиплексоров
    input  wire va2,        // DD43 выв. 6: адрес от мультиплексоров
    input  wire va3,        // DD43 выв. 12: адрес от мультиплексоров
    input  wire va4,        // DD43 выв. 11: адрес от мультиплексоров
    input  wire va5,        // DD43 выв. 10: адрес от мультиплексоров
    input  wire va6,        // DD43 выв. 13: адрес от мультиплексоров

    inout  wire d0,         // Z80 выв. 14
    inout  wire d1,         // Z80 выв. 15
    inout  wire d2,         // Z80 выв. 12
    inout  wire d3,         // Z80 выв. 8
    inout  wire d4,         // Z80 выв. 7
    inout  wire d5,         // Z80 выв. 9
    inout  wire d6,         // Z80 выв. 10
    inout  wire d7,         // Z80 выв. 13
    inout  wire md0,        // DD43 выв. 14 и статическая память
    inout  wire md1,        // DD44 выв. 14 и статическая память
    inout  wire md2,        // DD45 выв. 14 и статическая память
    inout  wire md3,        // DD46 выв. 14 и статическая память
    inout  wire md4,        // DD47 выв. 14 и статическая память
    inout  wire md5,        // DD48 выв. 14 и статическая память
    inout  wire md6,        // DD49 выв. 14 и статическая память
    inout  wire md7,        // DD50 выв. 14 и статическая память

    output wire sel20,      // DD38-DD41 выв. 2: 1 = адрес экрана, 0 = адрес Z80
    output wire sel47,      // DD38-DD41 выв. 14: 1 = строка, 0 = столбец
    output wire sel24,      // DD33 выв. 1, DD21 выв. 13: 0 = цвет, 1 = точки
    output wire lat_attr,   // DD27 выв. 11
    output wire lat_pix,    // DD28 выв. 11
    output wire blk,        // DD26 выв. 9
    output wire n_mwe,      // статическая память, /WE
    output wire n_moe,      // статическая память, /OE
    output wire ma14,       // статическая память, A14
    output wire ma15,       // A15
    output wire ma16,       // A16
    output wire ma17,       // A17, запас под вторые 128 КБ
    output wire ra0,        // A0: строка адреса
    output wire ra1,        // A1: строка адреса
    output wire ra2,        // A2: строка адреса
    output wire ra3,        // A3: строка адреса
    output wire ra4,        // A4: строка адреса
    output wire ra5,        // A5: строка адреса
    output wire ra6,        // A6: строка адреса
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
    reg r0;      // строка адреса, принятая в конце фазы A
    reg r1;
    reg r2;
    reg r3;
    reg r4;
    reg r5;
    reg r6;
    reg q0;      // байт, прочитанный для Z80
    reg q1;
    reg q2;
    reg q3;
    reg q4;
    reg q5;
    reg q6;
    reg q7;
    reg rsel;    // 1 = Z80 видит память напрямую, 0 = байт из q
    reg wroe;    // 1 = байт Z80 идёт в память

    wire start;
    wire req;
    wire opn;
    wire w;
    wire ld;
    wire run;
    wire row;
    wire cap;
    wire rdo;
    wire rdoe;
    wire e0;
    wire g0;
    wire e1;
    wire g1;
    wire e2;
    wire g2;
    wire e3;
    wire g3;
    wire e4;
    wire g4;
    wire e5;
    wire g5;
    wire e6;
    wire g6;
    wire e7;
    wire g7;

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

    // строка принимается фронтом, по которому мультиплексоры переключаются на столбец: он придёт позже
    assign row    = p0 & ~p1;
    assign sel47  = row;
    always @(negedge clk14) if (row) r0 <= va0;
    always @(negedge clk14) if (row) r1 <= va1;
    always @(negedge clk14) if (row) r2 <= va2;
    always @(negedge clk14) if (row) r3 <= va3;
    always @(negedge clk14) if (row) r4 <= va4;
    always @(negedge clk14) if (row) r5 <= va5;
    always @(negedge clk14) if (row) r6 <= va6;
    assign ra0    = r0;
    assign ra1    = r1;
    assign ra2    = r2;
    assign ra3    = r3;
    assign ra4    = r4;
    assign ra5    = r5;
    assign ra6    = r6;

    assign sel20  = ~cpu;
    assign sel24  = tg;
    assign lat_attr = ~(~cpu & ~tg & opn);
    assign lat_pix  = ~(~cpu & tg & opn);
    assign blk    = pent | old_blk;

    assign n_mwe  = ~(cpu & wrc & ~p0 & p1);
    assign n_moe  = row | (cpu & wrc);

    // --- запись: байт Z80 на шине памяти в фазах B, C, D ---
    always @(negedge clk14) wroe <= cpu & wrc & (p0 | p1);
    assign md0 = wroe ? d0 : 1'bz;
    assign md1 = wroe ? d1 : 1'bz;
    assign md2 = wroe ? d2 : 1'bz;
    assign md3 = wroe ? d3 : 1'bz;
    assign md4 = wroe ? d4 : 1'bz;
    assign md5 = wroe ? d5 : 1'bz;
    assign md6 = wroe ? d6 : 1'bz;
    assign md7 = wroe ? d7 : 1'bz;

    // --- чтение: до середины фазы D байт идёт насквозь (иначе не успеть к выборке команды), дальше из q.
    // Переключение на q совпадает с чтением команды процессором, поэтому g держит единицу, пока rsel меняется.
    // lcell нужен, чтобы Quartus не выбросил g как лишнее.
    assign rdo    = ~n_mreq & ~n_rd & (a14 | a15);
    lcell u_oe (.in(rdo), .out(rdoe));
    assign cap    = rsel & ~p0;
    always @(posedge clk14) rsel <= cpu & ~wrc & p1;
    always @(negedge clk14) if (cap) q0 <= md0;
    always @(negedge clk14) if (cap) q1 <= md1;
    always @(negedge clk14) if (cap) q2 <= md2;
    always @(negedge clk14) if (cap) q3 <= md3;
    always @(negedge clk14) if (cap) q4 <= md4;
    always @(negedge clk14) if (cap) q5 <= md5;
    always @(negedge clk14) if (cap) q6 <= md6;
    always @(negedge clk14) if (cap) q7 <= md7;
    assign e0 = md0 & q0;
    lcell u_g0 (.in(e0), .out(g0));
    assign e1 = md1 & q1;
    lcell u_g1 (.in(e1), .out(g1));
    assign e2 = md2 & q2;
    lcell u_g2 (.in(e2), .out(g2));
    assign e3 = md3 & q3;
    lcell u_g3 (.in(e3), .out(g3));
    assign e4 = md4 & q4;
    lcell u_g4 (.in(e4), .out(g4));
    assign e5 = md5 & q5;
    lcell u_g5 (.in(e5), .out(g5));
    assign e6 = md6 & q6;
    lcell u_g6 (.in(e6), .out(g6));
    assign e7 = md7 & q7;
    lcell u_g7 (.in(e7), .out(g7));
    assign d0 = rdoe ? ((rsel & md0) | (~rsel & q0) | g0) : 1'bz;
    assign d1 = rdoe ? ((rsel & md1) | (~rsel & q1) | g1) : 1'bz;
    assign d2 = rdoe ? ((rsel & md2) | (~rsel & q2) | g2) : 1'bz;
    assign d3 = rdoe ? ((rsel & md3) | (~rsel & q3) | g3) : 1'bz;
    assign d4 = rdoe ? ((rsel & md4) | (~rsel & q4) | g4) : 1'bz;
    assign d5 = rdoe ? ((rsel & md5) | (~rsel & q5) | g5) : 1'bz;
    assign d6 = rdoe ? ((rsel & md6) | (~rsel & q6) | g6) : 1'bz;
    assign d7 = rdoe ? ((rsel & md7) | (~rsel & q7) | g7) : 1'bz;

    // --- страницы: Z80 — 5, 2, из порта; экран — 5 или 7 ---
    assign ma14   = ~cpu | (a14 & (~a15 | pg0));
    assign ma15   = (~cpu & pg3) | (cpu & a15 & (~a14 | pg1));
    assign ma16   = ~cpu | (a14 & (~a15 | pg2));
    assign ma17   = 1'b0;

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
