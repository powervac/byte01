# Параллельный прогон случаев cases\list.txt: каждый — отдельный процесс GHDL, 2 кадра
param([int]$Jobs=8,[int]$Frames=2)
$root=(Resolve-Path $PSScriptRoot\..).Path; $g='G:\ghdl_byte\dist\bin\ghdl.exe'
$sw=[Diagnostics.Stopwatch]::StartNew(); $ps=@()
foreach ($l in Get-Content $root\cases\list.txt) {
  $n,$m,$p,$c=$l.Split(' ')
  while (@($ps|?{-not $_.HasExited}).Count -ge $Jobs) { Start-Sleep -Milliseconds 200 }
  $a="-r --std=93c -fsynopsys -frelaxed -fexplicit --workdir=$root tb_core -gM128=$m -gPENT=$p -gCOMPAT=$c -gFRAMES=$Frames -gLOGFRAMES=$Frames --ieee-asserts=disable"
  $ps+=Start-Process $g $a -WorkingDirectory $root\cases\$n -NoNewWindow -PassThru -RedirectStandardError $root\cases\$n\err.txt -RedirectStandardOutput $root\cases\$n\log.txt
}
$ps|%{$_.WaitForExit()}
"$($ps.Count) runs, $([int]$sw.Elapsed.TotalSeconds) s"; Get-ChildItem $root\cases\*\err.txt,$root\cases\*\log.txt|?{$_.Length}|%{$_.FullName;Get-Content $_ -TotalCount 3}
