# Сборка виртуальной платы: VHDL -> Verilog (GHDL) -> C++ (Verilator) -> board.exe (g++ из w64devkit). Инструменты — в G:\ghdl_byte
$ErrorActionPreference='Continue'; Set-Location $PSScriptRoot\..; $T='G:\ghdl_byte'; $g="$T\dist\bin\ghdl.exe"; $o=@('--std=93c','-fsynopsys','-frelaxed','-fexplicit')
$b='vboard\obj'; New-Item -ItemType Directory -Force $b|Out-Null; $sw=[Diagnostics.Stopwatch]::StartNew()
$f=@('T80_Pack','T80_ALU','T80_MCode','T80_Reg','T80','T80pa'|%{"rtl/t80/$_.vhd"})+(Get-ChildItem rom/*.vhd|%{"rom/"+$_.Name})+@('ram128','video','pit8253','ay8912','fdc','byte_core','vga','ps2kbd','codec','sound','sram8','svc','osd','byte_de2_115'|%{"rtl/$_.vhd"})
& $g -a --workdir=$b @o @f 2>&1|%{"$_"}|?{$_ -match 'error'}
cmd /c "$g --synth --workdir=$b $($o -join ' ') --latches --out=verilog byte_de2_115 > $b\byte.v 2> $b\synth.log"; if ($LASTEXITCODE) { Get-Content $b\synth.log -Tail 10; exit 1 }
$env:PATH="$T\w64devkit\bin;$env:PATH"; $env:VERILATOR_ROOT="$T/verilator/ucrt64/share/verilator"
if (Test-Path $b\v) { Remove-Item $b\v\*.cpp,$b\v\*.h }
& "$PSScriptRoot\fast.ps1" $b\byte.v "$PWD\$b\fast.v" "$PWD\$b\mc.v"; if (-not $?) { exit 1 }
cmd /c "$T\verilator\ucrt64\bin\verilator_bin.exe --cc -O3 --x-assign fast --x-initial fast --no-timing -Wno-fatal -Wno-lint -Wno-style --prefix Vmc --top-module mc --Mdir vboard/obj/v $b\mc.v 2> $b\mc.log"; if ($LASTEXITCODE) { Get-Content $b\mc.log -TotalCount 20; exit 1 }
cmd /c "$T\verilator\ucrt64\bin\verilator_bin.exe --cc -O3 --x-assign fast --x-initial fast --no-timing --pins-inout-enables -Wno-fatal -Wno-lint -Wno-style --top-module byte_de2_115 --Mdir vboard/obj/v $b\fast.v vboard\altpll.v 2> $b\ver.log"; if ($LASTEXITCODE) { Get-Content $b\ver.log -TotalCount 20; exit 1 }
$V="$env:VERILATOR_ROOT/include"; $src=@(Get-ChildItem vboard\obj\v\*.cpp|%{"vboard/obj/v/"+$_.Name})+@("$V/verilated.cpp","$V/verilated_threads.cpp","$V/verilated_dpi.cpp",'vboard/board.cpp')
$fl="-std=c++20 -O3 -march=native -fno-strict-aliasing -DVL_IGNORE_UNKNOWN_ARCH -DVM_COVERAGE=0 -DVM_SC=0 -DVM_TRACE=0 -DVM_TRACE_FST=0 -DVM_TRACE_VCD=0 -DVM_TIMING=0 -DVERILATOR=1 -I$V -I$V/vltstd -Ivboard/obj/v".Split(' ')
# два прохода: первый собирает статистику на 30 кадрах, второй оптимизирует по ней
function Build($extra){
 $ps=$src|%{ $n=[IO.Path]::GetFileNameWithoutExtension($_); Start-Process "$T\w64devkit\bin\g++.exe" "$($fl -join ' ') $extra -c $_ -o $b/$n.o" -NoNewWindow -PassThru -RedirectStandardError "$b\$n.err" }; $ps|%{$_.WaitForExit()}
 Get-ChildItem $b\*.err|?{Select-String $_ -Pattern 'error' -Quiet}|%{$_.Name;Get-Content $_ -TotalCount 12}
 & g++ -static $extra.Split(' ') -o vboard/board.exe ($src|%{"$b/"+[IO.Path]::GetFileNameWithoutExtension($_)+'.o'}) -lgdi32 -lcomdlg32 -lbcrypt -lpsapi -lmfplat -lmfreadwrite -lmfuuid -lole32 -lshell32 2>&1|select -First 15|%{"$_"} }
Get-ChildItem $b -Recurse -Filter *.gcda|Remove-Item
Build '-fprofile-generate -fprofile-update=single'; & vboard\board.exe --shot 30 $b\t.bmp 0; Build '-fprofile-use -fprofile-partial-training -Wno-missing-profile'
"$([int]$sw.Elapsed.TotalSeconds) s"; Get-Item vboard\board.exe|%{"$($_.Name) $($_.Length)"}
