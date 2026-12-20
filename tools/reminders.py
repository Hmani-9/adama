"""تنبيهات العدامة اليومية (تشتغل من GitHub Actions كل يوم الصبح).

ترسل رسالة وحدة لك ولأخوك (واتساب و/أو تيليقرام) فيها:
  • الدفعات اللي قرّب موعدها (قبل أسبوعين، والأسبوع الجاي، وقبل 3 أيام، وبكرة، واليوم)
  • المتأخرين (أول يوم، وبعد 3 و 7 و 14 يوم، وبعدها كل 15 يوم)
  • العقود اللي قربت تنتهي (قبل 60 و 30 و 7 أيام)
  • الدفعات اللي انسجلت أمس ومين سجّلها
  • ويوم الأحد: ملخص أسبوعي بكل المتأخرات، ونسخة احتياطية على تيليقرام

ما ينرسل للمستأجرين أي شي.

الأسرار تنقرا من أسرار GitHub (Settings ← Secrets and variables ← Actions)، ما تنكتب هنا:
  ADAMA_BOT_PIN                                    (لازم: كلمة سر حساب «التنبيهات»)
  VAPID_PRIVATE_KEY                                (إشعارات الجوال من أيقونة الجرس)
  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_IDS=111,222     (اختياري)
  WHATSAPP_RECIPIENTS=+9665XXXXXXXX:key1,...        (اختياري)
  SUPABASE_URL, SUPABASE_KEY, APP_URL              (اختياري: تنقرا من config.js إذا ما انحطت)

تجربة بدون إرسال:  python reminders.py --dry-run
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

RIYADH = timezone(timedelta(hours=3))
UPCOMING = {14, 7, 3, 1, 0}
LATE = {1, 3, 7, 14}
CONTRACT_END = {60, 30, 7}
BUILDING = os.environ.get("BUILDING_NAME") or "العدامة"


def env(name):
    return (os.environ.get(name) or "").strip()


def parse_date(v):
    if not v:
        return None
    s = str(v).strip()
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m:
        return date(int(m[1]), int(m[2]), int(m[3]))
    m = re.match(r"^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$", s)
    if m:
        return date(int(m[3]), int(m[2]), int(m[1]))
    return None


def money(v):
    v = float(v or 0)
    return f"{int(v):,}" if v == int(v) else f"{v:,.2f}"


def days_word(n):
    return "يوم" if n == 1 else "يومين" if n == 2 else f"{n} أيام" if n <= 10 else f"{n} يوم"


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def page_config():
    """يقرأ الرابط والمفتاح العام من config.js (نفس اللي تستخدمه الصفحة)."""
    try:
        with open(os.path.join(ROOT, "config.js"), encoding="utf-8") as f:
            text = f.read()
    except OSError:
        return {}
    return dict(re.findall(r'^\s*(\w+):\s*"([^"]*)"', text, re.M))


CONFIG = page_config()


def setting(name, key):
    return env(name) or CONFIG.get(key, "")


def fetch_data():
    if not env("ADAMA_BOT_PIN"):
        sys.exit("ناقص سر ADAMA_BOT_PIN في GitHub (كلمة سر حساب «التنبيهات»).")
    url = setting("SUPABASE_URL", "url").rstrip("/") + "/rest/v1/rpc/adama_get"
    key = setting("SUPABASE_KEY", "key")
    headers = {"Content-Type": "application/json", "apikey": key}
    if not key.startswith("sb_"):
        headers["Authorization"] = "Bearer " + key
    req = urllib.request.Request(url, data=json.dumps({"p_pin": env("ADAMA_BOT_PIN")}).encode(), headers=headers)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())["data"]


def by_id(items):
    return {str(x["id"]): x for x in items}


def installments(d, today):
    contracts, tenants, units = by_id(d["contracts"]), by_id(d["tenants"]), by_id(d["units"])
    paid_on = {}
    for p in d["payments"]:
        if p.get("schedule_id") is not None:
            paid_on[str(p["schedule_id"])] = paid_on.get(str(p["schedule_id"]), 0) + float(p.get("amount") or 0)
    out = []
    for s in d["schedule"]:
        if s.get("status") == "Paid":
            continue
        c = contracts.get(str(s["contract_id"]))
        if not c:
            continue
        due = parse_date(s.get("due"))
        if not due:
            continue
        vac = parse_date(c.get("vacated"))
        if vac and due > vac:
            continue
        amount = float(c.get("annual_rent") or 0) / max(int(c.get("freq") or 1), 1)
        remaining = max(round(amount - paid_on.get(str(s["id"]), 0), 2), 0)
        t = tenants.get(str(c.get("tenant_id")), {})
        u = units.get(str(c.get("unit_id")), {})
        out.append({"unit": u.get("number", ""), "tenant": t.get("name", ""), "remaining": remaining, "days": (due - today).days})
    return out


def build_message(d, today, now):
    due = installments(d, today)
    upcoming = [i for i in due if i["days"] in UPCOMING]
    all_late = [i for i in due if i["days"] < 0]
    late_today = [i for i in all_late if -i["days"] in LATE or (-i["days"] > 14 and (-i["days"] - 14) % 15 == 0)]

    contracts, tenants, units = by_id(d["contracts"]), by_id(d["tenants"]), by_id(d["units"])
    latest = {}
    for c in d["contracts"]:
        uid = str(c.get("unit_id"))
        if uid not in latest or (c.get("n") or 0) > (latest[uid].get("n") or 0):
            latest[uid] = c
    ending = []
    for uid, c in latest.items():
        end = parse_date(c.get("end"))
        if end and not c.get("vacated") and (end - today).days in CONTRACT_END:
            ending.append((units.get(uid, {}).get("number", ""), tenants.get(str(c.get("tenant_id")), {}).get("name", ""), (end - today).days))

    since = (now - timedelta(hours=24)).astimezone(timezone.utc).isoformat()
    recent = [p for p in d["payments"] if (p.get("at") or "") >= since[:19]]

    weekly = today.weekday() == 6 and all_late
    if not (upcoming or late_today or ending or weekly or recent):
        return None

    lines = [f"🏢 <b>عمارة {BUILDING}</b> · تنبيهات اليوم", ""]
    if recent:
        lines.append("✅ <b>دفعات انسجلت أمس</b>")
        for p in recent:
            c = contracts.get(str(p.get("contract_id")), {})
            lines.append(f"• شقة {units.get(str(c.get('unit_id')), {}).get('number', '')} – {tenants.get(str(c.get('tenant_id')), {}).get('name', '')}: "
                         f"{money(p.get('amount'))} ر.س" + (f" (سجّلها {p['by']})" if p.get("by") else ""))
        lines.append("")
    if weekly:
        lines.append(f"🔴 <b>ملخص المتأخرات الأسبوعي</b> ({len(all_late)}) · {money(sum(i['remaining'] for i in all_late))} ر.س")
        for i in sorted(all_late, key=lambda x: x["days"]):
            lines.append(f"• شقة {i['unit']} – {i['tenant']}: {money(i['remaining'])} ر.س (متأخر {days_word(-i['days'])})")
        lines.append("")
    elif late_today:
        lines.append("🔴 <b>متأخرين</b>")
        for i in late_today:
            lines.append(f"• شقة {i['unit']} – {i['tenant']}: {money(i['remaining'])} ر.س (متأخر {days_word(-i['days'])})")
        lines.append("")
    if upcoming:
        lines.append("🟡 <b>دفعات قربت</b>")
        for i in sorted(upcoming, key=lambda x: x["days"]):
            when = {0: "اليوم", 1: "بكرة", 7: "الأسبوع الجاي"}.get(i["days"], f"بعد {days_word(i['days'])}")
            lines.append(f"• شقة {i['unit']} – {i['tenant']}: {money(i['remaining'])} ر.س ({when})")
        lines.append("")
    if ending:
        lines.append("📄 <b>عقود قربت تنتهي</b>")
        for number, name, days in sorted(ending, key=lambda x: x[2]):
            lines.append(f"• شقة {number} – {name}: باقي {days_word(days)}")
        lines.append("")
    if app_url():
        lines.append(f'<a href="{app_url()}">افتح التطبيق</a>')
    return "\n".join(lines).strip()


def app_url():
    return env("APP_URL") or "https://hmani-9.github.io/adama/"


def to_whatsapp(html):
    text = re.sub(r'<a href="([^"]+)">([^<]+)</a>', r"\2: \1", html)
    text = re.sub(r"</?b>", "*", text)
    return re.sub(r"<[^>]+>", "", text)


def send_whatsapp(message):
    ok = failed = 0
    for item in filter(None, (x.strip() for x in env("WHATSAPP_RECIPIENTS").split(","))):
        phone, _, key = item.partition(":")
        q = urllib.parse.urlencode({"phone": phone, "text": to_whatsapp(message), "apikey": key})
        try:
            with urllib.request.urlopen("https://api.callmebot.com/whatsapp.php?" + q, timeout=30) as r:
                ok += 1 if r.status == 200 else 0
        except Exception as e:  # لا نطبع الرابط (فيه المفتاح)
            failed += 1
            print("واتساب: فشل الإرسال لرقم", phone[-4:], type(e).__name__, file=sys.stderr)
        time.sleep(2)
    return ok, failed


def telegram(method, data, files=None):
    token = env("TELEGRAM_BOT_TOKEN")
    url = f"https://api.telegram.org/bot{token}/{method}"
    if files:
        boundary = "adama" + str(int(time.time()))
        body = b""
        for k, v in data.items():
            body += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
        for k, (name, content) in files.items():
            body += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\nContent-Type: application/json\r\n\r\n'.encode() + content + b"\r\n"
        body += f"--{boundary}--\r\n".encode()
        req = urllib.request.Request(url, data=body, headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    else:
        req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode())
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.status == 200


def send_telegram(message, backup=None):
    ok = failed = 0
    if not env("TELEGRAM_BOT_TOKEN"):
        return ok, failed
    for chat in filter(None, (x.strip() for x in env("TELEGRAM_CHAT_IDS").split(","))):
        try:
            if message:
                telegram("sendMessage", {"chat_id": chat, "text": message, "parse_mode": "HTML", "disable_web_page_preview": "true"})
            if backup:
                telegram("sendDocument", {"chat_id": chat, "caption": "نسخة احتياطية أسبوعية"}, {"document": backup})
            ok += 1
        except Exception as e:
            failed += 1
            print("تيليقرام: فشل الإرسال", type(e).__name__, file=sys.stderr)
    return ok, failed


def push_text(d, today):
    """نص قصير لإشعار الجوال: المتأخرين والإيجارات اللي قربت."""
    due = installments(d, today)
    soon = sorted([i for i in due if 0 <= i["days"] <= 14], key=lambda x: x["days"])
    late = sorted([i for i in due if i["days"] < 0], key=lambda x: x["days"])
    today_hit = [i for i in due if i["days"] in UPCOMING or (i["days"] < 0 and (-i["days"] in LATE or (-i["days"] > 14 and (-i["days"] - 14) % 15 == 0)))]
    if not today_hit and not (today.weekday() == 6 and late):
        return None
    lines = []
    for i in soon[:4]:
        when = {0: "اليوم", 1: "بكرة", 7: "الأسبوع الجاي"}.get(i["days"], f"بعد {days_word(i['days'])}")
        lines.append(f"🟡 شقة {i['unit']} – {i['tenant']}: {money(i['remaining'])} ر.س ({when})")
    for i in late[:4]:
        lines.append(f"🔴 شقة {i['unit']} – {i['tenant']}: متأخر {days_word(-i['days'])}")
    extra = len(soon) + len(late) - len(lines)
    if extra > 0:
        lines.append(f"و{extra} غيرها")
    title = f"عمارة {BUILDING}: " + ("إيجارات قربت" if soon and not late else "متأخرات" if late and not soon else "إيجارات قربت ومتأخرات")
    return {"title": title, "body": "\n".join(lines), "url": app_url() + "#/alerts", "tag": "adama-" + today.isoformat()}


def send_push(d, payload):
    ok = failed = 0
    subs = [s for s in d.get("push") or [] if s.get("endpoint") and s.get("keys")]
    key = env("VAPID_PRIVATE_KEY")
    if not (subs and key and payload):
        return ok, failed
    try:
        from pywebpush import webpush, WebPushException
    except ImportError:
        print("إشعارات الجوال: مكتبة pywebpush مو مثبتة", file=sys.stderr)
        return ok, len(subs)
    for s in subs:
        try:
            webpush({"endpoint": s["endpoint"], "keys": s["keys"]}, json.dumps(payload, ensure_ascii=False),
                    vapid_private_key=key, vapid_claims={"sub": "https://hmani-9.github.io"}, ttl=12 * 3600, timeout=30)
            ok += 1
        except WebPushException as e:
            code = getattr(e.response, "status_code", None)
            if code in (404, 410):  # الجهاز لغى الاشتراك، نتجاهله
                print("إشعارات الجوال: اشتراك منتهي لـ", s.get("user", ""), file=sys.stderr)
            else:
                failed += 1
                print("إشعارات الجوال: فشل الإرسال لـ", s.get("user", ""), code, file=sys.stderr)
        except Exception as e:
            failed += 1
            print("إشعارات الجوال: فشل الإرسال", type(e).__name__, file=sys.stderr)
    return ok, failed


def main():
    dry = "--dry-run" in sys.argv
    now = datetime.now(RIYADH)
    data = fetch_data()
    message = build_message(data, now.date(), now)
    backup = None
    if now.weekday() == 6:
        backup = (f"adama-backup-{now.date().isoformat()}.json", json.dumps(data, ensure_ascii=False).encode())
    push = push_text(data, now.date())
    if dry:
        print(message or "ما فيه تنبيهات اليوم.")
        print("\n--- إشعار الجوال ---\n" + (json.dumps(push, ensure_ascii=False, indent=1) if push else "ما فيه"))
        return 0
    total_failed = 0
    if message:
        _, f1 = send_whatsapp(message)
        total_failed += f1
    _, f2 = send_telegram(message, backup)
    total_failed += f2
    p_ok, f3 = send_push(data, push)
    total_failed += f3
    if p_ok:
        print("إشعارات الجوال:", p_ok)
    print("تم." if message else "ما فيه تنبيهات اليوم.", "فشل:" if total_failed else "", total_failed or "")
    return 1 if total_failed else 0


if __name__ == "__main__":
    sys.exit(main())
