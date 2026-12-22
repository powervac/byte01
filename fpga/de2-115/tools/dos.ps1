# Сеансы TR-DOS: сборка ядра для sim/core_vl.cpp и параллельный прогон папок dos\*
Set-Location $PSScriptRoot\..; $T='G:\ghdl_byte'; $g="$T\dist\bin\ghdl.exe"; $o='--std=93c -fsynopsys -frelaxed -fexplicit'; $b='dosobj'; New-Item -ItemType Directory -Force $b|Out-Null; $sw=[Diagnostics.Stopwatch]::StartNew()
$f=@('T80_Pack','T80_ALU','T80_MCode','T80_Reg','T80','T80pa'|%{"rtl/t80/$_.vhd"})+(Get-ChildItem rom/*.vhd|%{"rom/"+$_.Name})+@('ram128','video','pit8253','ay8912','fdc','byte_core'|%{"rtl/$_.vhd"})
cmd /c "$g -a --workdir=$b $o $($f -join ' ') 2>&1"; cmd /c "$g --synth --workdir=$b $o --latches --out=verilog byte_core > $b\core.v 2> $b\synth.log"; if ($LASTEXITCODE) { Get-Content $b\synth.log -Tail 10; exit 1 }
$env:PATH="$T\w64devkit\bin;$env:PATH"; $env:VERILATOR_ROOT="$T/verilator/ucrt64/share/verilator"; $V="$env:VERILATOR_ROOT/include"
cmd /c "$T\verilator\ucrt64\bin\verilator_bin.exe --cc -O3 --x-assign fast --x-initial fast --no-timing -Wno-fatal -Wno-lint -Wno-style --top-module byte_core --Mdir $b/v $b\core.v 2> $b\ver.log"; if ($LASTEXITCODE) { Get-Content $b\ver.log -TotalCount 20; exit 1 }
$src=@(Get-ChildItem $b\v\*.cpp|%{"$b/v/"+$_.Name})+@("$V/verilated.cpp","$V/verilated_threads.cpp",'sim/core_vl.cpp')
$fl="-std=c++20 -O3 -march=native -fno-strict-aliasing -DVL_IGNORE_UNKNOWN_ARCH -DVM_COVERAGE=0 -DVM_SC=0 -DVM_TRACE=0 -DVM_TRACE_FST=0 -DVM_TRACE_VCD=0 -DVM_TIMING=0 -DVERILATOR=1 -I$V -I$V/vltstd -I$b/v"
$ps=$src|%{ $n=[IO.Path]::GetFileNameWithoutExtension($_); Start-Process "$T\w64devkit\bin\g++.exe" "$fl -c $_ -o $b/$n.o" -NoNewWindow -PassThru -RedirectStandardError "$b\$n.err" }; $ps|%{$_.WaitForExit()}
Get-ChildItem $b\*.err|?{Select-String $_ -Pattern 'error' -Quiet}|%{$_.Name;Get-Content $_ -TotalCount 12; $bad=1}
if ($bad) { exit 1 }
& g++ -static -o $b/core.exe ($src|%{"$b/"+[IO.Path]::GetFileNameWithoutExtension($_)+'.o'}) -lbcrypt -lpsapi 2>&1|select -First 15|%{"$_"}; "сборка $([int]$sw.Elapsed.TotalSeconds) с"
$ps=Get-ChildItem dos -Directory|%{ Start-Process "$b\core.exe" "dos/$($_.Name)" -NoNewWindow -PassThru }; $ps|%{$_.WaitForExit()}
"прогон $([int]$sw.Elapsed.TotalSeconds) с"
