set -f
export LC_ALL=C
die() { printf 'error %s\n' "$1"; exit 1; }
b64() { base64 | tr -d '\r\n'; }
physical() { (cd -P "$1" && pwd -P); }
within() {
  case $2 in "$1"|"$1"/*) return 0 ;; *) return 1 ;; esac
}
directory() {
  [ -d "$1" ] && [ ! -L "$1" ] || die not_a_directory
  actual=$(physical "$1") || die not_a_directory
  [ "$actual" = "$1" ] || die symlink_not_allowed
}
existing() { [ -e "$1" ] || [ -L "$1" ]; }
metadata() {
  if stat -c '%i %h %s %Y %a %b %d' "$1" 2>/dev/null; then return; fi
  stat -f '%i %l %z %m %Lp %b %d' "$1"
}
row() {
  if [ -L "$1" ]; then kind=symlink
  elif [ -d "$1" ]; then kind=dir
  elif [ -f "$1" ]; then kind=file
  else kind=other; fi
  meta=$(metadata "$1") || return 0
  printf 'row %s %s %s\n' "$(printf %s "$1" | b64)" "$kind" "$meta"
}

op=$1; path=$2; root=$3; target=$4; target_root=$5; flag=$6; limit=$7; offset=$8; expected=$9
if [ "$op" = probe ]; then
  for path do
    [ "$path" = probe ] && continue
    if [ -d "$path" ] && [ -r "$path" ] && [ -x "$path" ]; then
      printf 'ready %s\n' "$(printf %s "$path" | b64)"
    fi
  done
  exit 0
fi
real_root=$(physical "$root") || die file_root_unavailable
[ "$real_root" != / ] && within "$root" "$path" || die file_path_forbidden
if [ "$path" = "$root" ]; then
  source=$real_root
  case $op in stat|list|list-paths|search|search-stats|du) ;; *) die file_root_protected ;; esac
else source=$real_root/${path#"$root"/}; fi
if [ -n "$target" ]; then
  real_target_root=$(physical "$target_root") || die file_root_unavailable
  [ "$real_target_root" != / ] && within "$target_root" "$target" || die file_path_forbidden
  [ "$target" != "$target_root" ] || die file_root_protected
  destination=$real_target_root/${target#"$target_root"/}
  directory "${destination%/*}"
  [ "$destination" != "$source" ] || die same_path
fi
if [ "$op" = mkdir ] && [ "$flag" = true ]; then
  remaining=${source#"$real_root"/}
  current=$real_root
  while [ -n "$remaining" ]; do
    component=${remaining%%/*}
    current=$current/$component
    if ! existing "$current"; then mkdir "$current" || die file_access_denied; fi
    directory "$current"
    [ "$remaining" != "$component" ] || break
    remaining=${remaining#*/}
  done
  exit 0
fi
[ "$source" = "$real_root" ] || directory "${source%/*}"

case $op in
  search|list-paths)
    directory "$source"
    printf '%s\0' "$source"
    if [ "$op" = list-paths ]; then set -- -maxdepth 1; else set -- -xdev; fi
    find "$source" "$@" -mindepth 1 -print0
    ;;
  search-stats)
    directory "$source"
    shift 10
    for item do
      full="$source/$item"
      directory "$(dirname "$full")"
      if existing "$full"; then row "$full"; fi
    done
    ;;
  list|du)
    directory "$source"
    walker="${10}"
    if [ "$op" = list ]; then set -- -maxdepth 1; else set -- -xdev; fi
    printf 'base %s\n' "$(printf %s "$source" | b64)"
    find "$source" "$@" -mindepth 1 -print0 | {
      # GNU, BSD and BusyBox xargs accept NUL-delimited names. Use argument
      # shuffling with fixed code so spaces, apostrophes and newlines stay data.
      xargs -0 sh -c "$walker" sh
    }
    ;;
  stat)
    existing "$source" || die file_not_found
    row "$source"
    ;;
  read)
    [ -f "$source" ] && [ ! -L "$source" ] || die not_a_text_file
    meta=$(metadata "$source") || die file_not_found
    printf 'meta %s\n' "$meta"
    dd if="$source" bs=1 skip="$offset" count="$limit" 2>/dev/null | b64
    printf '\n'
    ;;
  mkdir) mkdir "$source" || { existing "$source" && die file_exists; die file_access_denied; } ;;
  move|hardlink)
    [ ! -L "$source" ] && { [ -f "$source" ] || [ -d "$source" ]; } || die symlink_not_allowed
    [ ! -L "$destination" ] || die symlink_not_allowed
    source_meta=$(metadata "$source") || die file_not_found
    parent_meta=$(metadata "${destination%/*}") || die not_a_directory
    [ "${source_meta##* }" = "${parent_meta##* }" ] || die different_filesystem
    if [ "$flag" != true ] && existing "$destination"; then die file_exists; fi
    if [ "$op" = hardlink ]; then
      [ -f "$source" ] || die not_a_file
      ln "$source" "$destination" || die file_access_denied
    elif [ -d "$source" ]; then
      # POSIX mv treats an existing directory as a destination parent.
      # Avoid that ambiguity for an explicit destination path.
      ! existing "$destination" || die file_exists
      mv -n "$source" "$destination" || die file_access_denied
      ! existing "$source" || die file_exists
    elif [ "$flag" = true ]; then
      [ ! -d "$destination" ] || die file_exists
      mv -f "$source" "$destination" || die file_access_denied
    else
      ln "$source" "$destination" || die file_exists
      destination_meta=$(metadata "$destination") || die file_changed
      [ "${destination_meta%% *}" = "${source_meta%% *}" ] || die file_changed
      if ! rm "$source"; then rm -f "$destination"; die file_access_denied; fi
    fi
    ;;
  write)
    [ ! -L "$source" ] && { ! existing "$source" || [ -f "$source" ]; } || die not_a_text_file
    stage=${source%/*}/.loom-write-$expected
    decode=-d
    base64 "$decode" </dev/null >/dev/null 2>&1 || decode=-D
    (umask 077; set -C; printf %s 'LOOM_WRITE_DATA' | base64 "$decode" > "$stage") || die file_access_denied
    trap 'rm -f "$stage"' 0
    trap 'exit 1' HUP INT TERM
    [ ! -L "$source" ] && [ ! -d "$source" ] || die not_a_text_file
    mv -f "$stage" "$source" || die file_access_denied
    ;;
  delete)
    existing "$source" || die file_not_found
    meta=$(metadata "$source") || die file_not_found
    [ -z "$expected" ] || [ "${meta%% *}" = "$expected" ] || die file_changed
    row "$source"
    if [ -d "$source" ] && [ ! -L "$source" ]; then
      if [ "$flag" = true ]; then
        # Stay on the current filesystem and remove directories in postorder.
        find "$source" -xdev -depth -exec sh -c '
          for item do
            if [ -d "$item" ] && [ ! -L "$item" ]; then rmdir "$item" || exit 1
            else rm "$item" || exit 1; fi
          done
        ' sh {} +
        ! existing "$source" || die directory_not_empty
      else rmdir "$source" || die directory_not_empty; fi
    else rm "$source" || die file_access_denied; fi
    ;;
  *) die file_route_not_found ;;
esac
