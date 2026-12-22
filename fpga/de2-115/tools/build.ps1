# Сборка модели. Папка — G:\ghdl_byte\sim
Set-Location $PSScriptRoot\..
$g='G:\ghdl_byte\dist\bin\ghdl.exe'; $o=@('--std=93c','-fsynopsys','-frelaxed','-fexplicit')
$f=@('T80_Pack','T80_ALU','T80_MCode','T80_Reg','T80','T80pa'|%{"rtl/t80/$_.vhd"})+(Get-ChildItem rom/*.vhd|%{"rom/"+$_.Name})+@('sim/ram128_sim.vhd')+@('video','pit8253','ay8912','fdc','byte_core','vga','ps2kbd','codec','sound','sram8','svc','osd'|%{"rtl/$_.vhd"})+@('sim/altpll_sim.vhd','rtl/byte_de2_115.vhd')+@(Get-ChildItem sim/tb_*.vhd|%{"sim/"+$_.Name})
& $g -a @o @f 2>&1 | %{"$_"} | ?{$_ -match 'error'} | select -First 30
& $g -e @o tb_core 2>&1 | %{"$_"} | ?{$_ -match 'error'} | select -First 30
