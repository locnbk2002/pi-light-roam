#!/bin/bash
# Puts the pi-light kit into Pi Roam on this Mac, as a root-owned folder named by the device policy. The guide is
# docs/mac-install.md.
#
#   bash scripts/mac-install.sh check            looks only; no sudo needed
#   sudo bash scripts/mac-install.sh install     the first time
#   sudo bash scripts/mac-install.sh update      to the version pinned below
#   sudo bash scripts/mac-install.sh rollback    back to the version before
#   sudo bash scripts/mac-install.sh remove      takes everything out again
#
# --kit <folder> names another Git checkout of the kit.
#
# Only the kit: Pi Roam lets nobody switch off a plugin from the device policy. This repository's plugins are optional, and
# Pi Roam fetches them from GitHub itself. Versions made by earlier copies of this script also have the models plugin.
#
# How it works: the pinned commit is copied out of the user's checkout as Git objects, and root's own empty repository
# works out their hashes again, so only the exact commit below can be installed. No Git setting or hook of the user runs
# as root. Each version gets a new folder. The change itself is one rename of the policy file. Pi Roam
# reads that file when it starts. Pi Roam's own data is never touched.
#
# Works with the bash 3.2 and the BSD tools of macOS. Not for Linux, where the policy is in another place.
set -uo pipefail
umask 022
PATH=/usr/bin:/bin:/usr/sbin:/sbin
export PATH

# What this script installs. A new version changes these lines, after it was tried on another machine.
KIT_TAG=v0.15.0
KIT_COMMIT=ac919150c908104788268065227f93325a40bdf4
# yes: the policy also keeps prompt templates off, so that no template can pass for the owner's typed words.
LOCK_TEMPLATES=yes

PI_FOLDER="/Library/Application Support/Pi"
POLICY="$PI_FOLDER/pi.json"
BASE="$PI_FOLDER/pi-light"
MARK=.made-by-mac-install
LOCK="$PI_FOLDER/.pi-light-lock"
LOCK_HELP="another run of this script is at work, or one was killed. If 'pgrep -fl mac-install' shows none: sudo rmdir '$LOCK'
     Then run check. It names the installed version: the killed run may have finished its work"
MANAGED="/Library/Managed Preferences/com.earendil.pi.plist"
VERSION="kit-$KIT_TAG-${KIT_COMMIT:0:8}"
HEADER="// Written by pi-light's mac-install.sh; do not edit."

# One line for each argument.
say() { printf '%s\n' "$@"; }
die() { printf 'STOPPED: %s\n' "$*" >&2; exit 1; }

# --- Asking ---------------------------------------------------------------------------------------------------------

# Goes on only when exactly $2 is typed; $1 is the question.
confirm() {
	local answer=
	printf '%s\nType %s to go on, anything else stops: ' "$1" "$2"
	read -r answer
	[ "$answer" = "$2" ] || die "not confirmed; nothing was changed"
}

# The kit's README, "Before an update, a rollback or a removal". This script cannot check these steps.
confirm_maintenance() {
	local answer=
	cat <<-'TEXT'

		Before this, the kit's own steps must be done, in this order (docs/mac-install.md has the commands):
		  1. refuse    from now on every call of every agent is refused
		  2. stop      all agents at work, and their subagents one by one
		  3. withdraw  must end with CHECKED
		  4. restart   Pi Roam
		  5. list      must end with CHECKED
		Type CHECKED if all five are done and step 5 ended with CHECKED.
		Type BROKEN if they cannot be done, because Pi Roam or its new sessions no longer start.
	TEXT
	printf 'Anything else stops: '
	read -r answer
	case $answer in
	CHECKED) ;;
	BROKEN) say "Work that still waits goes on by itself when Pi Roam opens. Only a version with working guards checks it." ;;
	*) die "not confirmed; nothing was changed" ;;
	esac
}

# --- Looking --------------------------------------------------------------------------------------------------------

# macOS can also let others write through an access list, which `ls -e` shows. $1 are the options for ls, $2 is the path.
need_no_access_list() {
	local list
	[ "$(uname -s)" = Darwin ] || return 0
	list=$(ls "$1" "$2") || die "cannot read the access list of $2"
	case $list in *' allow '*) die "an access list allows more than it should: ls $1 '$2'" ;; esac
}

# Stops unless $1 and every folder above it are real folders of root that nobody else can write.
need_root_folder() {
	local path=$1
	while :; do
		[ -d "$path" ] && [ ! -L "$path" ] || die "$path is not a real folder"
		[ -n "$(find "$path" -maxdepth 0 -user 0 ! -perm -0020 ! -perm -0002)" ] ||
			die "$path must belong to root and be writable by nobody else: $(ls -ld "$path")"
		need_no_access_list -lde "$path"
		[ "$path" != / ] || return 0
		path=$(dirname "$path")
	done
}

# Whether the policy of version $1 also names the models plugin.
has_models() { grep -qs '/models"' "$BASE/$1/pi.json"; }

# Stops unless version $1 is complete and all of it is root's.
need_version() {
	local folder="$BASE/$1" wrong
	need_root_folder "$folder"
	wrong=$(find "$folder" \( ! -user 0 -o -perm -0020 -o -perm -0002 -o ! -type d ! -type f \) -print) || die "cannot read all of $folder"
	[ -z "$wrong" ] || die "not root's alone, or a link: ${wrong%%$'\n'*}"
	need_no_access_list -lReA "$folder"
	[ -f "$folder/pi-light-kit/plugin.json" ] && [ -f "$folder/pi.json" ] || die "$folder is not complete"
	! has_models "$1" || [ -f "$folder/models/plugin.json" ] || die "$folder is not complete"
}

# Stops unless everything in $BASE was made by this script; an empty folder is fine too.
need_base() {
	local entries
	need_root_folder "$BASE"
	entries=$(ls -A "$BASE") || die "cannot read $BASE"
	[ -n "$entries" ] || return 0
	[ -f "$BASE/$MARK" ] && ! printf '%s\n' "$entries" | grep -v -e '^kit-v' -e '^\.new-' -e "^$MARK\$" >/dev/null ||
		die "there is something in $BASE that this script did not make. Look at it first: ls -la '$BASE'"
}

# Stops unless the skills link and the policy belong to the same version.
need_same_version() {
	local to
	to=$(readlink "$LINK")
	case $to in
	"$BASE/$CURRENT/pi-light-kit/skills") ;;
	"$BASE"/*) die "the policy names $CURRENT, the skills link $to. A run was interrupted: leave Pi stopped and run the same command again" ;;
	*) [ "$CURRENT" = none ] || die "$LINK does not lead to the installed version. Without sudo, run:
     '$NODE' '$ROAM/scripts/link-skills.mjs' --kit '$BASE/$CURRENT/pi-light-kit' --apply" ;;
	esac
}

# Sets STATE (none, or ours with CURRENT and PREVIOUS) and stops at any policy this script did not write.
read_policy() {
	local first file rest
	STATE=none CURRENT=none PREVIOUS=none
	[ ! -e "$MANAGED" ] || die "this Mac has a managed policy for Pi: $MANAGED. Somebody has to combine the two by hand"
	for file in "$PI_FOLDER"/pi.d/*; do
		[ ! -e "$file" ] || die "there is a policy file this script did not write: $file"
	done
	[ -e "$POLICY" ] || [ -L "$POLICY" ] || return 0
	first=$(head -n 1 "$POLICY") || die "cannot read $POLICY"
	rest=${first#"$HEADER current="}
	CURRENT=${rest%% *} PREVIOUS=${rest##* previous=}
	case "$CURRENT$PREVIOUS" in *[!A-Za-z0-9._-]*) CURRENT= ;; esac
	if [ -L "$POLICY" ] || [ -z "$CURRENT" ] || [ ! -f "$BASE/$CURRENT/pi.json" ] ||
		[ -z "$(find "$POLICY" -user 0 ! -perm -0020 ! -perm -0002)" ] || [ "$first" != "$HEADER current=$CURRENT previous=$PREVIOUS" ] ||
		[ "$(tail -n +2 "$POLICY")" != "$(cat "$BASE/$CURRENT/pi.json")" ]; then
		die "$POLICY is not as this script wrote it. It is left alone: look at it, and move it away or combine it by hand"
	fi
	STATE=ours
}

# --- The user's side: everything here runs as the user, never as root -------------------------------------------------

as_user() {
	if [ "$(id -u)" = 0 ]; then
		sudo -u "$OWNER" -H env -i HOME="$OWNER_HOME" PATH="$PATH" "$@"
	else
		env -i HOME="$OWNER_HOME" PATH="$PATH" "$@"
	fi </dev/null
}

find_user() {
	local node
	OWNER=${SUDO_USER:-$(id -un)}
	case $OWNER in '' | root | *[!A-Za-z0-9._-]*) die "run this with sudo from your own account, not as root" ;; esac
	OWNER_HOME=$(eval "printf '%s' ~$OWNER")
	[ -d "$OWNER_HOME" ] || die "$OWNER has no home folder"
	LINK="$OWNER_HOME/.config/pi/skills/kit"
	KIT=${KIT:-$OWNER_HOME/.pi/agent/git/github.com/locnbk2002/pi-light-kit}
	NODE=
	for node in /usr/local/bin/node /opt/homebrew/bin/node "$OWNER_HOME"/.nvm/versions/node/*/bin/node; do
		[ ! -x "$node" ] || NODE=$node
	done
}

need_sources() {
	local found
	[ -n "$NODE" ] || die "no Node found for $OWNER"
	found=$(as_user git -C "$KIT" rev-parse "refs/tags/$KIT_TAG^{commit}") || die "no tag $KIT_TAG in $KIT"
	[ "$found" = "$KIT_COMMIT" ] || die "tag $KIT_TAG in $KIT is commit $found, expected $KIT_COMMIT"
}

# Stops while a pi.json of the user also lists a source with a plugin that version $1 has: Pi Roam does not start with two
# plugins of one name.
need_no_double() {
	local found names=locbt.kit
	! has_models "$1" || names="$names locbt.models"
	found=$(as_user "$NODE" "$ROAM/scripts/listed-plugins.mjs" $names 2>&1) || die "$found.
     Correct that first: Pi Roam does not start when a plugin comes from there and from $1 too"
}
# What need_no_double cannot find.
HIDDEN="This script cannot see a plugin source that was added on Pi's Plugins page. Pi does not start with two of one plugin."

# The link script, as the user: `link_skills --kit <folder> --apply` or `link_skills --remove`.
link_skills() { as_user "$NODE" "$ROAM/scripts/link-skills.mjs" "$@"; }

# --- Building a version, as root --------------------------------------------------------------------------------------

root_git() { env -i HOME="$STAGE" PATH="$PATH" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git --git-dir="$STAGE/git" "$@"; }

# Unpacks commit $2 of the user's checkout $1 into the new folder $3.
unpack() {
	as_user sh -c 'git -C "$1" rev-list --objects --no-walk "$2" | cut -d " " -f 1 | git -C "$1" pack-objects -q --stdout' \
		sh "$1" "$2" >"$STAGE/pack" || die "cannot read commit $2 from $1"
	root_git index-pack --stdin <"$STAGE/pack" >/dev/null || die "the copy of commit $2 is damaged"
	mkdir "$3" || die "cannot make $3"
	root_git archive --format=tar "$2" | tar -x -f - -C "$3" || die "cannot unpack commit $2"
}

# The policy for version $VERSION, without the first line.
policy_text() {
	local templates=
	[ "$LOCK_TEMPLATES" != yes ] ||
		templates=$',\n    "pi.prompt.templates": { "value": { "user": false, "project": false }, "lock": true }'
	cat <<-JSON
		{
		  "plugins": {
		    "sources": [
		      "$BASE/$VERSION/pi-light-kit"
		    ]
		  },
		  "kinds": {
		    "pi.mcp.files": { "value": { "machineFile": false, "projectFile": false }, "lock": true }$templates
		  }
		}
	JSON
}

# Makes $BASE/$VERSION beside the others. One that is there already must be the same, byte for byte.
build() {
	local new
	mkdir -p "$BASE" || die "cannot make $BASE"
	need_base
	: >"$BASE/$MARK" || die "cannot write in $BASE"
	STAGE=$(mktemp -d "$BASE/.new-XXXXXX") || die "cannot make a folder in $BASE"
	new="$STAGE/$VERSION"
	mkdir "$new" || die "cannot make $new"
	root_git init -q --bare || die "git does not work for root"
	unpack "$KIT" "$KIT_COMMIT" "$new/pi-light-kit"
	grep -q "\"version\": \"${KIT_TAG#v}\"" "$new/pi-light-kit/plugin.json" || die "the kit does not call itself $KIT_TAG"
	policy_text >"$new/pi.json" || die "cannot write to $new"
	printf 'pi-light-kit %s %s\n' "$KIT_TAG" "$KIT_COMMIT" >"$new/COMMITS" || die "cannot write to $new"
	chown -R 0:0 "$new" && chmod -R u+rwX,go-w,a+rX "$new" || die "cannot set the rights of $new"
	if [ -e "$BASE/$VERSION" ] || [ -L "$BASE/$VERSION" ]; then
		need_version "$VERSION"
		diff -r "$new" "$BASE/$VERSION" >/dev/null || die "$BASE/$VERSION is there already and differs from the commits"
	else
		mv "$new" "$BASE/$VERSION" || die "cannot make $BASE/$VERSION"
		MADE="$BASE/$VERSION"
		need_version "$VERSION"
	fi
}

# --- Changing --------------------------------------------------------------------------------------------------------

LOCKED= STAGE= NEXT= MADE= LINKED= LINKED_TO=
# Runs at every end. When the policy was not changed, what this run made goes away again.
cleanup() {
	local code=$?
	trap '' INT TERM HUP
	if [ -n "$LINKED" ]; then
		if [ -z "$LINKED_TO" ]; then link_skills --remove; else link_skills --kit "${LINKED_TO%/skills}" --apply; fi >/dev/null ||
			say "The skills link could not be put back: $LINK" >&2
	fi
	[ -z "$NEXT" ] || rm -f "$NEXT"
	[ -z "$STAGE" ] || rm -rf "$STAGE"
	[ -z "$MADE" ] || rm -rf "$MADE"
	[ -z "$LOCKED" ] || rmdir "$LOCK"
	exit "$code"
}

# Makes version $1 the one Pi Roam loads at its next start; $2 is the one to go back to.
switch_to() {
	link_skills --kit "$BASE/$1/pi-light-kit" --dry-run >/dev/null || die "the skills link cannot be made"
	NEXT=$(mktemp "$PI_FOLDER/.pi.json-XXXXXX") || die "cannot write in $PI_FOLDER"
	{ printf '%s current=%s previous=%s\n' "$HEADER" "$1" "$2" && cat "$BASE/$1/pi.json"; } >"$NEXT" || die "cannot write the policy"
	chmod 644 "$NEXT" || die "cannot set the rights of the policy"
	# Again: a pi.json may have changed while this waited for the answers.
	need_no_double "$1"
	LINKED_TO=$(readlink "$LINK") LINKED=yes
	link_skills --kit "$BASE/$1/pi-light-kit" --apply || die "the skills link could not be made"
	# From here on an interruption must not undo half of it.
	trap '' INT TERM HUP
	mv -f "$NEXT" "$POLICY" || die "cannot replace $POLICY"
	NEXT= MADE= LINKED=
	say "" "Done. Pi Roam loads $1 at its next start." "Next: open Pi and run the probe (docs/mac-install.md)."
}

install_or_update() {
	need_sources
	if [ "$1" = install ]; then
		[ "$STATE" = none ] || die "$CURRENT is installed already; use update"
	else
		[ "$STATE" = ours ] || die "nothing is installed yet; use install"
		[ "$CURRENT" != "$VERSION" ] || die "$VERSION is installed already; for another version you need a newer copy of this script"
	fi
	need_no_double "$VERSION"
	say "This will" \
		"  - make $BASE/$VERSION, owned by root" \
		"    from $KIT ($KIT_TAG, $KIT_COMMIT)" \
		"  - point $LINK to the skills in it, as $OWNER" \
		"  - write $POLICY (now: $CURRENT)"
	[ "$1" != install ] || say "$HIDDEN" "Go on only if pi-light-kit was not \"added here\" there: part 1 of the guide."
	[ "$1" = install ] || confirm_maintenance
	confirm "Pi must be stopped and its data backed up, as in the guide." yes
	build
	switch_to "$VERSION" "$CURRENT"
}

rollback() {
	[ "$STATE" = ours ] || die "nothing is installed"
	[ "$PREVIOUS" != none ] || die "there is no version before $CURRENT; remove takes it out"
	[ -n "$NODE" ] || die "no Node found for $OWNER"
	need_version "$PREVIOUS"
	need_no_double "$PREVIOUS"
	say "This will go back from $CURRENT to $PREVIOUS: the policy and the skills link. $CURRENT stays on the disk."
	! has_models "$PREVIOUS" ||
		say "$HIDDEN" "$PREVIOUS has the model list. Go on only if Models was gone from that page: part 6 of the guide."
	confirm_maintenance
	confirm "Pi must be stopped, as in the guide." yes
	switch_to "$PREVIOUS" none
}

remove() {
	local link='(no link of this script)' to
	[ -d "$BASE" ] || die "nothing is installed"
	need_base
	to=$(readlink "$LINK")
	case $to in "$BASE"/*)
		link=$LINK
		[ -n "$NODE" ] || die "no Node found for $OWNER"
		;;
	esac
	say "This will delete" "  - $POLICY" "  - the skills link: $link" "  - $BASE with every version in it" \
		"Afterwards nothing checks the agents any more, and prompt templates are no longer locked." \
		"This repairs nothing: once agents have worked with the kit, use rollback, or leave Pi stopped."
	confirm_maintenance
	confirm "Pi must be stopped, as in the guide." yes
	# The link first, only when it leads to a version of ours: this can still fail, and then the guards must stay.
	if [ "$link" = "$LINK" ]; then
		LINKED_TO=$to LINKED=yes
		link_skills --remove --kit "${to%/skills}" || die "cannot remove $LINK; the guards stay"
	fi
	# From here on an interruption must not undo half of it.
	trap '' INT TERM HUP
	# The policy before the folders: Pi Roam does not start while it names a folder that is gone.
	if [ "$STATE" = ours ]; then rm "$POLICY" || die "cannot delete $POLICY"; fi
	LINKED=
	rm -rf "$BASE"/kit-v* "$BASE"/.new-* && rm -f "$BASE/$MARK" && rmdir "$BASE" || die "cannot delete all of $BASE; run remove again"
	say "" "Done. Pi Roam starts without the kit."
}

# Runs one test of `check` and says how it ended.
look() {
	local what=$1 text
	shift
	if text=$("$@" 2>&1); then say "ok   $what"; else
		say "NO   $what" "     $text"
		FAILED=yes
	fi
}

check() {
	local folder=$PI_FOLDER leftover
	FAILED=
	say "Version of this script: $VERSION"
	while [ ! -e "$folder" ]; do folder=$(dirname "$folder"); done
	look "root's alone: $folder" need_root_folder "$folder"
	look "no other policy" read_policy
	if [ -z "$FAILED" ]; then
		read_policy
		say "     installed: $CURRENT, before it: $PREVIOUS"
		[ "$CURRENT" = none ] || look "installed version is whole" need_version "$CURRENT"
		[ "$PREVIOUS" = none ] || look "version before it is whole" need_version "$PREVIOUS"
		look "policy and skills link fit together" need_same_version
		[ "$CURRENT" = none ] || [ -z "$NODE" ] || look "no pi.json lists a plugin of it too" need_no_double "$CURRENT"
	fi
	look "kit and Node of $OWNER" need_sources
	say "     Node: ${NODE:-none}" "     skills link: $(readlink "$LINK" || echo none)"
	[ ! -e "$LOCK" ] || look "no other run" die "$LOCK_HELP"
	for leftover in "$BASE"/.new-* "$PI_FOLDER"/.pi.json-*; do
		[ ! -e "$leftover" ] || say "     left over from an interrupted run, not used: $leftover"
	done
	[ -z "$FAILED" ] || die "see the lines with NO; nothing was changed"
	say "Nothing was changed."
}

main() {
	local command=${1:-}
	KIT=
	if [ "$#" = 3 ] && [ "$2" = --kit ]; then KIT=$(cd "$3" && pwd -P) || die "cannot open $3"; elif [ "$#" != 1 ]; then command=; fi
	case $command in
	check | install | update | rollback | remove) ;;
	*) die "usage: [sudo] bash mac-install.sh check | install | update | rollback | remove [--kit <folder>]" ;;
	esac
	ROAM=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P) || die "cannot find this script's folder"
	cd / || die "cannot open /"
	find_user
	if [ "$command" = check ]; then check; return; fi
	[ "$(id -u)" = 0 ] || die "$command needs sudo"
	need_root_folder "$(dirname "$PI_FOLDER")"
	[ "$command" != install ] || mkdir -p "$PI_FOLDER" || die "cannot make $PI_FOLDER"
	[ -d "$PI_FOLDER" ] || die "nothing is installed"
	need_root_folder "$PI_FOLDER"
	trap cleanup EXIT
	trap 'exit 130' INT TERM HUP
	# One run at a time, from before the first look at the policy until everything is cleaned up.
	mkdir "$LOCK" 2>/dev/null || die "$LOCK_HELP"
	LOCKED=yes
	read_policy
	case $command in install | update) install_or_update "$command" ;; *) "$command" ;; esac
}

main "$@"
