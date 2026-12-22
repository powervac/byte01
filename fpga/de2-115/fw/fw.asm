; Программа служебного процессора (Z80, 14 МГц): SD-карта, меню образов TR-DOS, запись изменённого .trd.
; ПЗУ 0000-1FFF, ОЗУ 4000-7FFF, экран меню 8000-82FF (только запись, 32 x 24, кодировка 1251).
; Порты: 00 зп: 0 меню на экране, 1 /CS карты, 2 быстрый SPI; чт: клавиши вверх, вниз, влево, вправо, Enter, Esc, PgUp, PgDn
; 01 чт: F11, S, T, Del;  02 чт: счётчик 4,7 мс;  03 зп: подсвеченная строка;  10 SPI, 11 занят
; 20-22 адрес ОЗУ платы, 23 байт, 27 прочитать байт, 24 пересылка (1 карта->ОЗУ, 2 ОЗУ->карта, 3 нули, 25-26 — число блоков)
; 40-42 адрес в наборе Real Commander (rom_rc), 43 чт байт оттуда; пересылка 4 — набор -> ОЗУ, 25-26 — число блоков по 256
; 30, 31 цилиндров на диске A, B (0 — нет диска); 32 сброс (1 обычный, 3 в TR-DOS); 34 изменён (зп 1 — забыть), 35-38 последний изменённый сектор

SB      equ #4000               ; буфер сектора
HB      equ #4800               ; заголовок SCL
PT      equ #5000               ; указатели на записи каталога
EN      equ #5300               ; записи: 0 тип (0 .., 1 папка, 2 TRD, 3 SCL), 1 имя, 32 кластер, 36 длина, 40 сектор каталога, 44 номер в нём
MAXE    equ 230
SCR     equ #8000
ROWS    equ 17                  ; строк списка
LIST    equ SCR+4*32

        org 0
        ld hl,VARS : ld de,VARS+1 : ld bc,VEND-VARS-1 : ld (hl),0 : ldir
        ld sp,#4800
        ld a,2 : call ctlw
main:   in a,(1) : and 1 : jr z,main
        call menu
        jr main

; ---- карта ----
ctlw:   ld (ctl),a : out (0),a : ret
csh:    ld a,(ctl) : or 2 : jr ctlw
csl:    ld a,(ctl) : and #FD : jr ctlw
spr:    ld a,#FF
spw:    out (#10),a
spw1:   in a,(#11) : rra : jr c,spw1
        in a,(#10) : ret
tick:   in a,(2) : ld c,a
tk1:    in a,(2) : cp c : jr z,tk1
        ret
; команда A, аргумент DEHL, контрольная сумма C -> ответ в A
sdc:    push hl : push de : push bc : push af
        call csh : call spr : call csl : call spr
        pop af : or #40 : call spw
        pop bc : pop de
        ld a,d : call spw : ld a,e : call spw
        pop hl
        ld a,h : call spw : ld a,l : call spw : ld a,c : call spw
        ld b,20
sdc1:   call spr : cp #80 : ret c
        djnz sdc1
        ret
tok:    ld bc,0                 ; ждать начала данных; NZ — ошибка
tok1:   call spr : cp #FE : ret z
        cp #FF : jr nz,tok2
        dec bc : ld a,b : or c : jr nz,tok1
tok2:   or 1 : ret
sdc0:   ld hl,0 : ld de,0 : ld c,#FF : jr sdc

sdini:  ld a,3 : call ctlw      ; медленно, карта не выбрана
        ld b,12
si0:    call spr : djnz si0
        ld b,10
si1:    push bc : xor a : ld h,a : ld l,a : ld d,a : ld e,a : ld c,#95 : call sdc : pop bc
        cp 1 : jr z,si2
        djnz si1
        call csh : ld hl,tNOCARD : scf : ret
si2:    ld a,8 : ld hl,#1AA : ld de,0 : ld c,#87 : call sdc
        ld de,0 : cp 1 : jr nz,si3
        call spr : call spr : call spr : call spr
        ld de,#4000
si3:    ld (hcs),de
        ld b,250
si4:    push bc
        ld a,55 : call sdc0
        ld a,41 : ld hl,0 : ld de,(hcs) : ld c,#FF : call sdc
        pop bc : or a : jr z,si5
        push bc : call tick : pop bc
        djnz si4
sibad:  call csh : ld hl,tBAD : scf : ret
si5:    xor a : ld (sdhc),a
        ld a,(hcs+1) : or a : jr z,si6
        ld a,58 : call sdc0 : or a : jr nz,sibad
        call spr : and #40 : ld (sdhc),a
        call spr : call spr : call spr
si6:    ld a,(sdhc) : or a : jr nz,si7
        ld a,16 : ld hl,512 : ld de,0 : ld c,#FF : call sdc : or a : jr nz,sibad
si7:    ld a,(ctl) : or 4 : call ctlw
        ld a,10 : call sdc0 : or a : jr nz,sibad
        call tok : jr nz,sibad
        ld hl,cid : ld b,16
si8:    call spr : ld (hl),a : inc hl : djnz si8
        call spr : call spr
sdend:  call csh : call spr : or a : ret

; DEHL = сектор; старые карты адресуются байтами
sarg:   ld c,#FF : ld a,(sdhc) : or a : ret nz
        ld d,e : ld e,h : ld h,l : ld l,0 : add hl,hl : rl e : rl d : ret
rdcmd:  call sarg : ld a,17 : call sdc : or a : ret nz
        jp tok
rdsec:  ld (want),hl : ld (want+2),de       ; сектор DEHL -> SB
        ld hl,want : ld de,sbl : ld b,4
rs0:    ld a,(de) : cp (hl) : jr nz,rs1
        inc hl : inc de : djnz rs0
        or a : ret
rs1:    ld a,#FF : ld (sbl+3),a
        ld hl,(want) : ld de,(want+2) : call rdcmd : jr nz,rderr
        ld hl,SB : ld b,0
rs2:    call spr : ld (hl),a : inc hl : call spr : ld (hl),a : inc hl : djnz rs2
        call spr : call spr
        ld hl,(want) : ld (sbl),hl : ld hl,(want+2) : ld (sbl+2),hl
        jr sdend
rderr:  call csh : ld hl,tRDERR : scf : ret
dmar:   call rdcmd : jr nz,rderr            ; сектор DEHL -> ОЗУ платы
        ld a,1 : call dma
        call spr : call spr : jp sdend
dma:    out (#24),a
dma1:   in a,(#24) : rra : jr c,dma1
        ret
dmaw:   call sarg : ld a,24 : call sdc : or a : jr nz,wrerr      ; ОЗУ платы -> сектор DEHL
        call spr : ld a,#FE : call spw
        ld a,2 : call dma
        call spr : call spr : call spr : and #1F : cp 5 : jr nz,wrerr
        ld b,3                              ; карта пишет: до 1 с
dw1:    push bc : ld bc,0
dw2:    call spr : cp #FF : jr z,dw3
        dec bc : ld a,b : or c : jr nz,dw2
        pop bc : djnz dw1
        jr wrerr
dw3:    pop bc
        ld a,13 : call sdc0 : or a : jr nz,wrerr
        call spr : or a : jr nz,wrerr
        jp sdend
wrerr:  call csh : ld hl,tWRERR : scf : ret

; ---- FAT16 и FAT32 ----
addm:   ld a,(bc) : add a,l : ld l,a : inc bc : ld a,(bc) : adc a,h : ld h,a : inc bc
        ld a,(bc) : adc a,e : ld e,a : inc bc : ld a,(bc) : adc a,d : ld d,a : ret
sig:    ld hl,(SB+510) : ld de,#AA55 : or a : sbc hl,de : ret
isbpb:  ld hl,(SB+11) : ld de,512 : or a : sbc hl,de : ret nz
        ld a,(SB+13) : or a : jr z,isb1
        ld a,(SB+16) : dec a : ret z
        dec a : ret
isb1:   inc a : ret
isex:   ld hl,(SB+3) : ld de,#5845 : or a : sbc hl,de : ret      ; «EX» — exFAT

mount:  call sdini : ret c
        ld a,#FF : ld (sbl+3),a
        ld hl,0 : ld de,0 : ld (plba),hl : ld (plba+2),hl
        call rdsec : ret c
        call sig : jr nz,nofs
        call isbpb : jr z,mo3
        call isex : jr z,exfat
        ld hl,(SB+#1C6) : ld de,(SB+#1C8) : ld (plba),hl : ld (plba+2),de
        call rdsec : ret c
        call sig : jr nz,nofs
        call isbpb : jr z,mo3
        call isex : jr z,exfat
nofs:   ld hl,tNOFS : scf : ret
exfat:  ld hl,tEXFAT : scf : ret
mo3:    ld a,(SB+13) : ld (spc),a
        ld hl,(SB+14) : ld de,0 : ld bc,plba : call addm : ld (fatlba),hl : ld (fatlba+2),de
        ld hl,(SB+22) : ld de,0 : ld a,h : or l : ld a,0 : jr nz,mo4
        ld hl,(SB+44) : ld de,(SB+46) : ld (rclu),hl : ld (rclu+2),de
        ld hl,(SB+36) : ld de,(SB+38) : ld a,1
mo4:    ld (fat32),a : ld (tmp),hl : ld (tmp+2),de
        or a : jr nz,mo5
        ld a,(SB+58) : cp '2' : jr z,nofs            ; FAT12
mo5:    ld hl,(fatlba) : ld de,(fatlba+2) : ld a,(SB+16)
mo6:    push af : ld bc,tmp : call addm : pop af : dec a : jr nz,mo6
        ld (rootlba),hl : ld (rootlba+2),de
        ld hl,(SB+17) : ld b,4
mo7:    srl h : rr l : djnz mo7
        ld (rcnt),hl : ld de,0 : ld bc,rootlba : call addm : ld (data),hl : ld (data+2),de
        or a : ret

c2lba:  ld bc,#FFFE : add hl,bc : jr c,cl1
        dec de
cl1:    ld a,(spc)
cl2:    srl a : jr c,cl3
        add hl,hl : rl e : rl d : jr cl2
cl3:    ld bc,data : jp addm

nxcl:   ld a,l : push af        ; следующий кластер; C и HL=0 — конец цепочки
        ld l,h : ld h,e : ld e,d : ld d,0
        ld a,(fat32) : or a : jr z,nx1
        pop af : push af : add a,a : adc hl,hl : rl e : rl d
nx1:    ld bc,fatlba : call addm : call rdsec : pop bc : ret c
        ld a,(fat32) : or a : jr z,nx2
        ld a,b : and #7F : ld l,a : ld h,0 : add hl,hl : add hl,hl : ld de,SB : add hl,de
        ld c,(hl) : inc hl : ld b,(hl) : inc hl : ld e,(hl) : inc hl : ld a,(hl) : and #0F : ld d,a : ld h,b : ld l,c
        cp #0F : jr nz,nx3
        ld a,e : inc a : jr nz,nx3
        jr nx4
nx2:    ld l,b : ld h,0 : add hl,hl : ld de,SB : add hl,de : ld a,(hl) : inc hl : ld h,(hl) : ld l,a : ld de,0
nx4:    ld a,h : inc a : jr nz,nx3
        ld a,l : cp #F8 : jr nc,fnend
nx3:    ld a,d : or e : or h : ret nz
        ld a,l : cp 2 : jr c,fnend
        or a : ret
fnend:  ld hl,0 : scf : ret

fopen:  ld a,h : or l : or e : or d : jr nz,fo1
        ld a,(fat32) : or a : jr z,fo2
        ld hl,(rclu) : ld de,(rclu+2)
fo1:    ld (clu),hl : ld (clu+2),de : call c2lba : ld (flba),hl : ld (flba+2),de
        ld a,(spc) : ld l,a : ld h,0 : ld (fleft),hl : ret
fo2:    ld (clu),hl : ld (clu+2),de : ld hl,(rootlba) : ld (flba),hl : ld hl,(rootlba+2) : ld (flba+2),hl
        ld hl,(rcnt) : ld (fleft),hl : ret
fnext:  ld hl,(fleft) : ld a,h : or l : jr nz,fn1      ; -> DEHL = очередной сектор файла
        ld hl,(clu) : ld de,(clu+2) : ld a,h : or l : or e : or d : jr z,fnend
        call nxcl : ret c
        call fo1 : ld hl,(fleft)
fn1:    dec hl : ld (fleft),hl
        ld hl,(flba) : ld de,(flba+2) : push hl : push de
        inc hl : ld a,h : or l : jr nz,fn2
        inc de
fn2:    ld (flba),hl : ld (flba+2),de : pop de : pop hl : or a : ret

; ---- каталог ----
rddir:  xor a : ld (nent),a : ld (more),a : ld (lfnok),a : ld (sel),a : ld (top),a
        ld hl,(cwd) : ld de,(cwd+2) : ld a,h : or l : or e : or d : ld (sub),a
        call fopen
rd1:    call fnext : jr nc,rd1a
        ld a,h : or l : ret z            ; конец каталога
        scf : ret
rd1a:   ld (dlba),hl : ld (dlba+2),de : call rdsec : ret c
        ld a,(sub) : or a : jr z,rd1b
        xor a : ld (sub),a               ; папка начинается с записи «.»
        ld hl,(SB) : ld de,#202E : sbc hl,de : jr z,rd1b
        ld hl,0 : ld (cwd),hl : ld (cwd+2),hl : jr rddir
rd1b:   ld ix,SB : ld b,16
rd2:    push bc
        ld a,(ix+0) : or a : jr nz,rd3
        pop bc : ret
rd3:    call dent
        ld de,32 : add ix,de : pop bc : djnz rd2
        jr rd1

dent:   cp #E5 : jr z,dskip
        ld a,(ix+11) : cp #0F : jp z,lfn
        and #0E : jr nz,dskip            ; метка тома, скрытые, системные
        ld a,(ix+11) : and #10 : jr z,de2
        ld c,1 : ld a,(ix+0) : cp '.' : jr nz,de3
        ld a,(ix+1) : cp '.' : jr nz,dskip
        ld c,0 : jr de3
de2:    ld c,2 : ld a,(ix+8) : ld h,(ix+9) : ld l,(ix+10)
        cp 'T' : jr nz,de2a
        ld de,'R'*256+'D' : or a : sbc hl,de : jr z,de3
        jr dskip
de2a:   inc c : cp 'S' : jr nz,dskip
        ld de,'C'*256+'L' : or a : sbc hl,de : jr z,de3
dskip:  xor a : ld (lfnok),a : ret
de3:    ld a,(nent) : cp MAXE : jr c,de4
        ld a,1 : ld (more),a : jr dskip
de4:    push bc : ld l,a : ld h,0 : add hl,hl : add hl,hl : add hl,hl : add hl,hl : ld d,h : ld e,l : add hl,hl : add hl,de
        ld de,EN : add hl,de : push hl : pop iy : pop bc
        ld (iy+0),c
        ld a,(ix+26) : ld (iy+32),a : ld a,(ix+27) : ld (iy+33),a : ld (iy+34),0 : ld (iy+35),0
        ld a,(fat32) : or a : jr z,de5
        ld a,(ix+20) : ld (iy+34),a : ld a,(ix+21) : ld (iy+35),a
de5:    push ix : pop hl : ld de,28 : add hl,de : push hl
        push iy : pop hl : ld de,36 : add hl,de : ex de,hl : pop hl : ld bc,4 : ldir
        ld hl,dlba : ld bc,4 : ldir
        ld a,16 : pop hl : pop bc : push bc : push hl : sub b : ld (iy+44),a     ; B — счётчик цикла rd2
        ; имя: длинное, если к нему подходит контрольная сумма короткого
        ld a,(lfnok) : or a : jr z,de7
        push ix : pop hl : ld b,11 : xor a
de6:    rrca : add a,(hl) : inc hl : djnz de6
        ld hl,lfnchk : cp (hl) : jr nz,de7
        ld a,(lfnb) : cp '.' : jp z,dskip
        push iy : pop de : inc de : ld hl,lfnb : ld bc,30 : ldir
        xor a : ld (de),a : jr de9
de7:    push iy : pop hl : inc hl : push ix : pop de
        ld b,8 : ld c,(ix+12) : bit 3,c : ld c,0 : jr z,de7a
        inc c
de7a:   call sfn
        ld a,(ix+8) : cp ' ' : jr z,de8
        ld (hl),'.' : inc hl : push ix : pop de : ld a,e : add a,8 : ld e,a
        ld b,3 : ld c,(ix+12) : bit 4,c : ld c,0 : jr z,de7b
        inc c
de7b:   call sfn
de8:    ld (hl),0
de9:    call insrt
        ld hl,nent : inc (hl) : jp dskip

sfn:    ld a,(de) : inc de : cp ' ' : ret z      ; B букв из DE в HL, C = 1 — строчными
        cp #80 : jr nc,sf2
        cp 'A' : jr c,sf3
        cp 'Z'+1 : jr nc,sf3
        bit 0,c : jr z,sf3
        or #20 : jr sf3
sf2:    cp #B0 : jr c,sf4                        ; 866 -> 1251
        cp #E0 : jr c,sf5
        cp #F0 : jr nc,sf5
        add a,#10 : jr sf3
sf4:    add a,#40 : jr sf3
sf5:    ld a,'?'
sf3:    ld (hl),a : inc hl : djnz sfn
        ret

lfn:    ld a,(ix+0) : bit 6,a : jr z,lf1
        ld hl,lfnb : ld de,lfnb+1 : ld bc,272 : ld (hl),0 : ldir
        ld a,(ix+13) : ld (lfnchk),a : ld a,1 : ld (lfnok),a
        ld a,(ix+0)
lf1:    and #1F : ret z
        cp 21 : ret nc
        ld b,a : ld hl,lfnb-13 : ld de,13
lf2:    add hl,de : djnz lf2
        ld de,lfnt : ld b,13
lf3:    push bc : push hl
        ld a,(de) : inc de : push de : ld e,a : ld d,0 : push ix : pop hl : add hl,de : ld c,(hl) : inc hl : ld b,(hl) : pop de : pop hl
        call uni : ld (hl),a : inc hl
        pop bc : djnz lf3
        ret
lfnt:   db 1,3,5,7,9,14,16,18,20,22,24,28,30
uni:    ld a,b : or a : jr nz,un1
        ld a,c : cp #80 : ret c
        jr un9
un1:    inc a : jr nz,un2
        xor a : ret                              ; FFFF — заполнение
un2:    cp 5 : jr nz,un9
        ld a,c : cp 1 : jr z,un3
        cp #51 : jr z,un4
        sub #10 : cp #40 : jr nc,un9
        add a,#C0 : ret
un3:    ld a,#A8 : ret
un4:    ld a,#B8 : ret
un9:    ld a,'?' : ret

insrt:  ld a,(nent) : ld l,a : ld h,0 : add hl,hl : ld de,PT : add hl,de
in1:    push hl : ld de,PT : or a : sbc hl,de : pop hl : jr z,in3
        dec hl : ld d,(hl) : dec hl : ld e,(hl)
        push hl : push de : push iy : pop hl : call ecmp : pop de : pop hl : jr nc,in2
        inc hl : inc hl : ld (hl),e : inc hl : ld (hl),d : dec hl : dec hl : dec hl : jr in1
in2:    inc hl : inc hl
in3:    push iy : pop de : ld (hl),e : inc hl : ld (hl),d : ret
ecmp:   ld a,(hl) : call rank : ld c,a : ld a,(de) : call rank : cp c : jr z,ec1
        ccf : ret
ec1:    inc hl : inc de : ld a,(de) : call upc : ld c,a : ld a,(hl) : call upc : cp c : ret nz
        or a : ret z
        jr ec1
rank:   cp 2 : ret c
        ld a,2 : ret
upc:    cp 'a' : ret c
        cp #E0 : jr nc,up1
        cp 'z'+1 : ret nc
up1:    sub #20 : ret

; ---- экран ----
prw:    ld a,(hl) : or a : jr z,pw1              ; строка HL в DE, ровно B знаков
        inc hl : ld (de),a : inc de : djnz prw
        ret
pw1:    ld a,' ' : ld (de),a : inc de : djnz pw1
        ret
row:    ld de,SCR                                 ; A = строка, HL = текст
        push hl : ld l,a : ld h,0 : add hl,hl : add hl,hl : add hl,hl : add hl,hl : add hl,hl : add hl,de : ex de,hl : pop hl
        ld b,32 : jr prw
status: ld a,21 : jr row
frame:  ld hl,tTITLE : xor a : call row
        ld hl,tNONE : ld a,3 : call row
        ld hl,tHELP1 : ld a,22 : call row
        ld hl,tHELP2 : ld a,23 : call row
drives: ld de,SCR+32 : ld iy,dska : ld c,0 : call dr1
        ld de,SCR+64 : ld iy,dskb : ld c,1
dr1:    ld a,(drv) : cp c : ld a,' ' : jr nz,dr2
        ld a,'>'
dr2:    ld (de),a : inc de : ld a,c : add a,'A' : ld (de),a : inc de : ld a,':' : ld (de),a : inc de
        push iy : pop hl : inc hl : ld a,(iy+0) : or a : jr nz,dr3
        ld hl,tEMPTY
dr3:    ld a,' ' : ld (de),a : inc de
        ld b,27 : push bc : call prw : pop bc
        in a,(#34) : inc c
dr4:    rra : dec c : jr nz,dr4
        ld a,' ' : jr nc,dr5
        ld a,'*'
dr5:    ld (de),a : ret

list:   ld a,(sel) : ld hl,top : cp (hl) : jr nc,ls1
        ld (hl),a
ls1:    sub (hl) : cp ROWS : jr c,ls2
        ld a,(sel) : sub ROWS-1 : ld (hl),a
ls2:    ld a,(sel) : sub (hl) : add a,4 : ld c,a
        ld a,(nent) : or a : jr nz,ls3
        ld c,31
ls3:    ld a,c : out (3),a
        ld a,(top) : ld c,a : ld b,ROWS : ld de,LIST
ls4:    push bc
        ld a,(nent) : dec a : cp c : jr c,ls6
        ld a,(nent) : or a : jr z,ls6
        call eptr
        ld a,' ' : ld (de),a : inc de
        ld a,(iy+0) : cp 2 : ld a,' ' : jr nc,ls5
        ld a,'/'
ls5:    ld (de),a : inc de : push iy : pop hl : inc hl : ld b,30 : call prw : jr ls7
ls6:    ld hl,tNONE : ld b,32 : call prw
ls7:    pop bc : inc c : djnz ls4
        ret
eptr:   ld l,c : ld h,0 : add hl,hl : push de : ld de,PT : add hl,de : ld e,(hl) : inc hl : ld d,(hl) : push de : pop iy : pop de : ret

; ---- меню ----
keys:   in a,(1) : and 15 : ld h,a : in a,(0) : ld l,a : or h : ret
getkey: call keys : jr nz,gk1
        ld (prev),hl : jr getkey
gk1:    ld de,(prev) : or a : push hl : sbc hl,de : pop hl : jr z,gk2
        ld (prev),hl : in a,(2) : ld (kt),a : ld a,85 : ld (kd),a : ret
gk2:    ld a,h : or a : jr nz,getkey             ; повтор — только у стрелок и страниц
        ld a,l : and #3C : jr nz,getkey
        ld a,(kt) : ld b,a : in a,(2) : ld c,a : sub b : ld b,a : ld a,(kd) : ld d,a : ld a,b : cp d : jr c,getkey
        ld a,c : ld (kt),a : ld a,12 : ld (kd),a : ret

menu:   ld hl,SCR : ld de,SCR+1 : ld bc,767 : ld (hl),' ' : ldir
        ld a,31 : out (3),a
        ld a,3 : call ctlw
        call frame
        ld hl,tREAD : call status
        ld hl,cid : ld de,cido : ld bc,16 : ldir
        call mount : jr c,me1
        ld hl,cid : ld de,cido : call cmp16 : jr z,me0
        ld hl,0 : ld (cwd),hl : ld (cwd+2),hl
me0:    call rddir
        jr c,me1
        ld hl,tNOFILE : ld a,(nent) : or a : jr z,me2
        ld hl,tNONE : ld a,(more) : or a : jr z,me2
        ld hl,tMORE : jr me2
me1:    push hl : xor a : ld (nent),a : pop hl
me2:    call status
me3:    call list : call drives : call keys : ld (prev),hl     ; удержанная F11 не закрывает меню
mloop:  call getkey
        ld a,h : and 1 : jr nz,close
        ld a,l : and #20 : jr nz,close
        bit 1,h : jp nz,ksave
        bit 2,h : jr nz,ktrdos
        bit 3,h : jp nz,kdel
        bit 2,l : jr nz,kleft
        bit 3,l : jr nz,kright
        ld a,(nent) : or a : jr z,mloop
        ld b,a : ld a,(sel)
        bit 4,l : jp nz,kenter
        bit 0,l : jr nz,kup
        bit 1,l : jr nz,kdown
        bit 6,l : jr nz,kpgup
        add a,ROWS : jr c,kend
        cp b : jr c,kset
kend:   ld a,b : dec a
kset:   ld (sel),a : call list : jr mloop
kup:    or a : jr z,mloop
        dec a : jr kset
kdown:  inc a : cp b : jr nc,mloop
        jr kset
kpgup:  sub ROWS : jr nc,kset
        xor a : jr kset
kleft:  xor a : jr kdrv
kright: ld a,1
kdrv:   ld (drv),a : call drives : jr mloop
ktrdos: call close : ld a,3 : out (#32),a : ret
close:  call keys : jr nz,close
        ld a,2 : jp ctlw

cmp16:  ld b,16
cmpn:   ld a,(de) : cp (hl) : ret nz
        inc hl : inc de : djnz cmpn
        ret
gdrv:   ld iy,dska : ld a,(drv) : or a : ret z
        ld iy,dskb : ret
mask:   ld a,(drv) : inc a : ret                 ; 1 — A, 2 — B
; изменения не записаны? NZ — отказаться
askd:   call mask : ld b,a : in a,(#34) : and b : ret z
        ld hl,tASK : call status
        call getkey
        ld a,l : cp #10 : ret z
        ld hl,tNONE : call status : or 1 : ret

kdel:   call askd : jr nz,kd1
        call gdrv : ld (iy+0),0 : xor a : call setcyl
        ld hl,tNONE : call status : call drives
kd1:    jp mloop
setcyl: push af : call mask : out (#34),a : ld a,(drv) : add a,#30 : ld c,a : pop af : out (c),a : ret

kenter: ld a,(sel) : ld c,a : call eptr : push iy : pop hl : ld de,cur : ld bc,48 : ldir
        ld a,(cur) : cp 2 : jr nc,ke1
        ld hl,(cur+32) : ld (cwd),hl : ld hl,(cur+34) : ld (cwd+2),hl
        ld hl,tNONE : call status
        jp me0
ke1:    call askd : jr nz,kd1
        call gdrv : ld (iy+0),0 : xor a : call setcyl
        call drives
        ld hl,tLOAD : call status : ld hl,SCR+21*32+9 : ld (dot),hl
        call load : jr c,ke2
        call setcyl : call gdrv
        push iy : pop de : ld hl,cur : ld bc,48+16+32 : ldir
        ld hl,tDONE
ke2:    call status : call drives : jp mloop

; адрес ОЗУ платы = дисковод и HL * 256
saddr:  xor a : out (#20),a : ld a,l : out (#21),a
        ld a,(drv) : add a,a : add a,a : add a,a : add a,a : or h : out (#22),a : ret
prog:   ld hl,(cnt) : ld a,l : and 63 : ret nz
        ld hl,(dot) : ld (hl),'.' : inc hl : ld (dot),hl : ret
badsz:  ld hl,tSIZE : scf : ret
; образ cur -> ОЗУ платы; A = число цилиндров
load:   ld hl,cid : ld de,cur+48 : ld bc,16 : ldir
        ld hl,(cur+40) : ld de,(cur+42) : call rdsec : ret c          ; запись каталога — на случай сохранения
        ld a,(cur+44) : ld l,a : ld h,0 : add hl,hl : add hl,hl : add hl,hl : add hl,hl : add hl,hl : ld de,SB : add hl,de
        ld de,cur+64 : ld bc,32 : ldir
        ld a,(cur+39) : or a : jr nz,badsz
        ld hl,(cur+37) : ld a,(cur+36) : or a : jr z,lo1               ; длина в блоках по 256
        inc hl
lo1:    ld (units),hl : ld a,h : or l : jr z,badsz
        ld de,86*32+1 : or a : sbc hl,de : jr nc,badsz
        ld hl,(units) : inc hl : srl h : rr l : ld (cnt),hl            ; длина в секторах карты
        ld hl,0 : call saddr
        ld a,(cur) : cp 3 : jr z,loscl
        call body : ret c
        ld hl,(units) : call zero
        ld hl,(units) : ld de,31 : add hl,de : ld b,5
lo2:    srl h : rr l : djnz lo2
        ld a,l : cp 80 : jr nc,lo3
        ld a,80
lo3:    or a : ret

body:   ld hl,(cur+32) : ld de,(cur+34) : call fopen
bo1:    call fnext : jr c,bo2
        call dmar : ret c
        call prog
        ld hl,(cnt) : dec hl : ld (cnt),hl : ld a,h : or l : jr nz,bo1
        ret
bo2:    ld a,h : or l : scf : ret nz
        ld hl,tCHAIN : ret
; нули от блока HL до конца мегабайта
zero:   push hl : call saddr : pop de : ld hl,4096 : or a : sbc hl,de : srl h : rr l
        ld a,l : out (#25),a : ld a,h : out (#26),a : ld a,3 : jp dma

; SCL: файл кладётся так, чтобы данные сразу легли с дорожки 1; каталог строится из заголовка
loscl:  ld hl,(cur+32) : ld de,(cur+34) : call fopen : call fnext : jr c,bo2
        call rdsec : ret c
        ld hl,SB : ld de,tSCL : ld b,8 : call cmpn : jp nz,badscl
        ld a,(SB+8) : ld (nf),a : cp 129 : jp nc,badscl
        ld l,a : ld h,0 : ld d,h : ld e,l : add hl,hl : add hl,de : add hl,hl : add hl,de : add hl,hl    ; * 14
        ld (hlen),hl : ld de,9 : add hl,de : ex de,hl : ld hl,4096 : or a : sbc hl,de
        ld a,l : out (#20),a : ld a,h : out (#21),a
        push hl : call body : pop hl : ret c
        ld de,9 : add hl,de : ld a,l : out (#20),a : ld a,h : out (#21),a
        ld a,(drv) : add a,a : add a,a : add a,a : add a,a : out (#22),a
        ld bc,(hlen) : ld hl,HB : ld a,b : or c : jr z,sc2
sc1:    out (#27),a : nop : nop : in a,(#23) : ld (hl),a : inc hl : dec bc : ld a,b : or c : jr nz,sc1
sc2:    ld hl,0 : call saddr : xor a : out (#26),a : ld a,8 : out (#25),a : ld a,3 : call dma
        ld hl,0 : call saddr
        ld de,16 : ld hl,HB : ld a,(nf) : or a : jr z,sc5
        ld b,a                                                          ; DE — первый свободный сектор
sc3:    push bc : ld b,14
sc4:    ld a,(hl) : out (#23),a : inc hl : djnz sc4
        call outsec
        dec hl : ld a,(hl) : inc hl : add a,e : ld e,a : jr nc,sc4a
        inc d
sc4a:   pop bc : djnz sc3
sc5:    push de : ld hl,2560 : or a : sbc hl,de : pop de : jp c,badbig
        ; весь ли файл на месте: units * 256 >= 9 + 14n + (DE - 16) * 256
        ld hl,(hlen) : ld bc,9 : add hl,bc : add hl,bc : ld c,h : ld b,0
        ld h,d : ld l,e : add hl,bc : ld bc,16 : or a : sbc hl,bc : ld b,h : ld c,l : ld hl,(units) : or a : sbc hl,bc : jp c,badscl
        call hasb : call nz,addb
        ld hl,2560 : or a : sbc hl,de : ld (tmp),hl                      ; свободно секторов
        ld hl,8 : call saddr
        ld a,#E1 : out (#20),a
        call outsec
        ld a,#16 : out (#23),a : ld a,(nf) : out (#23),a
        ld hl,(tmp) : ld a,l : out (#23),a : ld a,h : out (#23),a
        ld a,#10 : out (#23),a
        ld a,#EA : out (#20),a
        ld b,9 : ld a,' '
sc6:    out (#23),a : djnz sc6
        ld a,#F5 : out (#20),a : ld hl,tLABEL : ld b,8
sc7:    ld a,(hl) : out (#23),a : inc hl : djnz sc7
        ex de,hl : call zero
        ld a,80 : or a : ret
; есть ли на диске boot; Z — есть
hasb:   ld a,(nf) : or a : jr z,hb2
        ld b,a : ld hl,HB
hb1:    push bc : push de : push hl : ld de,tBOOT : ld b,9 : call cmpn : pop hl : pop de : pop bc : ret z
        push de : ld de,14 : add hl,de : pop de : djnz hb1
hb2:    or 1 : ret
; диск без boot получает набор Real Commander, как в эмуляторе: первый файл становится boot, остальные — пока есть место
addb:   xor a : out (#40),a : out (#41),a : out (#42),a : ld (ri),a : ld hl,0 : ld (rcs),hl
        ld b,9
ab0:    in a,(#43) : djnz ab0
        ld (rcn),a : ld l,a : ld h,0 : call mul14 : ld (rch),hl
ab1:    ld a,(ri) : ld l,a : ld h,0 : call mul14 : ld a,l : out (#40),a : ld a,h : out (#41),a : xor a : out (#42),a
        ld hl,RH : ld b,14
ab2:    in a,(#43) : ld (hl),a : inc hl : djnz ab2
        ld a,(ri) : or a : jr nz,ab3
        push de : ld hl,tBOOT : ld de,RH : ld bc,9 : ldir : pop de
ab3:    ld a,(nf) : cp 128 : jr nc,ab5
        ld a,(RH+13) : ld c,a : ld b,0 : ld hl,2560 : or a : sbc hl,de : sbc hl,bc : jr c,ab5
        ld hl,0 : call saddr
        ld a,(nf) : ld l,a : ld h,0 : add hl,hl : add hl,hl : add hl,hl : add hl,hl : ld a,l : out (#20),a : ld a,h : out (#21),a
        ld hl,RH : ld b,14
ab4:    ld a,(hl) : out (#23),a : inc hl : djnz ab4
        call outsec
        ld h,d : ld l,e : call saddr
        ld hl,(rch) : ld a,l : out (#40),a : ld c,h : ld b,0 : ld hl,(rcs) : add hl,bc : ld a,l : out (#41),a : ld a,h : out (#42),a
        ld a,(RH+13) : out (#25),a : add a,e : ld e,a : jr nc,ab4a
        inc d
ab4a:   xor a : out (#26),a : ld a,4 : call dma
        ld hl,nf : inc (hl) : jr ab6
ab5:    ld a,(ri) : or a : ret z
ab6:    ld a,(RH+13) : ld c,a : ld b,0 : ld hl,(rcs) : add hl,bc : ld (rcs),hl
        ld a,(ri) : inc a : ld (ri),a : ld hl,rcn : cp (hl) : jp c,ab1
        ret
mul14:  push de : ld d,h : ld e,l : add hl,hl : add hl,de : add hl,hl : add hl,de : add hl,hl : ld de,9 : add hl,de : pop de : ret   ; HL * 14 + 9
badscl: ld hl,tBADSCL : scf : ret
badbig: ld hl,tSIZE : scf : ret
; сектор и дорожка из DE
outsec: ld a,e : and 15 : out (#23),a
        push de : ld b,4
ou1:    srl d : rr e : djnz ou1
        ld a,e : out (#23),a : pop de : ret

; ---- сохранение ----
ksave:  call gdrv : ld a,(iy+0) : or a : ld hl,tNODISK : jr z,ks9
        cp 3 : ld hl,tSCLRO : jr z,ks9
        call mask : ld b,a : in a,(#34) : and b : ld hl,tCLEAN : jr z,ks9
        ld hl,tSAVE : call status : ld hl,SCR+21*32+9 : ld (dot),hl
        call save : jr c,ks9
        call mask : out (#34),a
        ld hl,tSAVED
ks9:    call status : call list : call drives : jp mloop
save:   call mount : ret c
        call gdrv : push iy : pop hl : ld de,48 : add hl,de : ld de,cid : call cmp16 : jp nz,schg    ; та же карта
        ld l,(iy+40) : ld h,(iy+41) : ld e,(iy+42) : ld d,(iy+43) : call rdsec : ret c
        ld a,(iy+44) : ld l,a : ld h,0 : add hl,hl : add hl,hl : add hl,hl : add hl,hl : add hl,hl : ld de,SB : add hl,de
        ex de,hl : push iy : pop hl : ld bc,64 : add hl,bc
        ld b,18 : call cmpn : jr nz,schg          ; тот же файл: всё, кроме даты чтения
        inc hl : inc hl : inc de : inc de
        ld b,12 : call cmpn : jr nz,schg
        ld a,(drv) : add a,a : add a,#35 : ld c,a : in l,(c) : inc c : in h,(c) : srl h : rr l       ; последний изменённый сектор
        ld e,(iy+37) : ld d,(iy+38) : srl d : rr e : or a : sbc hl,de : add hl,de : jr nc,sshort
        inc hl : ld (cnt),hl
        ld l,(iy+32) : ld h,(iy+33) : ld e,(iy+34) : ld d,(iy+35) : call fopen
        ld hl,0 : call saddr
sa1:    call fnext : jp c,bo2
        call dmaw : ret c
        call prog
        ld hl,(cnt) : dec hl : ld (cnt),hl : ld a,h : or l : jr nz,sa1
        ret
schg:   ld hl,0 : ld (cwd),hl : ld (cwd+2),hl : xor a : ld (nent),a : ld (sel),a : ld (top),a     ; список устарел
        ld hl,tCHANGED : scf : ret
sshort: ld hl,tSHORT : scf : ret

tTITLE: db "    Диски TR-DOS на SD-карте",0
tHELP1: db "Enter загрузить   <- A   B ->",0
tHELP2: db "S сохранить  Del вынуть  T старт",0
tEMPTY: db "нет диска",0
tREAD:  db "Читаю карту...",0
tLOAD:  db "Загружаю",0
tSAVE:  db "Сохраняю",0
tDONE:  db "Готово. T - TR-DOS, Esc - выход",0
tSAVED: db "Сохранено на карту",0
tCLEAN: db "Диск не менялся",0
tNODISK: db "В дисководе нет диска",0
tSCLRO: db "SCL не сохраняется, это архив",0
tASK:   db "Есть изменения! Enter - бросить",0
tNOCARD: db "Нет SD-карты",0
tBAD:   db "Карта не отвечает",0
tNOFS:  db "Нужна карта с FAT16 или FAT32",0
tEXFAT: db "Карта в exFAT, нужна FAT32",0
tRDERR: db "Ошибка чтения карты",0
tWRERR: db "Ошибка записи на карту!",0
tCHAIN: db "Файл на карте оборван",0
tNOFILE: db "Здесь нет файлов .trd и .scl",0
tMORE:  db "Показаны первые 230 файлов",0
tSIZE:  db "Файл не поместится на диск",0
tBADSCL: db "Файл .scl испорчен",0
tCHANGED: db "Другая карта или файл изменён",0
tSHORT: db "Файл .trd короче диска",0
tNONE:  db 0
tSCL:   db "SINCLAIR"
tLABEL: db "SCL     "
tBOOT:  db "boot    B"

        org #4200
VARS:
ctl:    ds 1
hcs:    ds 2
sdhc:   ds 1
sbl:    ds 4
want:   ds 4
plba:   ds 4
spc:    ds 1
fat32:  ds 1
fatlba: ds 4
rootlba: ds 4
rcnt:   ds 2
rclu:   ds 4
data:   ds 4
tmp:    ds 4
clu:    ds 4
flba:   ds 4
fleft:  ds 2
cwd:    ds 4
dlba:   ds 4
sub:    ds 1
nent:   ds 1
more:   ds 1
sel:    ds 1
top:    ds 1
drv:    ds 1
lfnok:  ds 1
lfnchk: ds 1
lfnb:   ds 273
prev:   ds 2
kt:     ds 1
kd:     ds 1
units:  ds 2
cnt:    ds 2
hlen:   ds 2
nf:     ds 1
ri:     ds 1                    ; Real Commander: файл, файлов, секторов позади, длина заголовка
rcn:    ds 1
rcs:    ds 2
rch:    ds 2
RH:     ds 14
dot:    ds 2
cid:    ds 16
cido:   ds 16
cur:    ds 96                   ; запись каталога 48, CID карты 16, запись FAT 32
dska:   ds 96
dskb:   ds 96
VEND:
