"""ينقل بياناتك من البرنامج القديم (SQLite) لملف JSON تستورده في صفحة العدامة.

الاستخدام (في الماك):
    python3 export_for_web.py                 # يقرأ من قاعدة البرنامج القديم
    python3 export_for_web.py path/to/file.db # أو من ملف ثاني (مثل data/real_copy.db)

يقرأ بس وما يعدّل أي شي في الملف الأصلي. يطلع ملف adama_data.json جنبه.
بعدها: افتح الصفحة ← التقارير ← «استيراد بيانات من ملف» واختر الملف.
الملف فيه بيانات المستأجرين، لا ترفعه على GitHub ولا ترسله لأحد، وامسحه بعد الاستيراد.
"""
import json
import sqlite3
import sys
from pathlib import Path

DEFAULT = Path.home() / "Library/Application Support/RentManagementSystem/rent_system.db"


def cols(conn, table):
    return {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}


def has(conn, table):
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def main():
    src = Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else DEFAULT
    if not src.exists():
        sys.exit(f"ما لقيت الملف: {src}")
    conn = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
    data = {"v": 1, "units": [], "tenants": [], "contracts": [], "schedule": [], "payments": [], "expenses": [], "account": []}

    for i, number in conn.execute("SELECT id, unit_number FROM units"):
        data["units"].append({"id": i, "number": str(number)})
    for i, name, phone in conn.execute("SELECT id, name, phone FROM tenants"):
        data["tenants"].append({"id": i, "name": name, "phone": phone})
    for i, tid, uid, rent, start, end, freq in conn.execute(
        "SELECT id, tenant_id, unit_id, annual_rent, start_date, end_date, payment_frequency FROM contracts"
    ):
        data["contracts"].append({"id": i, "n": i, "unit_id": uid, "tenant_id": tid, "annual_rent": rent,
                                  "start": start, "end": end, "freq": freq or 1})
    for i, cid, n, due, status in conn.execute(
        "SELECT id, contract_id, installment_number, due_date, status FROM payment_schedule"
    ):
        data["schedule"].append({"id": i, "contract_id": cid, "n": n, "due": due, "status": status})

    pc = cols(conn, "payments")
    extra = [c for c in ("schedule_id", "recorded_by", "created_at") if c in pc]
    for row in conn.execute(f"SELECT id, contract_id, amount, payment_date{''.join(', ' + c for c in extra)} FROM payments"):
        p = {"id": row[0], "no": row[0], "contract_id": row[1], "amount": row[2], "date": row[3]}
        rest = dict(zip(extra, row[4:]))
        if rest.get("schedule_id"):
            p["schedule_id"] = rest["schedule_id"]
        if rest.get("recorded_by"):
            p["by"] = rest["recorded_by"]
        if rest.get("created_at"):
            p["at"] = rest["created_at"]
        data["payments"].append(p)

    ec = cols(conn, "expenses")
    created = ", created_at" if "created_at" in ec else ""
    for row in conn.execute(f"SELECT id, unit_id, category, amount, expense_date, description{created} FROM expenses"):
        e = {"id": row[0], "unit_id": row[1], "category": row[2], "amount": row[3], "date": row[4], "desc": row[5]}
        if created and row[6]:
            e["at"] = row[6]
        data["expenses"].append(e)

    if has(conn, "account_entries"):
        for i, kind, amount, note, by, at in conn.execute(
            "SELECT id, kind, amount, note, recorded_by, created_at FROM account_entries"
        ):
            data["account"].append({"id": i, "kind": kind, "amount": amount, "note": note, "by": by, "at": at})

    out = Path(__file__).resolve().parent / "adama_data.json"
    out.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"تم: {len(data['units'])} شقق، {len(data['contracts'])} عقود، {len(data['payments'])} دفعات، "
          f"{len(data['expenses'])} مصروفات")
    print(f"الملف: {out}")
    print("استورده من الصفحة (التقارير ← استيراد بيانات من ملف)، وبعدها امسح الملف.")


if __name__ == "__main__":
    main()
