# AY, периферия и VGA — четыре процесса сразу
$root=(Resolve-Path $PSScriptRoot\..).Path; $g='G:\ghdl_byte\dist\bin\ghdl.exe'; New-Item -ItemType Directory -Force $root\periph_pent|Out-Null
$ps=foreach($x in @('tb_ay','periph',''),@('tb_periph','periph',''),@('tb_vga','periph',''),@('tb_vga','periph_pent','-gPENT=1')){
 Start-Process $g "-r --std=93c -fsynopsys -frelaxed -fexplicit --workdir=$root $($x[0]) $($x[2]) --ieee-asserts=disable" -WorkingDirectory "$root\$($x[1])" -NoNewWindow -PassThru -RedirectStandardError "$root\$($x[1])\$($x[0]).err"}
$ps|%{$_.WaitForExit()}; Get-ChildItem $root\periph*\*.err|?{$_.Length}|%{$_.Name;Get-Content $_.FullName -TotalCount 5}
