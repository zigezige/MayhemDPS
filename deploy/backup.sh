#!/bin/sh
set -eu
umask 077
export TZ=CST-8
dump() {
    file="/backups/mayhemdps-$(date +%Y%m%d).dump"
    temp=$(mktemp /backups/.dump.XXXXXX)
    trap 'rm -f "$temp"' EXIT
    pg_dump -Fc -f "$temp"
    pg_restore -l "$temp" >/dev/null
    mv "$temp" "$file"
    trap - EXIT
    find /backups -type f -name 'mayhemdps-????????.dump' -mtime +29 -exec rm -f {} \;
}
if [ "${1:-}" = once ]; then
    dump
    exit
fi
while :; do
    if [ "$(date +%H%M)" = 0400 ]; then
        dump
    fi
    sleep 60
done
