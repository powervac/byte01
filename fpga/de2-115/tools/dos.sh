#!/bin/bash
# Сеансы TR-DOS целиком: эмулятор против ядра прошивки.  tools/dos.sh папка [-Keep: не пересылать готовые сеансы]
set -e; T=$(mkdir -p "$1"; cd "$1"; pwd); cd "$(dirname "$0")/.."; PC=${PC:-pc}; export COPYFILE_DISABLE=1
X=(); if [ "$2" != -Keep ]; then node sim/dos.js make "$T/dos" | grep "команд ВГ93"; X=(-C "$T" dos); fi
tar --no-xattrs --exclude=result.txt -czf - rtl rom sim tools "${X[@]}" | ssh $PC 'cmd /c "(if not exist G:\ghdl_byte\sim2\dosrun mkdir G:\ghdl_byte\sim2\dosrun) && cd /d G:\ghdl_byte\sim2\dosrun && tar -xzf -"'
ssh $PC "powershell -NoProfile -ExecutionPolicy Bypass -File G:\\ghdl_byte\\sim2\\dosrun\\tools\\dos.ps1" | iconv -f CP866 -t UTF-8 | { grep -i "error\| с" || true; }
ssh $PC 'cmd /c "cd /d G:\ghdl_byte\sim2\dosrun && tar --exclude=*.bin -cf - dos"' | tar -xf - -C "$T"; cat "$T"/dos/*/result.txt
