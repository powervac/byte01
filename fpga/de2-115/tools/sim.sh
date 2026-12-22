#!/bin/bash
# Полная проверка: tools/sim.sh папка [снимки.sna ...]. Модель считается на компьютере с Windows
# (GHDL в G:\ghdl_byte), имя SSH — в переменной PC.
set -e; T=$(mkdir -p "$1"; cd "$1"; pwd); shift; cd "$(dirname "$0")/.."; PC=${PC:-pc}
export COPYFILE_DISABLE=1
rm -rf "$T/cases"; mkdir -p "$T/cases"; node sim/cases.js make "$T/cases" "$@"
tar --no-xattrs -czf - rtl rom sim tools -C "$T" cases | ssh -o BatchMode=yes $PC 'cmd /c "cd /d G:\ghdl_byte\sim && (if exist cases rmdir /s /q cases) && tar -xzf -"'
R="powershell -NoProfile -ExecutionPolicy Bypass -File G:\\ghdl_byte\\sim\\tools"
ssh -o BatchMode=yes $PC "$R\\build.ps1"; ssh -o BatchMode=yes $PC "$R\\run.ps1"
ssh -o BatchMode=yes $PC 'cmd /c "cd /d G:\ghdl_byte\sim && tar --exclude=state.* --exclude=ref.json -czf - cases"' | tar -xzf - -C "$T"
node sim/cases.js check "$T/cases"
