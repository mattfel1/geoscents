#!/bin/bash

# Copies the server's /scratch down to /home/mattf/geoscents_backups/scratch0, keeping 21 nights (scratch0..scratch20).
# Runs nightly from geoscents_nightly.sh (Windows Task Scheduler).
#
# One compressed tar stream over ssh (about a minute), not scp -r file by file: that took ~3 hours for the ~33k files,
# and on 2026-12-02 a network blip on this end cut it off halfway. The copy goes to a temporary folder and is checked
# (file count) before the old backups are rotated, so a failed night never pushes out a good backup.
backup_dir='/home/mattf/geoscents_backups'
max_backup=20
incoming=${backup_dir}/incoming

rm -rf "$incoming"
mkdir -p "$incoming"
if ! ssh -o ServerAliveInterval=15 root@geoscents.net 'tar czf - -C /scratch . 2>/dev/null' | tar xzf - -C "$incoming"; then
    echo "$(date): BACKUP FAILED (the copy was interrupted). Kept the previous backups as they were."
    rm -rf "$incoming"
    exit 1
fi
expected=$(ssh root@geoscents.net 'find /scratch -type f | wc -l')
got=$(find "$incoming" -type f | wc -l)
if [ -z "$expected" ] || [ "$got" -lt $((expected * 98 / 100)) ]; then
    echo "$(date): BACKUP INCOMPLETE ($got of ${expected:-?} files). Kept the previous backups as they were."
    rm -rf "$incoming"
    exit 1
fi

# A good copy: rotate (scratch19 -> scratch20, ..., scratch0 -> scratch1) and put it in as scratch0
rm -rf "${backup_dir}/scratch${max_backup}"
for (( c=max_backup-1; c>=0; c-- )); do
    if [ -d "${backup_dir}/scratch${c}" ]; then mv "${backup_dir}/scratch${c}" "${backup_dir}/scratch$((c+1))"; fi
done
mv "$incoming" "${backup_dir}/scratch0"
touch "${backup_dir}/scratch0/$(date)"
echo "$(date): backup OK, $got files"
