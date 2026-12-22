# Ускорение модели: правит только Verilog после GHDL, сами VHDL прошивки не меняются.
#  1. Таблица микрокода Z80 (чистая логика без памяти) собирается отдельно, board.cpp помнит уже вычисленные ответы.
#  2. T80pa получает такт только тогда, когда у него включено разрешение (CEN_p, CEN_n), сброс или загрузка состояния: в остальные такты он не меняется.
param([string]$In,[string]$Out,[string]$Mc)
$t=[IO.File]::ReadAllText((Resolve-Path $In)); $en=New-Object Text.UTF8Encoding $false
function Must($c,$m){ if(-not $c){ throw "fast.ps1: $m" } }
$i=$t.IndexOf('module t80_mcode_'); Must ($i -ge 0) 'нет t80_mcode'; $e=$t.IndexOf('endmodule',$i)+9; $m=$t.Substring($i,$e-$i)
$n=[regex]::Match($m,'module (\w+)').Groups[1].Value; $h=$m.Substring(0,$m.IndexOf(');')+2)
$ps=[regex]::Matches($h,'(input|output)\s+(?:\[(\d+):0\]\s+)?(\\\S+ |\w+)')
$ins=@();$outs=@();$ni=0;$no=0; foreach($p in $ps){ $w=if($p.Groups[2].Success){[int]$p.Groups[2].Value+1}else{1}; if($p.Groups[1].Value -eq 'input'){$ins+=$p.Groups[3].Value;$ni+=$w}else{$outs+=$p.Groups[3].Value;$no+=$w} }
Must ($ni -le 32 -and $no -le 128) "порты: $ni входов, $no выходов"
$im="{$($ins -join ', ')}"; $om="{$($outs -join ', ')}"
$new="$h`n  import `"DPI-C`" pure function longint unsigned mcode_lo(input int unsigned k);`n  import `"DPI-C`" pure function longint unsigned mcode_hi(input int unsigned k);`n  wire [31:0] k_ = {$(32-$ni)'d0, $im};`n  wire [127:0] o_ = {mcode_hi(k_), mcode_lo(k_)};`n  assign $om = o_[$($no-1):0];`nendmodule"
$con=(($ins+$outs)|%{".$_($_)"}) -join ', '; $dec=[regex]::Matches($h,'(?:input|output)\s+((?:\[\d+:0\]\s+)?(?:\\\S+ |\w+))')|%{"  wire $($_.Groups[1].Value);"}
[IO.File]::WriteAllText($Mc,"$m`nmodule mc(input [31:0] k, output [63:0] lo, output [63:0] hi);`n$($dec -join "`n")`n  assign $im = k[$($ni-1):0];`n  assign {hi, lo} = {$(128-$no)'d0, $om};`n  $n u ($con);`nendmodule`n",$en)
$t=$t.Substring(0,$i)+$new+$t.Substring($e)
# Узел получает такт, только если в этом такте у него что-то может измениться: $Force — условие на входы (имя_i) и состояние, взято из VHDL.
# $Latch: входы запоминаются на спаде такта, чтобы и логика за ними не пересчитывалась впустую; $Cmp — входы, от которых зависят выходы напрямую
function Gate($mod,$clk,$Force,$Latch,$Cmp,$Extra=''){
  $i=$script:t.IndexOf("module $mod"); Must ($i -ge 0) "нет $mod"; $e=$script:t.IndexOf(');',$i)+2; $h=$script:t.Substring($i,$e-$i); $w=@();$a=@();$b=@()
  $name=[regex]::Match($h,'module (\w+)').Groups[1].Value
  $h2=[regex]::Replace($h,"input\s+$clk\b","input  ${clk}_i"); Must ($h2 -ne $h) "нет $clk у $mod"
  foreach($n in $Latch){ $m=[regex]::Match($h2,"input\s+(\[\d+:0\]\s+)?$n\b"); Must $m.Success "нет $n у $mod"; $h2=$h2.Insert($m.Index+$m.Length,"_i"); $w+="  reg $($m.Groups[1].Value)$n;"; $a+="${n}_i"; $b+=$n }
  $c=$Force; foreach($n in $Cmp){ $c+=" | (${n}_i != $n)" }
  $x="`n$($w -join "`n")`n$Extra`n  wire ce_ = $c;`n  reg en_ = 1'b1; always @(negedge ${clk}_i) en_ <= ce_;`n  wire $clk = ${clk}_i & en_;"
  if($a){ $x+="`n  wire nclk_ = ~${clk}_i & ce_; always @(posedge nclk_) {$($b -join ', ')} <= {$($a -join ', ')};" }
  $body=$script:t.Substring($e); $k=$body.IndexOf('endmodule'); $script:t=$script:t.Substring(0,$i)+$h2+'/*GATE*/'+$body.Substring(0,$k)+$x+"`n"+$body.Substring($k)
  # подключения узла: имена входов с _i
  $script:t=[regex]::Replace($script:t,"(?s)\n  $name \w+ \(.*?\);",{ param($q) $r=$q.Value; foreach($n in @($clk)+$Latch){ $r=$r.Replace(".$n(",".${n}_i(") }; $r })
}
Gate 't80_Brtl' 'clk_n' 'cen_i | dirset_i | ~reset_n' @('cen','wait_n','int_n','nmi_n','busrq_n','dinst','di','r800_mode','out0','dirset','dir') @()
Gate 't80pa_' 'clk' 'cen_p | cen_n | ~reset_n | dirset' @() @()
$t=$t.Replace('.clk_n_i(clk)','.clk_n_i(clk_i)')
Gate 'pit8253_' 'clk' 'ce_i | wr_i | rd_end_i' @('ce','wr','rd_end','a','d') @('a')
Gate 'ay8912_' 'clk' 'ev_ | ev_d' @('ce','reset','wr_sel','wr_dat','d','st_load','st') @() "  wire ev_ = ce_i | reset_i | wr_sel_i | wr_dat_i | st_load_i; reg ev_d = 1'b1; always @(posedge clk_i) ev_d <= ev_;"
# дисковод: после любого события ещё два такта (запись и чтение памяти разметки); 1024 такта после смены диска — стирание разметки
Gate 'fdc_' 'clk' 'tick_i | ev_ | ev_d | ev_e' @('reset','tick','rd','wr','beta','acc','rg','d','nca','ncb','mq','mack') @() "  reg [10:0] sw_ = 0; reg [13:0] nc_ = 0; always @(posedge clk_i) begin nc_ <= {nca_i, ncb_i}; if (reset_i || nc_ != {nca_i, ncb_i} || (iwe && iwd[16])) sw_ <= 0; else if (!sw_[10]) sw_ <= sw_ + 11'd1; end`n  wire ev_ = rd_i | wr_i | reset_i | req | need | fill | ~sw_[10]; reg ev_d = 1'b1, ev_e = 1'b1; always @(posedge clk_i) begin ev_d <= ev_; ev_e <= ev_d; end"
# клавиатура PS/2 спит, пока линии в покое и байт не начат
Gate 'ps2kbd_' 'clk' "reset | ~ps2_clk | ~ps2_dat | (n != 0) | (cs != 3'b111) | (ds != 3'b111) | ~cf | ~cfd | (flt != 0)" @() @()
# Служебный процессор вне меню крутит цикл main: in a,(1) : and 1 : jr z,main. Пока клавиатура молчит, каждый оборот одинаков,
# поэтому процессор замирает ровно на целое число оборотов. Будит его начало байта PS/2 — примерно за 1 мс до того, как клавиша дойдёт до порта.
$i=$t.IndexOf('module rom_svc_'); Must ($i -ge 0) 'нет rom_svc'; $rom=New-Object byte[] 8192
foreach($m in [regex]::Matches($t.Substring($i,$t.IndexOf('endmodule',$i)-$i),"\[(\d+)\] = 8'b([01]{8});")){ $rom[[int]$m.Groups[1].Value]=[Convert]::ToByte($m.Groups[2].Value,2) }
$ad=-1; for($k=0;$k -lt 8186;$k++){ if($rom[$k] -eq 0xDB -and $rom[$k+1] -eq 1 -and $rom[$k+2] -eq 0xE6 -and $rom[$k+3] -eq 1 -and $rom[$k+4] -eq 0x28 -and $rom[$k+5] -eq 0xFA){ $ad=$k; break } }
Must ($ad -ge 0) 'в rom_svc нет цикла ожидания'
$i=$t.IndexOf('module svc_'); $e=$t.IndexOf('endmodule',$i)
$z=@"

  wire idle_ = ~byte_de2_115.u_kbd.ce_ & ~keys[8] & ~reset;
  reg hit_ = 0, frz_ = 0; reg [9:0] cnt_ = 0, per_ = 0, fc_ = 0;
  wire at_ = ~m1_n & (a == 16'd$ad);
  always @(posedge clk_i)
    if (frz_) begin if (fc_ == per_ - 10'd1) begin fc_ <= 0; if (!idle_) frz_ <= 0; end else fc_ <= fc_ + 10'd1; end
    else begin
      hit_ <= at_; cnt_ <= (at_ & ~hit_) ? 10'd1 : &cnt_ ? cnt_ : cnt_ + 10'd1;
      if (at_ & ~hit_) begin per_ <= cnt_; if (idle_ && cnt_ == per_ && !cnt_[0] && !(&cnt_)) begin frz_ <= 1; fc_ <= 0; end end
    end

"@
$b=$t.Substring($i,$e-$i); $b2=[regex]::Replace($b,'\.cen_p\((\w+)\)','.cen_p($1 & ~frz_)'); $b2=[regex]::Replace($b2,'\.cen_n\((\w+)\)','.cen_n($1 & ~frz_)'); Must ($b2 -ne $b) 'нет cen_p в svc'
# пока процессор замер и обмена нет, спит и логика вокруг него; счётчик времени ms и делитель такта ph идут всегда
$b3=$b2; foreach($n in 'ms','ph'){ $m=[regex]::Match($b3,"\n    $n = (\w+);"); Must $m.Success "нет $n в svc"; $b4=[regex]::Replace($b3,"always @\(posedge clk\)(\s+$($m.Groups[1].Value) <=)",'always @(posedge clk_i)$1'); Must ($b4 -ne $b3) "нет регистра $n"; $b3=$b4 }
$t=$t.Substring(0,$i)+$b3+$z+$t.Substring($e)
Gate 'svc_' 'clk' '~frz_ | ~set_[2] | reset | dwr | spi_busy | req | mack | menu | (dm != 0)' @() @() "  reg [2:0] set_ = 0; always @(posedge clk_i) set_ <= (~frz_ | dwr | spi_busy | req | menu) ? 3'd0 : set_[2] ? set_ : set_ + 3'd1;"
# у процессора меню своё разрешение: такт к нему идёт в обход спящего узла, иначе после пробуждения он пропустит импульс
$i=$t.IndexOf('module svc_'); $e=$t.IndexOf('endmodule',$i); $b=$t.Substring($i,$e-$i); $b2=[regex]::Replace($b,'(?s)(t80pa_\w+ \w+ \(.*?\.clk_i\()clk\)','${1}clk_i)'); Must ($b2 -ne $b) 'нет t80pa в svc'; $t=$t.Substring(0,$i)+$b2+$t.Substring($e)
Gate 'sram8_' 'clk' '(n != 0) | freq | sreq | ev_d | ev_e' @() @() "  reg ev_d = 1'b1, ev_e = 1'b1; always @(posedge clk_i) begin ev_d <= (n != 0) | freq | sreq; ev_e <= ev_d; end"
$t=$t.Replace('/*GATE*/','')
[IO.File]::WriteAllText($Out,$t,$en); "микрокод: $ni -> $no бит"
