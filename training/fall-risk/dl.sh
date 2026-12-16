set -x
cd ~/work/fall/data
mkdir -p gstride mendeley ltmm hbedb
( cd mendeley && curl -sSL -o "Raw Data-m30CST.xlsx" "https://data.mendeley.com/public-files/datasets/8s2chwtzjw/files/6d83d86b-d740-4142-aa83-a84c714c2809/file_downloaded" && sha256sum *.xlsx )
( cd ltmm && for f in ClinicalDemogData_COFL.xlsx RECORDS ReportHome75h.xlsx SHA256SUMS.txt; do curl -sSO https://physionet.org/files/ltmm/1.0.0/$f; done )
( cd ltmm && wget -q -r -np -nH --cut-dirs=3 -R "index.html*" https://physionet.org/files/ltmm/1.0.0/LabWalks/ )
( cd hbedb && wget -q -r -np -nH --cut-dirs=3 -R "index.html*" https://physionet.org/files/hbedb/1.0.0/ )
echo PHYSIONET_DONE
( cd gstride && curl -sSL -o GSTRIDE_database.zip https://zenodo.org/api/records/6883292/files/GSTRIDE_database.zip/content && md5sum GSTRIDE_database.zip )
echo ALL_DONE
