#!/usr/bin/env bash
# Fails when a program or library in a macOS installer needs a newer macOS than the app says it runs
# on: one compiled here takes that from the machine, and older Macs would refuse to load it.
set -euo pipefail
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
unzip -q release/*-mac.zip -d "$dir"
app=$(find "$dir" -maxdepth 1 -name '*.app')
says=$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$app/Contents/Info.plist")
bad=0; seen=0
while IFS= read -r file; do
  case "$(file -b "$file")" in *Mach-O*) ;; *) continue ;; esac
  # -m: a name ending in "(Renderer)" is not a member of an archive.
  needs=$(otool -m -l "$file" | awk '/LC_VERSION_MIN_MACOSX/ { old = 1 } ($1 == "minos" || (old && $1 == "version")) && !n++ { print $2 }')
  [ -n "$needs" ] || { echo "::error::${file#"$dir"/} does not say which macOS it needs"; bad=1; continue; }
  seen=$((seen + 1))
  if [ "$(printf '%s\n%s\n' "$says" "$needs" | sort -V | tail -n 1)" != "$says" ]; then
    echo "::error::${file#"$dir"/} needs macOS $needs; the app says $says"; bad=1
  fi
done < <(find "$app" -type f \( -name '*.node' -o -name '*.dylib' -o -perm +111 \))
[ "$seen" -gt 0 ] || { echo "::error::found no program to look at"; exit 1; }
[ "$bad" = 0 ] && echo "$seen programs and libraries run on macOS $says"
exit "$bad"
