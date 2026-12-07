# عمارة العدامة

متابعة الشقق والعقود والدفعات والمصروفات لعمارة العدامة، لي ولأخوي.

- الصفحة: `index.html` + `app.js` + `style.css` (تشتغل على GitHub Pages)
- إعدادات قاعدة البيانات: `config.js`
- إعداد Supabase: `schema.sql`
- التنبيهات اليومية (واتساب/تيليقرام): `tools/reminders.py` + `.github/workflows/reminders.yml`
- نقل البيانات من البرنامج القديم: `tools/export_for_web.py`

البيانات محفوظة في Supabase ومحمية بكلمة سر لكل واحد، والصفحة نفسها ما فيها أي بيانات.
ما ينرسل للمستأجرين أي شي.

## الإعداد (مرة وحدة)

### ١. قاعدة البيانات (Supabase)
1. افتح مشروع adama في Supabase ← **SQL Editor** ← **New query**.
2. الصق محتوى `schema.sql`، وغيّر قبل التشغيل:
   - `CHANGE_ME_AHMAD` = كلمة السر حقتك
   - `CHANGE_ME_BROTHER` = كلمة سر أخوك، و`اسم أخوك` = اسمه مثل ما تبيه يطلع في الترحيب
   - `CHANGE_ME_BOT` = كلمة سر طويلة للتنبيهات (ما أحد يحتاج يحفظها، تنحط في GitHub بس)
3. اضغط **Run**.

### ٢. تشغيل الرابط (GitHub Pages)
في المستودع ← **Settings** ← **Pages** ← Source: **Deploy from a branch** ← Branch: `main` و `/ (root)` ← **Save**.
بعد دقيقة يصير الرابط: `https://hmani-9.github.io/adama/`

### ٣. نقل بياناتك الحقيقية
في الماك (Terminal):
```bash
cd ~/Desktop/"PythonLearning "/"RentManagementSystem copy"/web_app
python3 ../adama-web/tools/export_for_web.py data/real_copy.db
```
يطلع ملف `adama_data.json`. افتح الرابط ← ادخل بكلمة السر ← **التقارير** ← **استيراد بيانات من ملف** ← اختر الملف.
بعدها امسح ملف `adama_data.json` (فيه بيانات المستأجرين).

### ٤. التنبيهات اليومية على الواتساب
في المستودع ← **Settings** ← **Secrets and variables** ← **Actions** ← **New repository secret**، وأضف:

| الاسم | القيمة |
|---|---|
| `SUPABASE_URL` | نفس الرابط اللي في config.js |
| `SUPABASE_KEY` | نفس المفتاح اللي في config.js |
| `ADAMA_BOT_PIN` | كلمة سر التنبيهات (CHANGE_ME_BOT) |
| `WHATSAPP_RECIPIENTS` | `+9665XXXXXXXX:مفتاحك,+9665YYYYYYYY:مفتاح_أخوك` |
| `TELEGRAM_BOT_TOKEN` | (اختياري) توكن البوت |
| `TELEGRAM_CHAT_IDS` | (اختياري) رقم محادثتك ورقم أخوك |

ومن تبويب **Variables** أضف `APP_URL` = رابط الصفحة.

**تفعيل الواتساب (مرة وحدة لكل واحد):** احفظ رقم CallMeBot (من موقع callmebot.com) وأرسل له بالواتساب:
`I allow callmebot to send me messages` ويرد عليك بالمفتاح.

للتجربة: **Actions** ← **daily-reminders** ← **Run workflow**.
بعدها يشتغل لحاله كل يوم الساعة ٩ الصبح.

### ٥. أخوك
أرسل له الرابط وكلمة السر حقته. يفتحه من سفاري ← زر المشاركة ← **إضافة إلى الشاشة الرئيسية**.

## تغيير كلمة سر أو اسم
من Supabase ← SQL Editor:
```sql
update public.adama_users set pin_hash = extensions.crypt('كلمة_السر_الجديدة', extensions.gen_salt('bf')) where name = 'أحمد';
update public.adama_users set name = 'الاسم الصحيح' where name = 'اسم أخوك';
```
