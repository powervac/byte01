# Плата целиком (три набора переключателей) и загрузка с ленты: пять процессов сразу. Папки: <корень>\board с тестовыми ПЗУ и <корень>\tape
param([string]$Root)
$g='G:\ghdl_byte\dist\bin\ghdl.exe'; $o='--std=93c -fsynopsys -frelaxed -fexplicit'
$runs=@("$Root\board",'b48','tb_board','-gSWI=1 -gCODEC=1'),@("$Root\board",'b128','tb_board','-gSWI=10 -gCODEC=0'),@("$Root\board",'bmute','tb_board','-gSWI=16 -gCODEC=1'),
 @("$Root\tape",'tape48','tb_core','-gM128=0 -gFRAMES=6 -gLOGFRAMES=6'),@("$Root\tape",'tape128','tb_core','-gM128=1 -gFRAMES=6 -gLOGFRAMES=6')
$sw=[Diagnostics.Stopwatch]::StartNew()
$ps=foreach($r in $runs){ New-Item -ItemType Directory -Force "$($r[0])\$($r[1])"|Out-Null
 Start-Process $g "-r $o --workdir=$($r[0]) $($r[2]) $($r[3]) --ieee-asserts=disable" -WorkingDirectory "$($r[0])\$($r[1])" -NoNewWindow -PassThru -RedirectStandardError "$($r[0])\$($r[1])\err.txt" -RedirectStandardOutput "$($r[0])\$($r[1])\log.txt" }
$ps|%{$_.WaitForExit()}; "$([int]$sw.Elapsed.TotalSeconds) s"
foreach($r in $runs){ Get-Content "$($r[0])\$($r[1])\err.txt","$($r[0])\$($r[1])\log.txt" -TotalCount 3 }
