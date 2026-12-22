#!/bin/bash
# Проверка AY, ВИ53, клавиатуры, кодека и VGA: tools/periph.sh папка
set -e; T=$(mkdir -p "$1"; cd "$1"; pwd); cd "$(dirname "$0")/.."; PC=${PC:-pc}; export COPYFILE_DISABLE=1
rm -rf "$T/periph" "$T/periph_pent"; node sim/periph.js make "$T/periph"
tar --no-xattrs -czf - rtl rom sim tools -C "$T" periph | ssh -o BatchMode=yes $PC 'cmd /c "cd /d G:\ghdl_byte\sim && tar -xzf -"'
R="powershell -NoProfile -ExecutionPolicy Bypass -File G:\\ghdl_byte\\sim\\tools"
ssh -o BatchMode=yes $PC "$R\\build.ps1"; ssh -o BatchMode=yes $PC "$R\\periph.ps1"
ssh -o BatchMode=yes $PC 'cmd /c "cd /d G:\ghdl_byte\sim && tar -czf - periph periph_pent"' | tar -xzf - -C "$T"
node sim/periph.js check "$T/periph"
