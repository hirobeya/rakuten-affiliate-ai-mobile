"""Process ANRE's entire lighting, bulb and television CSVs (PDL1.0).
Usage: python import-energy-more.py YYYY-MM-DD lighting.csv bulb.csv tv.csv
Only literal non-marketing specifications; supply original CP932 files.
"""
import csv, pathlib, sys, hashlib, json, datetime, re, unicodedata, importlib.util
base=pathlib.Path(__file__).with_name("import-energy-catalog.py")
spec=importlib.util.spec_from_file_location("energy_import",base)
common=importlib.util.module_from_spec(spec);spec.loader.exec_module(common)
ROOT=base.parents[1]/"personal"/"energy-more"
annual="省エネラベリング制度・年間消費電力量(kWh/年)"
def read(kind,path):
    raw=pathlib.Path(path).read_bytes();rows=[];total=0
    cap,energy=("テレビサイズ(V型)",annual) if kind=="tv" else ("全光束(lm)","消費電力(W)")
    field1,field2={"tv":("画素数","有機EL"),"lamp":("特性・タイプ","特性・調色機能"),"bulb":("使用ランプ・口金","特性・調色機能")}[kind]
    with pathlib.Path(path).open(encoding="cp932",newline="") as f:
        reader=csv.DictReader(f)
        if not {"メーカーまたはブランド","機種名(型番)","JANコード",cap,energy,field1,field2}.issubset(reader.fieldnames or []):raise ValueError("Unexpected CSV columns")
        for r in reader:
            total+=1
            brand=common.normalize(r["メーカーまたはブランド"]);model=common.normalize(r["機種名(型番)"]).upper()
            if not brand or len(brand)>50 or any(unicodedata.category(c).startswith("C") for c in brand) or not re.fullmatch(r"[A-Z0-9][A-Z0-9 ()_.\-/]{1,47}",model) or not re.search(r"\d",model):continue
            n=lambda k,max:common.numeric(common.normalize(r[k]).replace(",",""),max)
            capacity=n(cap,200 if kind=="tv" else 100000)
            power=n(energy,3000 if kind=="tv" else 2000)
            if capacity is None or power is None:continue
            a=common.normalize(r[field1]);b=common.normalize(r[field2])
            if kind=="tv":
                if a not in {"4K","8K","2K","2K未満"}:a=""
                b=b=="有機EL"
            elif kind=="bulb":
                if a not in {"E17","E26","GX53"}:continue
                b=b=="○"
            else:
                if a not in {"ダウンライト","シーリング","その他施設用","ペンダント","ブラケット","スポットライト","フロアライト"}:continue
                b=b=="○"
            rows.append([kind,brand,model,common.jan(r["JANコード"]),capacity,power,a,b])
    return rows,{"category":kind,"rawRows":total,"usableRows":len(rows),"csvSha256":hashlib.sha256(raw).hexdigest()}
def main():
    if len(sys.argv)!=5:raise SystemExit(__doc__)
    date=datetime.date.fromisoformat(sys.argv[1]).isoformat()
    rows=[];stats=[]
    for k,path in zip(("lamp","bulb","tv"),sys.argv[2:]):
        data,stat=read(k,path);rows+=data;stats.append(stat)
    if any(s["usableRows"]<1 for s in stats):raise ValueError("Empty source")
    rows=sorted(set(tuple(r) for r in rows),key=lambda r:json.dumps(r,ensure_ascii=False))
    ROOT.mkdir(parents=True,exist_ok=True);names=[]
    for i,start in enumerate(range(0,len(rows),1000)):
        name=f"part-{i:02d}.mjs";names.append(name)
        (ROOT/name).write_text("export default "+json.dumps(rows[start:start+1000],ensure_ascii=False,separators=(",",":"))+";\n",encoding="utf-8")
    for path in ROOT.glob("part-*.mjs"):
        if path.name not in names:path.unlink()
    s="\n".join(f"import p{i} from './{n}';" for i,n in enumerate(names))+"\n"
    s+="export const rows=["+",".join(f"...p{i}" for i in range(len(names)))+"];\n"
    s+="export const metadata="+json.dumps({"source":"https://seihinjyoho.go.jp/csvdl.html","license":"https://www.digital.go.jp/resources/open_data/public_data_license_v1.0","downloaded":date,"rows":len(rows),"categories":stats},ensure_ascii=False,separators=(",",":"))+";\n"
    (ROOT/"index.mjs").write_text(s,encoding="utf-8")
    print(json.dumps({"rows":len(rows),"stats":stats},ensure_ascii=False))
if __name__=="__main__":main()
