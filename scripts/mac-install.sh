#!/bin/bash
# Puts the pi-light kit and the models plugin into Pi Roam on this Mac, as root-owned folders named by the device
# policy. The guide is docs/mac-install.md.
#
#   bash scripts/mac-install.sh check            looks only; no sudo needed
#   sudo bash scripts/mac-install.sh install     the first time
#   sudo bash scripts/mac-install.sh update      to the version pinned below
#   sudo bash scripts/mac-install.sh rollback    back to the version before
#   sudo bash scripts/mac-install.sh remove      takes everything out again
#
# --kit <folder> names another Git checkout of the kit. The models plugin comes from the checkout this script is in.
#
# How it works: the pinned commits are copied out of the user's checkouts as Git objects, and root's own empty
# repository works out their hashes again, so only the exact commits below can be installed. No Git setting or hook of
# the user runs as root. Each version gets a new folder. The change itself is one rename of the policy file. Pi Roam
# reads that file when it starts. Pi Roam's own data is never touched.
#
# Works with the bash 3.2 and the BSD tools of macOS. Not for Linux, where the policy is in another place.
set -uo pipefail
umask 022
PATH=/usr/bin:/bin:/usr/sbin:/sbin
export PATH

# What this script installs. A new version changes these lines, after it was tried on another machine.
KIT_TAG=v0.14.0
KIT_COMMIT=be197f15b434458764a7c18588eeea069da83115
MODELS_COMMIT=eeaae9de5623ba0ce80ec3cd0623b4195ade73f3
# yes: the policy also keeps prompt templates off, so that no template can pass for the owner's typed words.
LOCK_TEMPLATES=yes

PI_FOLDER="/Library/Application Support/Pi"
POLICY="$PI_FOLDER/pi.json"
BASE="$PI_FOLDER/pi-light"
MANAGED="/Library/Managed Preferences/com.earendil.pi.plist"
VERSION="kit-$KIT_TAG-${KIT_COMMIT:0:8}-models-${MODELS_COMMIT:0:8}"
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
	BROKEN) say "Calls that still wait stay in Pi Roam. A version with the guards checks them; without the kit nothing does." ;;
	*) die "not confirmed; nothing was changed" ;;
	esac
}

# --- Looking --------------------------------------------------------------------------------------------------------

# Stops unless $1 and every folder above it are real folders of root that nobody else can write.
need_root_folder() {
	local path=$1
	while :; do
		[ -d "$path" ] && [ ! -L "$path" ] || die "$path is not a real folder"
		[ -n "$(find "$path" -maxdepth 0 -user 0 ! -perm -0020 ! -perm -0002)" ] ||
			die "$path must belong to root and be writable by nobody else: $(ls -ld "$path")"
		# macOS can also allow writing through an access list, which -e shows; other systems have no such option.
		case $(ls -lde "$path" 2>/dev/null) in *' allow '*) die "$path has an access list that allows more: ls -lde '$path'" ;; esac
		[ "$path" != / ] || return 0
		path=$(dirname "$path")
	done
}

# Stops unless version $1 is complete and all of it is root's.
need_version() {
	local folder="$BASE/$1" wrong
	need_root_folder "$folder"
	wrong=$(find "$folder" \( ! -user 0 -o -perm -0020 -o -perm -0002 -o -type l \) -print) || die "cannot read all of $folder"
	[ -z "$wrong" ] || die "not root's alone, or a link: ${wrong%%$'\n'*}"
	[ -f "$folder/pi-light-kit/plugin.json" ] && [ -f "$folder/models/plugin.json" ] && [ -f "$folder/pi.json" ] ||
		die "$folder is not complete"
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
	as_user git -C "$ROAM" cat-file -e "$MODELS_COMMIT^{commit}" || die "no commit $MODELS_COMMIT in $ROAM"
}

# The link script, as the user: `link_skills --kit <folder> --apply` or `link_skills --remove`.
link_skills() { as_user "$NODE" "$ROAM/scripts/link-skills.mjs" "$@"; }

# --- Building a version, as root --------------------------------------------------------------------------------------

root_git() { env -i HOME="$STAGE" PATH="$PATH" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git --git-dir="$STAGE/git" "$@"; }

# Unpacks commit $2 of the user's checkout $1 (only its folder $4, if given) into the new folder $3.
unpack() {
	as_user sh -c 'git -C "$1" rev-list --objects --no-walk "$2" | cut -d " " -f 1 | git -C "$1" pack-objects -q --stdout' \
		sh "$1" "$2" >"$STAGE/pack" || die "cannot read commit $2 from $1"
	root_git index-pack --stdin <"$STAGE/pack" >/dev/null || die "the copy of commit $2 is damaged"
	mkdir "$3" || die "cannot make $3"
	root_git archive --format=tar "$2${4:+:$4}" | tar -x -f - -C "$3" || die "cannot unpack commit $2"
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
		      "$BASE/$VERSION/pi-light-kit",
		      "$BASE/$VERSION/models"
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
	need_root_folder "$BASE"
	STAGE=$(mktemp -d "$BASE/.new-XXXXXX") || die "cannot make a folder in $BASE"
	new="$STAGE/$VERSION"
	mkdir "$new" || die "cannot make $new"
	root_git init -q --bare || die "git does not work for root"
	unpack "$KIT" "$KIT_COMMIT" "$new/pi-light-kit"
	unpack "$ROAM" "$MODELS_COMMIT" "$new/models" plugins/models
	grep -q "\"version\": \"${KIT_TAG#v}\"" "$new/pi-light-kit/plugin.json" || die "the kit does not call itself $KIT_TAG"
	policy_text >"$new/pi.json" || die "cannot write to $new"
	printf 'pi-light-kit %s %s\nlocbt.models %s\n' "$KIT_TAG" "$KIT_COMMIT" "$MODELS_COMMIT" >"$new/COMMITS" || die "cannot write to $new"
	chown -R 0:0 "$new" && chmod -R u+rwX,go-w,a+rX "$new" || die "cannot set the rights of $new"
	if [ -e "$BASE/$VERSION" ]; then
		diff -r "$new" "$BASE/$VERSION" >/dev/null || die "$BASE/$VERSION is there already and differs from the commits"
	else
		MADE="$BASE/$VERSION"
		mv "$new" "$MADE" || die "cannot make $MADE"
	fi
	need_version "$VERSION"
}

# --- Changing --------------------------------------------------------------------------------------------------------

STAGE= NEXT= MADE= LINKED= LINKED_TO=
# Runs at every end. When the policy was not changed, everything goes back to what it was.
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
	exit "$code"
}

# Makes version $1 the one Pi Roam loads at its next start; $2 is the one to go back to.
switch_to() {
	local before="$STATE $CURRENT $PREVIOUS"
	link_skills --kit "$BASE/$1/pi-light-kit" --dry-run >/dev/null || die "the skills link cannot be made"
	NEXT=$(mktemp "$PI_FOLDER/.pi.json-XXXXXX") || die "cannot write in $PI_FOLDER"
	{ printf '%s current=%s previous=%s\n' "$HEADER" "$1" "$2" && cat "$BASE/$1/pi.json"; } >"$NEXT" || die "cannot write the policy"
	chmod 644 "$NEXT" || die "cannot set the rights of the policy"
	read_policy
	[ "$before" = "$STATE $CURRENT $PREVIOUS" ] || die "the policy changed meanwhile"
	LINKED_TO=$(readlink "$LINK") LINKED=yes
	link_skills --kit "$BASE/$1/pi-light-kit" --apply || die "the skills link could not be made"
	# From here on an interruption must not undo half of it.
	trap '' INT TERM HUP
	mv -f "$NEXT" "$POLICY" || die "cannot replace $POLICY"
	NEXT= MADE= LINKED=
	say "" "Done. Pi Roam loads $1 at its next start."
}

install_or_update() {
	need_sources
	if [ "$1" = install ]; then
		[ "$STATE" = none ] || die "$CURRENT is installed already; use update"
	else
		[ "$STATE" = ours ] || die "nothing is installed yet; use install"
		[ "$CURRENT" != "$VERSION" ] || die "$VERSION is installed already; for another version you need a newer copy of this script"
	fi
	say "This will" \
		"  - make $BASE/$VERSION, owned by root" \
		"    from $KIT ($KIT_TAG, $KIT_COMMIT)" \
		"    and $ROAM/plugins/models ($MODELS_COMMIT)" \
		"  - point $LINK to the skills in it, as $OWNER" \
		"  - write $POLICY (now: $CURRENT)"
	[ "$1" = install ] || confirm_maintenance
	confirm "Pi Roam's data must be backed up." yes
	build
	switch_to "$VERSION" "$CURRENT"
	say "Next: quit Pi Roam and open it again, then run the gate probe (docs/mac-install.md)."
}

rollback() {
	[ "$STATE" = ours ] || die "nothing is installed"
	[ "$PREVIOUS" != none ] || die "there is no version before $CURRENT; remove takes it out"
	[ -n "$NODE" ] || die "no Node found for $OWNER"
	need_version "$PREVIOUS"
	say "This will go back from $CURRENT to $PREVIOUS: the policy and the skills link. $CURRENT stays on the disk."
	confirm_maintenance
	switch_to "$PREVIOUS" none
	say "Next: quit Pi Roam and open it again, then run the gate probe (docs/mac-install.md)."
}

remove() {
	[ "$STATE" = ours ] || [ -d "$BASE" ] || die "nothing is installed"
	[ -n "$NODE" ] || die "no Node found for $OWNER"
	need_root_folder "$BASE"
	say "This will delete" "  - $POLICY" "  - the skills link $LINK" "  - $BASE with every version in it" \
		"Afterwards nothing checks the agents any more, and prompt templates are no longer locked."
	confirm_maintenance
	confirm "Pi Roam must be quit now, and stay so until this is done." yes
	# The policy first: Pi Roam does not start while it names a folder that is gone.
	if [ "$STATE" = ours ]; then rm "$POLICY" || die "cannot delete $POLICY"; fi
	link_skills --remove || die "the policy is gone, but not the skills link. Look at $LINK, then run remove again"
	rm -rf "$BASE" || die "cannot delete all of $BASE; run remove again"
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
	fi
	look "kit, models plugin and Node of $OWNER" need_sources
	say "     Node: ${NODE:-none}" "     skills link: $(readlink "$LINK" || echo none)"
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
	[ ! -e "$PI_FOLDER" ] || need_root_folder "$PI_FOLDER"
	read_policy
	trap cleanup EXIT
	trap 'exit 130' INT TERM HUP
	case $command in install | update) install_or_update "$command" ;; *) "$command" ;; esac
}

main "$@"
