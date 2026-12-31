"""Import official ANRE CSV data (CP932). No network access or per-SKU registration.
Usage: python import-energy-catalog.py YYYY-MM-DD rice.csv microwave.csv refrigerator.csv
Source: https://seihinjyoho.go.jp/csvdl.html (PDL1.0). Only factual fields retained.
"""
import csv, json, re, sys, pathlib, unicodedata, hashlib, datetime, collections
ROOT = pathlib.Path(__file__).resolve().parents[1] / "personal" / "energy-data"
SPECS = [
    ("rice", "最大炊飯容量(L)", "機能・無洗米", "機能・早炊き"),
    ("microwave", "総庫内容量(L)", "機能・待機時消費電力ゼロ", "機能・インバーター"),
    ("fridge", "定格内容積(L)・合計", "定格内容積(L)・冷蔵室", "定格内容積(L)・冷凍室計"),
]
def normalize(s):
    return unicodedata.normalize("NFKC", s or "").strip()
def numeric(value, maximum, zero=False):
    value = normalize(value)
    if not re.fullmatch(r"\d{1,6}(?:\.\d{1,3})?",value): return None
    n = float(value)
    if n > maximum or n < 0 or (not zero and n == 0): return None
    return int(n) if n.is_integer() else n
def jan(v):
    v=normalize(v)
    if not re.fullmatch(r"(?:\d{8}|\d{13})",v) or not int(v): return ""
    return v if (10-sum(int(x)*(3 if i%2==0 else 1) for i,x in enumerate(v[-2::-1]))%10)%10==int(v[-1]) else ""
def read(spec, path):
    kind, cap, f1, f2 = spec
    raw=pathlib.Path(path).read_bytes()
    out=[]; total=0
    with pathlib.Path(path).open(encoding="cp932", newline="") as f:
        source=csv.DictReader(f)
        annual="省エネラベリング制度・年間消費電力量(kWh/年)"
        needed={"メーカーまたはブランド","機種名(型番)","JANコード",annual,cap,f1,f2}
        if not needed.issubset(source.fieldnames or ()): raise ValueError("Unexpected CSV columns")
        for r in source:
            total+=1
            brand=normalize(r["メーカーまたはブランド"])
            model=normalize(r["機種名(型番)"]).upper()
            if not brand or len(brand)>50 or not re.fullmatch(r"[A-Z0-9][A-Z0-9 ()_.\-/]{1,47}",model) or not re.search(r"\d",model): continue
            if any(unicodedata.category(c).startswith("C") for c in brand):continue
            capacity=numeric(r[cap], 1500)
            energy=numeric(r[annual],2000)
            if capacity is None or energy is None:continue
            if kind=="rice" and not 0.1<=capacity<=3.6:continue
            if kind=="microwave" and not 5<=capacity<=100:continue
            if kind=="fridge" and not 5<=capacity<=1500:continue
            a,b=(numeric(r[f1],1500,True),numeric(r[f2],1500,True)) if kind=="fridge" else (normalize(r[f1])=="○",normalize(r[f2])=="○")
            if kind=="fridge" and any(x is not None and x>capacity for x in (a,b)):continue
            out.append([kind,brand,model,jan(r["JANコード"]),capacity,energy,a,b])
    return out,{"category":kind,"rawRows":total,"usableRows":len(out),"csvSha256":hashlib.sha256(raw).hexdigest()}
def main():
    if len(sys.argv)!=5:raise SystemExit(__doc__)
    date=datetime.date.fromisoformat(sys.argv[1]).isoformat()
    rows=[];stats=[]
    for spec,path in zip(SPECS,sys.argv[2:]):
        data,stat=read(spec,path);rows.extend(data);stats.append(stat)
    if any(s["usableRows"]<1 for s in stats):raise ValueError("Empty source")
    # Deterministic, split into bounded source modules. Preserve conflicting records for rejection at lookup.
    rows=sorted(set(tuple(r) for r in rows),key=lambda r:json.dumps(r,ensure_ascii=False))
    ROOT.mkdir(parents=True,exist_ok=True)
    names=[]
    for i,start in enumerate(range(0,len(rows),400)):
        name=f"part-{i:02d}.mjs"; names.append(name)
        text="export default "+json.dumps(rows[start:start+400],ensure_ascii=False,separators=(",",":"))+";\n"
        (ROOT/name).write_text(text,encoding="utf-8")
    for path in ROOT.glob("part-*.mjs"):
        if path.name not in names: path.unlink()
    index="\n".join(f"import p{i} from './{name}';" for i,name in enumerate(names))+"\n"
    index+="export const rows=["+",".join(f"...p{i}" for i in range(len(names)))+"];\n"
    index+="export const metadata="+json.dumps({"source":"https://seihinjyoho.go.jp/csvdl.html","license":"https://www.digital.go.jp/resources/open_data/public_data_license_v1.0","downloaded":date,"rows":len(rows),"categories":stats},ensure_ascii=False,separators=(",",":"))+";\n"
    (ROOT/"index.mjs").write_text(index,encoding="utf-8")
    print(json.dumps({"rows":len(rows),"stats":stats},ensure_ascii=False))
if __name__=="__main__":main()
