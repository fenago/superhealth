cd ~/work/fall/data/hbedb
get() { for i in 1 2 3 4 5 6; do curl -sSL -o "$1" "https://physionet.org/files/hbedb/1.0.0/$1"; [ -s "$1" ] && return 0; sleep $((i*2)); done; echo "FAIL $1"; }
export -f get
for f in BDSinfo.txt BDSinfo.xlsx SHA256SUMS.txt RECORDS; do [ -s $f ] || get $f; done
find . -size 0 -delete
for r in $(cat RECORDS); do for e in hea dat; do echo $r.$e; done; done | xargs -P 6 -I{} bash -c '[ -s {} ] || get {}'
echo HB_DONE
