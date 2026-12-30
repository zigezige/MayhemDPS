#!/bin/sh
set -eu
umask 077
export TZ=CST-8

log() {
    printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S %z')" "$*"
}

dump() (
    file="/backups/mayhemdps-$(date +%Y%m%d).dump"
    log "backup started: $file"
    temp=$(mktemp /backups/.dump.XXXXXX) || exit 1
    trap 'rm -f "$temp"' EXIT
    pg_dump -Fc -f "$temp" &&
        pg_restore -l "$temp" >/dev/null &&
        size=$(wc -c < "$temp") &&
        mv "$temp" "$file" || exit 1
    trap - EXIT
    log "backup complete: $file ($size bytes)"
    find /backups -type f -name 'mayhemdps-????????.dump' -mtime +29 -exec rm -f {} \;
)

backup() {
    dump || {
        log "backup failed" >&2
        return 1
    }
}

if [ "${1:-}" = once ]; then
    backup
    exit
fi

trap 'log "received stop signal, exiting"; exit 0' TERM INT
last_day=""
while :; do
    today=$(date +%Y%m%d)
    if [ "$(date +%H%M)" = 0400 ] && [ "$last_day" != "$today" ]; then
        if backup; then
            last_day=$today
        else
            sleep 60 & wait $!
            continue
        fi
    fi
    sleep 20 & wait $!
done
