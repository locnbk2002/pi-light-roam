#!/usr/bin/env bash
# Runs a throwaway Pi Roam for this repository, separate from the user's own Pi.
#
#   scripts/test-pi.sh start | stop | status | restart
#   scripts/test-pi.sh pi <pi-roam arguments>     any other pi-roam command against the test Pi, such as
#                                                 `pi login --link`, `pi apply`, `pi plugin list`
#
# Isolation: every pi-roam process runs with .test-pi/home as its home folder, .test-pi/tmp as its temporary folder and an
# environment built from nothing, and Landlock enforces it in the kernel: these two folders are writable, this repository
# and the system folders are readable, and opening anything else (the real ~/.config/pi, ~/.agents, ~/.pi, ~/.ssh, /tmp)
# fails, whichever way a program looks it up. All child processes inherit this. It guards against accidents, not against
# hostile code: the network and the system's sockets stay reachable.
# (bwrap doesn't work: in its user namespace root's files show another owner, which Pi Roam refuses.)
set -euo pipefail

readonly PORT=8810
readonly HOST=127.0.0.1
readonly NAME=roam-test

REPO=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
readonly REPO
readonly STATE=$REPO/.test-pi
readonly TEST_HOME=$STATE/home
readonly TEST_TMP=$STATE/tmp
readonly CLI=$REPO/node_modules/@earendil-works/pi-roam/dist/pi-roam.js

die() {
	printf 'test-pi: %s\n' "$*" >&2
	exit 1
}

check_tools() {
	local tool
	for tool in setpriv flock ss; do
		command -v "$tool" >/dev/null || die "$tool is not installed"
	done
	setpriv --help | grep -q landlock-rule || die "this setpriv has no Landlock support (util-linux 2.40 or newer has)"
	[[ -x /usr/bin/node ]] || die "/usr/bin/node is missing (the test Pi can't open a Node in your home folder)"
	[[ -f $CLI ]] || die "Pi Roam is not installed here: run npm ci"
}

# The test Pi's own folders, its config and this repository's plugins, each made once: an edited pi.json is kept.
# The plugins come in through the Pi's own plugin folder, one link per plugin, never one to this repository: Pi Roam
# refuses it as a source and builds no plugin from it that uses a built-in plugin's contract, because the running Pi's
# built-in plugins are inside it (node_modules).
prepare() {
	umask 077
	local plugin config=$TEST_HOME/.config/pi/server/$NAME
	mkdir -p "$config/plugins" "$TEST_TMP"
	# The link earlier versions of this script made.
	[[ ! -L $config/plugins/pi-light-roam ]] || rm "$config/plugins/pi-light-roam"
	for plugin in "$REPO"/plugins/*/; do
		ln -sfn "${plugin%/}" "$config/plugins/$(basename "$plugin")"
	done
	[[ -f $config/pi.json ]] || cat >"$config/pi.json" <<-JSON
		{
		  "port": $PORT,
		  "host": "$HOST",
		  "plugins": { "updateChecks": false }
		}
	JSON
}

# Runs a program as the test Pi: its environment, its home folder and the file access above. File descriptor 9 (the
# lock) is closed: a background server would otherwise keep it.
inside() {
	local read=read-file,read-dir,execute path
	local -a rules=(
		--landlock-access fs
		--landlock-rule "path-beneath:$read:$REPO"
		--landlock-rule "path-beneath:$read,write-file,truncate,ioctl-dev:/dev"
	)
	for path in "$TEST_HOME" "$TEST_TMP"; do
		rules+=(--landlock-rule "path-beneath:$read,write-file,truncate,make-reg,make-dir,make-sym,make-sock,make-fifo,refer,remove-file,remove-dir:$path")
	done
	# /run/systemd/resolve: where /etc/resolv.conf may point.
	for path in /usr /etc /opt /var /proc /sys /run/systemd/resolve; do
		[[ ! -d $path ]] || rules+=(--landlock-rule "path-beneath:$read:$path")
	done
	(
		cd -- "$TEST_HOME"
		exec env --ignore-environment \
			HOME="$TEST_HOME" \
			TMPDIR="$TEST_TMP" \
			USER="$(id -un)" \
			LOGNAME="$(id -un)" \
			SHELL=/bin/bash \
			PATH=/usr/local/bin:/usr/bin:/bin \
			LANG="${LANG:-C.UTF-8}" \
			TERM="${TERM:-dumb}" \
			setpriv --no-new-privs "${rules[@]}" -- "$@" 9>&-
	)
}

pi_roam() {
	inside /usr/bin/node "$CLI" "$@" --pi "$NAME"
}

running() {
	pi_roam status >/dev/null 2>&1
}

# Refuses a port somebody else listens on, naming the owner; never picks another port.
check_port() {
	local owner
	owner=$(ss -Hltnp "sport = :$PORT")
	[[ -z $owner ]] && return
	printf '%s\n' "$owner" >&2
	die "port $PORT is taken by the process above (none named: another user's); not started"
}

start() {
	if running; then
		echo "already running"
		pi_roam status
		return
	fi
	check_port
	# The start prints a single-use owner link: a secret, so it is cut here and asked for when needed.
	pi_roam start --port "$PORT" --host "$HOST" 2>&1 | sed -E 's# Open https?://.*##; s#https?://[^ ]*/[^ ]+#(link hidden)#g'
	pi_roam status
	echo "Sign in as the owner with a fresh link: scripts/test-pi.sh pi login --link"
}

main() {
	local command=${1:-}
	[[ $command =~ ^(start|stop|status|restart|pi)$ ]] || die "usage: scripts/test-pi.sh start | stop | status | restart | pi <pi-roam arguments>"
	shift
	check_tools
	prepare
	case $command in
	status) pi_roam status ;;
	pi)
		[[ ! ${1:-} =~ ^(|start|server|stop|restart)$ ]] || die "use scripts/test-pi.sh start | stop | restart for that"
		pi_roam "$@"
		;;
	*)
		# One start, stop or restart at a time.
		exec 9>"$STATE/lock"
		flock 9
		# pi-roam finds its server by the socket in the test Pi's data folder, so only that one can be stopped.
		[[ $command == start ]] || pi_roam stop
		[[ $command == stop ]] || start
		;;
	esac
}

# Sourced, it only defines its functions.
[[ ${BASH_SOURCE[0]} != "$0" ]] || main "$@"
