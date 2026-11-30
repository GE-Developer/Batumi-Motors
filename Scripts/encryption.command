#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."

folders="Secrets Notes"
cache=".git/locked"
openssl="/usr/bin/openssl"
[ -x "$openssl" ] || openssl="openssl"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

decrypt() {
    mkdir -p "$2"
    "$openssl" enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -pass fd:3 -in "$1" 3<<<"$password" | tar -xzf - -C "$2"
}

encrypt() {
    "$openssl" enc -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -salt -pass fd:3 -out "$2" 3<<<"$password" < "$1"
}

same() {
    diff -rq -x ".DS_Store" -x "$3" "$1" "$2" >/dev/null 2>&1
}

plain_files() {
    (cd "$1" && find . -type f ! -name "$1.enc" ! -name ".DS_Store") | sort
}

archived_files() {
    (cd "$1" && find . -type f ! -name ".DS_Store") | sort
}

archive_of() {
    if [ -f "$1/$1.enc" ]; then
        echo "$1/$1.enc"
    elif [ -f "$cache/$1.enc" ]; then
        echo "$cache/$1.enc"
    fi
}

ask_password() {
    read -rsp "Password: " password
    echo

    if [ -z "$password" ]; then
        echo "Password cannot be empty" >&2
        exit 1
    fi
}

show_status() {
    for folder in $folders; do
        [ -d "$folder" ] || continue
        count="$(plain_files "$folder" | wc -l | tr -d ' ')"

        if [ "$count" -gt 0 ]; then
            echo "$folder: decrypted ($count files)"
        elif [ -f "$folder/$folder.enc" ]; then
            echo "$folder: encrypted"
        fi
    done
}

lock() {
    pending=0

    for folder in $folders; do
        [ -d "$folder" ] || continue

        # A file in a subfolder with the archive's name would be left out of
        # the archive and then deleted together with the readable files.
        if [ -n "$(find "$folder" -mindepth 2 -type f -name "$folder.enc")" ]; then
            echo "$folder: a file in a subfolder is named $folder.enc, rename it first. Nothing changed" >&2
            exit 1
        fi

        if [ -n "$(plain_files "$folder")" ]; then
            pending=1
        fi
    done

    if [ "$pending" -eq 0 ]; then
        found=0

        for folder in $folders; do
            if [ -f "$folder/$folder.enc" ]; then
                echo "$folder: already encrypted"
                found=1
            fi
        done

        [ "$found" -eq 1 ] || echo "Nothing to encrypt: Notes and Secrets have no files"
        exit 0
    fi

    known=0

    for folder in $folders; do
        if [ -n "$(archive_of "$folder")" ]; then
            known=1
        fi
    done

    ask_password

    if [ "$known" -eq 0 ]; then
        read -rsp "Repeat password: " again
        echo

        if [ "$password" != "$again" ]; then
            echo "Passwords do not match" >&2
            exit 1
        fi

        if printf '%s' "$password" | LC_ALL=C grep -q '[^ -~]'; then
            read -rp "The password has non-Latin characters, check the keyboard layout. Continue? (y/n) " answer

            if [ "$answer" != "y" ]; then
                echo "Nothing changed"
                exit 1
            fi
        fi
    fi

    for folder in $folders; do
        old="$(archive_of "$folder")"
        [ -n "$old" ] || continue

        if ! decrypt "$old" "$work/old/$folder" 2>/dev/null; then
            echo "Wrong password for the previous $folder archive, nothing changed" >&2
            exit 1
        fi
    done

    # New files put next to an archive that was never decrypted: rebuilding the
    # archive from the folder alone would drop everything that is only inside it.
    for folder in $folders; do
        [ -f "$folder/$folder.enc" ] && [ -d "$work/old/$folder" ] || continue

        missing="$(comm -23 <(archived_files "$work/old/$folder") <(plain_files "$folder"))"

        if [ -n "$missing" ]; then
            echo "$folder is still encrypted, and new files were put next to the archive." >&2
            echo "Encrypting now would drop these files from the archive:" >&2
            echo "$missing" >&2
            echo "Decrypt first (d), your new files stay in place, then encrypt again. Nothing changed" >&2
            exit 1
        fi
    done

    for folder in $folders; do
        [ -d "$folder" ] || continue
        archive="$folder/$folder.enc"
        plain_files "$folder" > "$work/$folder.list"

        if [ ! -s "$work/$folder.list" ]; then
            if [ -f "$archive" ]; then
                echo "$folder: already encrypted"
            fi

            continue
        fi

        old="$(archive_of "$folder")"

        if [ -n "$old" ] && same "$work/old/$folder" "$folder" "$folder.enc"; then
            if [ "$old" != "$archive" ]; then
                mv "$old" "$archive"
            fi
        else
            tar -czf "$work/$folder.tar.gz" -C "$folder" -T "$work/$folder.list"
            encrypt "$work/$folder.tar.gz" "$work/$folder.enc"

            if ! decrypt "$work/$folder.enc" "$work/check/$folder" || ! same "$work/check/$folder" "$folder" "$folder.enc"; then
                echo "$folder: archive check failed, files left untouched. Empty folders and symbolic links inside $folder can cause this" >&2
                exit 1
            fi

            mv "$work/$folder.enc" "$archive"
        fi

        rm -f "$cache/$folder.enc"
        find "$folder" -mindepth 1 ! -path "$archive" -delete
        echo "$folder: encrypted"
    done
}

unlock() {
    found=0

    for folder in $folders; do
        if [ -f "$folder/$folder.enc" ]; then
            found=1
        fi
    done

    if [ "$found" -eq 0 ]; then
        echo "Nothing to decrypt: no encrypted archives" >&2
        exit 1
    fi

    ask_password

    for folder in $folders; do
        archive="$folder/$folder.enc"
        [ -f "$archive" ] || continue

        if ! decrypt "$archive" "$work/new/$folder" 2>/dev/null; then
            echo "Wrong password or damaged archive: $archive" >&2
            exit 1
        fi
    done

    changed=""

    for folder in $folders; do
        [ -d "$work/new/$folder" ] || continue
        changed="$changed$(diff -rq -x ".DS_Store" -x "$folder.enc" "$work/new/$folder" "$folder" 2>/dev/null | sed -n 's/^Files .* and \(.*\) differ$/\1/p' || true)"
    done

    if [ -n "$changed" ]; then
        echo "These files differ from the archive and will be replaced:"
        echo "$changed"
        read -rp "Replace them? (y/n) " answer

        if [ "$answer" != "y" ]; then
            echo "Nothing changed"
            exit 0
        fi
    fi

    for folder in $folders; do
        [ -d "$work/new/$folder" ] || continue
        archive="$folder/$folder.enc"
        cp -R "$work/new/$folder/." "$folder/"

        if [ -d .git ]; then
            mkdir -p "$cache"
            mv "$archive" "$cache/$folder.enc"
        else
            rm "$archive"
        fi

        echo "$folder: decrypted"
    done

    echo "Encrypt again before committing."
}

show_status
read -rp "Encrypt or decrypt? (e/d) " action

case "$action" in
    e) lock ;;
    d) unlock ;;
    *) echo "Nothing changed" ;;
esac
