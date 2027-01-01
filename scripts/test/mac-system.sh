#!/bin/sh
# A small system of its own for trying scripts/mac-install.sh: real root ownership, without any right on this machine.
# It lives in user, mount, process and network namespaces and is gone when this script ends. /etc/pi, where Pi Roam looks
# on Linux, is a link to the folder it uses on macOS.
#
#   unshare --map-root-user --map-auto --mount --pid --net --fork sh mac-system.sh <empty folder> <node_modules> <files> <node> <scene>
#
# <files> holds the folders kit and roam (Git checkouts of the user). <scene> is a script that runs as root.
set -eu
root=$1 modules=$2 files=$3 node=$4 scene=$5
here=$(cd "$(dirname "$0")" && pwd -P)

ip link set lo up
mount -t tmpfs -o mode=755 tmpfs "$root"
cd "$root"
mkdir -p usr etc proc dev tmp srv/node_modules srv/bin srv/npm srv/npm-bin "Library/Application Support" home/user/.nvm/versions/node/v1/bin \
	home/user/.pi/agent/git/github.com/locnbk2002
chmod 1777 tmp
mount --rbind /usr usr
for link in bin sbin lib lib64; do ln -s "usr/$link" "$link"; done
mount --rbind /dev dev
mount -t proc proc proc
mount --rbind "$modules" srv/node_modules
touch srv/bin/node && mount --bind "$node" srv/bin/node
ln -s /srv/bin/node home/user/.nvm/versions/node/v1/bin/node
# npm, for the scenes that put its folder into PATH: Pi Roam needs it for a plugin from Git, and the macOS app has none.
mount --bind "$(dirname "$(dirname "$(readlink -f "$(dirname "$node")/npm")")")" srv/npm
ln -s ../npm/bin/npm-cli.js srv/npm-bin/npm
printf 'root:x:0:0::/root:/bin/sh\nuser:x:1000:1000::/home/user:/bin/sh\n' >etc/passwd
printf 'root:x:0:\nuser:x:1000:\n' >etc/group
ln -s "/Library/Application Support/Pi" etc/pi
# Where the macOS app keeps its own Node and Pi Roam, and where Pi Roam on macOS keeps its data.
runtime="Applications/Pi Roam.app/Contents/Resources/runtime"
mkdir -p "$runtime/node/bin" "home/user/Library/Application Support/Pi" home/user/.local/share
ln -s /srv/bin/node "$runtime/node/bin/node"
ln -s /srv "$runtime/pi-roam"
ln -s "../../Library/Application Support/Pi" home/user/.local/share/pi
cp -r "$files/kit" home/user/.pi/agent/git/github.com/locnbk2002/pi-light-kit
cp -r "$files/roam" home/user/pi-light-roam
cp "$scene" srv/scene.sh
cp "$here/mac-probe.mjs" srv/
# The models plugin's contract, with which the probe changes a list as a person does.
cp -r "$files/roam/plugins/models" srv/models
chown -R 1000:1000 home/user
# The real sudo cannot run here; this one knows only `sudo -u <user> -H <command>`.
printf '#!/bin/sh\nshift 3\nexec setpriv --reuid 1000 --regid 1000 --clear-groups "$@"\n' >srv/bin/sudo
chmod 755 srv/bin/sudo
mount --bind srv/bin/sudo usr/bin/sudo
mkdir old
pivot_root . old
umount -l /old
cd /home/user
exec env -i PATH=/usr/bin:/bin SUDO_USER=user bash /srv/scene.sh
