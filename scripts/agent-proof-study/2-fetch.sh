#!/usr/bin/env bash
# Clone a repository bare and fetch the given PR heads as refs/pr/N.
# usage: 2-fetch.sh owner/repo N [N...]
# usage: fetch.sh owner/repo n1 n2 ...
r=$1; shift; d=prrepos/$(echo $r|tr / _)
if [ ! -d $d ]; then git clone -q --bare --no-tags https://github.com/$r.git $d 2>/dev/null || { echo "FAILCLONE $r"; exit; }; fi
refs=""; for n in "$@"; do refs="$refs +refs/pull/$n/head:refs/pr/$n"; done
git -C $d fetch -q --no-tags origin $refs 2>/dev/null || for n in "$@"; do git -C $d fetch -q --no-tags origin +refs/pull/$n/head:refs/pr/$n 2>/dev/null; done
echo "ok $r $# $(du -sh $d|cut -f1)"
