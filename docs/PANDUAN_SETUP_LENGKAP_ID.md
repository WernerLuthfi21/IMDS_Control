# Panduan setup lengkap: aplikasi, Supabase, Vercel, Tracker, Master Sheet Excel, Power Automate

Dokumen ini adalah urutan kerja tunggal. Ikuti dari atas ke bawah. Semua flow Power Automate dirangkum di `POWER_AUTOMATE_ALL_FLOWS.md`; tanpa lisensi Premium pakai `POWER_AUTOMATE_STANDARD_ID.md`.

> **Status jujur.** Kode website sudah lulus unit test dan build. **Flow di tenant Microsoft Anda dan alur upload ke Supabase belum pernah saya jalankan.** Uji berurutan di Bagian 7 sebelum dipakai massal. Paket flow siap-impor (.zip) **tidak disediakan**: formatnya tidak bisa saya uji di tenant Anda, jadi dibuat klik-per-klik dengan skema siap-tempel di folder `docs/power-automate/`.

## 0. Aplikasi, Supabase dan Vercel

### 0.1 Komponen

| Bagian | Isi |
|---|---|
| Kode | GitHub private `WernerLuthfi21/IMDS_Control`, cabang `main` |
| Website | Vercel, `https://imds-gcats-control.vercel.app` (build otomatis dari `main`) |
| Database, login, file | Supabase `toyota-imds-gcats-control`, ref `thjntzkidfsydaiiwbyn`, region `ap-southeast-1` |

Publishable key Supabase memang untuk browser. **Jangan** menaruh service-role key, client secret Microsoft, token atau
password di variabel `NEXT_PUBLIC_*`, di repo, atau di chat.

### 0.2 Menjalankan di komputer sendiri (Windows PowerShell)

Butuh Node.js 22.16.0+ dan npm 11.21.1+.

```powershell
npm install -g npm@11.21.1
npm install
Copy-Item .env.example .env.local   # isi NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
npm run dev                          # buka http://localhost:3000 di browser
```

Tanpa Supabase hanya halaman referensi (Rules, Substance References) yang bisa dicoba; register, import, akun dan Tracker butuh Supabase.

### 0.3 Migrasi database: jangan dijalankan buta

Semua perubahan skema ada di `supabase/migrations/`. Sebelum `db push`, jalankan `npx supabase migration list --linked`
dan cocokkan daftar remote dan lokal. Jangan push bila tidak cocok, dan **jangan pernah reset database remote**.

Migrasi yang harus diterapkan **sebelum import G-CATS berikutnya**: `20261119000000_rekey_uncoded_gcat_rows.sql`
(kunci stabil untuk baris tanpa `code` TMA; aman dijalankan ulang, tidak menghapus apa pun). Lihat `CHANGELOG.md` 2026-11-19.

### 0.4 Admin pertama

User baru otomatis `viewer`. Jadikan admin lewat Supabase → SQL Editor:

```sql
update public.profiles p set role = 'admin'
from auth.users u
where p.id = u.id and lower(u.email) = lower('EMAIL_KERJA_ANDA');
```

Setelah itu semua akses lain diberikan dari website (Settings → Team & access). Pengaturan Auth Supabase yang wajib
(matikan sign-up publik, SMTP, URL redirect, template email) ada di `docs/SECURITY.md`.

### 0.5 Deploy ke production

1. Perubahan dikerjakan di cabang baru dan dibuka sebagai Pull Request. Vercel membuat Preview untuk setiap PR, dan CI
   menjalankan typecheck, lint, unit test, build, E2E dan audit kontras.
2. **Werner yang menekan Merge**, dengan pilihan **Create a merge commit**. Proyek Vercel memakai paket Hobby: deploy
   production hanya dibangun dari commit milik pemilik proyek; commit dari akun lain berstatus **Blocked**.
3. Tunggu Vercel → Deployments sampai **Ready**, lalu buka website dan tekan Ctrl + Shift + R.
4. Bila tetap **Blocked**: dari akun Werner, edit satu baris `CHANGELOG.md` langsung di GitHub dan commit ke `main`.

### 0.6 Mengubah aplikasi dengan Claude

Buka repo di Claude Code. Claude membaca `CLAUDE.md` (aturan wajib) dan dokumen di `docs/`. Minta perubahan yang spesifik,
dengan tes, dan tanpa mengubah database tanpa migrasi SQL. Contoh: *"Baca CLAUDE.md. Perbaiki [fitur]. Tambah tes.
Jangan memakai file CONFIDENTIAL atau rahasia environment."*

## 1. Cara kerja (gambaran)

```
MD System (hasil pencarian .xlsx) --drag & drop--> Tracker > Settings --> Database (Supabase)
                                                                             |  (antrean, otomatis)
                                                          Power Automate Flow A  v
Excel Master di SharePoint  <-----------------------------------------------------
Excel Master (diedit manual) --Flow B--> website (database)
Tracker > Follow-up > "Send all sequentially" --Flow C--> Outlook: 1 email + 1 PDF per supplier
```

- **Database adalah pusat.** Tracker memuat dari database setiap dibuka; tidak perlu connect workbook lagi.
- Setiap perubahan di Tracker/import masuk antrean lalu ditulis ke Excel oleh Flow A. Setiap edit manual di Excel dibaca kembali oleh Flow B.
- Kunci baris selalu **KEY** (kolom tersembunyi di Excel). KEY adalah identitas satu baris yang dipakai Power Automate untuk mencocokkan baris Excel dengan baris database, supaya update tidak membuat baris dobel. Orang tidak perlu melihat atau mengubahnya; jangan hapus kolomnya.

## 2. Aturan status (otomatis saat upload MD System)

Urutan tinggi ke rendah: **ACCEPTED > TMMIN WORKING > REJECTED / NOT SUBMITTED**.

- Status hanya naik: NOT SUBMITTED/REJECTED → TMMIN WORKING → ACCEPTED.
- **ACCEPTED tidak turun**, kecuali **ID/Ver naik pada nomor ID yang sama** (contoh `1525320002 / 1` → `/ 2`). Itu dianggap **revisi**: status boleh kembali ke TMMIN WORKING dan revisinya dicatat.
- Jika nomor ID-nya berbeda, atau datanya ambigu (beberapa ID aktif), baris ditandai **review** dan tidak diubah.
- Upload file yang lebih lama tidak menimpa data yang lebih baru.
- `DEAD (NEW SMS)` dan `NOT TO BE COLLECTED` tidak pernah ditimpa otomatis.
- Pemetaan MD System → status: accepted → ACCEPTED; in process at recipient / not yet browsed → TMMIN WORKING; rejected → REJECTED; *cancelled by sender* tidak pernah menggantikan record aktif; status lain → review manual.

## 3. Master Sheet Excel (basis di SharePoint)

1. Ambil **`IMDS_Super_Master_TEMPLATE.xlsx`** (dikirim terpisah; dibuat oleh `node scripts/make-master-template.mjs`). Isinya kosong, hanya struktur: **satu sheet** `Part List LATEST` dengan tabel **`PartMaster`** (header di baris 6), semua header HURUF BESAR, tanpa kolom ganda:

   | Kolom | Isi |
   |---|---|
   | NO. | nomor urut |
   | PROJECT | model |
   | VENDOR CODE | kode supplier |
   | MAIN PIC EMAIL | email PIC supplier |
   | COMPANY NAME | nama supplier |
   | PART NAME / PART NO. | nama dan nomor part |
   | SUBMISSION PLAN | tanggal rencana submit (juga dipakai sebagai tanggal janji supplier) |
   | PART STATUS | **satu-satunya status**: ACCEPTED / TMMIN WORKING / REJECTED / NOT SUBMITTED. Diperbarui otomatis dari MD System |
   | ID / VER | ID dan versi IMDS terbaru, otomatis dari MD System |
   | STATUS DATE | tanggal status terakhir berubah (accepted / diperbarui) dari MD System |
   | COMMENT | alasan penolakan dari MD System |
   | KEY | tersembunyi; identitas baris untuk Power Automate |

   Dihapus dari sheet: Have respond email, LPOP Confirmation, CEK, Supplier Promise Date, STATUS UPDATE, ID/Ver kedua, dan sheet *MD System History* (data lama tetap aman di database, tidak ada yang dihapus). Pelacakan tanggal upload MD System ada di website: **Tracker > Settings > "MD System uploads"** menampilkan tiap file, periode data (dari tanggal berapa sampai berapa), jumlah baris, matched, dan unmatched, sehingga terlihat periode mana yang terlewat.
2. **Cara terbaik mengisinya:** buka Tracker > Settings, upload **IMDS Remaining master** (workbook berisi *Part List LATEST*), lalu klik **Download Super Master XLSX**. File itu sudah berisi semua data dengan KEY. Pakai file hasil unduhan itu sebagai master di SharePoint (bukan template kosong).
3. Unggah ke SharePoint/OneDrive for Business di lokasi tetap. **Jangan dipindah atau diganti nama** setelah flow dibuat.
4. Pastikan tabel masih bernama `PartMaster` dan kolom `KEY` ada. Header baris 6 harus persis seperti tabel di atas.

## 4. Isi variabel di Vercel

Vercel > Project > Settings > Environment Variables > tambahkan (Production), lalu **Redeploy**.

| Nama | Isi / dari mana | Wajib |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase > Project Settings > API > Project URL | ya |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase > API > publishable/anon key | ya |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase > API > service_role (rahasia, jangan dibagikan) | ya |
| `APP_BASE_URL` | alamat tetap website, mis. `https://imds-gcats-control.vercel.app` | ya |
| `POWER_AUTOMATE_SECRET` | kata sandi acak panjang buatan Anda (mis. 40 karakter). **Sama persis** dengan yang dipakai di semua flow | ya |
| `POWER_AUTOMATE_TRACKER_URL` | URL pemicu Flow A (Bagian 5) | ya |
| `POWER_AUTOMATE_EMAIL_URL` | URL pemicu Flow C (Bagian 6) | ya |
| `FOLLOWUP_SENDERS` | pengirim yang boleh dipilih, mis. `IMDS Team <imds@perusahaan.co.id>; Budi <budi@perusahaan.co.id>` | opsional |
| `FOLLOWUP_MIN_GAP_HOURS` | jeda minimum kirim ulang ke supplier yang sama (default 24; `0` mematikan) | opsional |
| `CRON_SECRET` | kata sandi acak panjang (mis. 40 karakter) untuk **follow-up otomatis mingguan** (bagian 6d). Vercel mengirimnya sendiri ke `/api/cron/followups`; tanpa ini jadwal tidak jalan | untuk jadwal |

Catatan: URL flow berisi tanda tangan rahasia. Jangan tempel di chat atau repo. `POWER_AUTOMATE_EXCEL_URL` hanya untuk Judgement; **jangan dipakai untuk Tracker**.

Pastikan juga migrasi database sudah diterapkan (lihat bagian 0.3; periksa versi remote dulu, jangan reset). Bucket storage `import-staging` harus ada (dibuat oleh migrasi awal).

## 5. Flow A: Tracker → Excel Master

Pemicu: tanpa lisensi Premium, **"When a Teams webhook request is received"** (standar) bisa dipakai, seperti flow Anda sekarang. Jika Anda punya Premium, "When an HTTP request is received" juga sama persis. Website cukup `POST` JSON ke URL-nya.

1. make.powerautomate.com > **Create > Instant cloud flow** > nama `IMDS Tracker - Update Super Master` > pemicu di atas.
   - Di pemicu: *Who can trigger the flow* = **Anyone**. Pilihan lain membuat hanya akun Anda yang berhasil.
   - Pemicu → **Settings** → *Concurrency control* **On**, *Degree of parallelism* **1**, supaya dua kiriman tidak menulis Excel bersamaan.
2. **Parse JSON**: Content = `triggerBody()`; Schema = isi `docs/power-automate/tracker-writeback.schema.json` (tempel apa adanya).
3. **Condition** `Cek Rahasia`: kiri (Expression) `triggerOutputs()?['headers']?['x-imds-secret']`, `is equal to`, kanan = nilai `POWER_AUTOMATE_SECRET`. Semua langkah berikut hanya di cabang **True**. Aktifkan *Secure inputs* pada langkah yang menyentuh rahasia.
4. Di True: **Apply to each**, pilih `rows` dari Parse JSON. Settings > Concurrency control **On, Degree of Parallelism = 1**.
5. Di dalam Apply to each: **Excel Online (Business) > List rows present in a table**.
   - Location, Document Library, File = master Anda; Table = `PartMaster`.
   - Filter Query (tab Expression): `concat('KEY eq ''', string(items('Apply_to_each')?['KEY']), '''')`
6. **Condition** `Check if Row Exist`: `greater(length(body('List_rows_present_in_a_table')?['value']), 0)` is equal to `true`. (Flow Anda memakai Switch dengan 2 case; Condition lebih sederhana dan setara.)
   - **True**: **Update a row**. Table `PartMaster`, Key Column `KEY`, Key Value `items('Apply_to_each')?['KEY']`. Petakan semua kolom dari item (dynamic content) ke kolom bernama sama.
   - **False**: **Add a row into a table**, petakan kolom yang sama.
7. Setelah Apply to each (masih di True) tambahkan **Response** bila pemicunya HTTP (200, body `{"ok":true}`). Pemicu Teams webhook membalas sendiri.
8. **Save**, salin **URL pemicu** > Vercel `POWER_AUTOMATE_TRACKER_URL`, lalu Redeploy.
9. Tambahkan rekan sebagai **co-owner** flow (flow berjalan atas nama pemilik).

### 5b. Versi cepat (disarankan): Office Script `UpsertRows`

Langkah 4–7 di atas memanggil Excel dua kali per baris. Upload MD System dengan ribuan baris berarti ribuan panggilan,
sehingga muncul throttling (429), "file locked", dan flow berjam-jam. Office Script menulis satu batch dengan **satu** panggilan.
"Run script" adalah aksi **standard** (bukan Premium).

1. Buka master di **Excel for the web** → tab **Automate** → **New script**. Hapus isinya, tempel seluruh isi
   `docs/power-automate/UpsertRows.ts`, lalu **Save** dengan nama `UpsertRows`.
2. Agar rekan (co-owner) juga bisa memakai script, pindahkan script ke SharePoint. Di OneDrive Anda, buka
   *Documents > Office Scripts*, lalu **pindahkan** `UpsertRows.osts` ke satu folder di SharePoint tim (misalnya `IMDS/Scripts`).
3. Di flow, ganti langkah 4–6 (Apply to each, List rows, Condition, Update/Add) dengan **satu** aksi
   **Excel Online (Business) → Run script from SharePoint library**:
   - Workbook: master Anda
   - Script library: folder `IMDS/Scripts` · Script: `UpsertRows`
   - `tableName` = `PartMaster` · `keyColumn` = `KEY` · `rowsJson` = `string(body('Parse_JSON')?['rows'])`
4. Di Vercel tambahkan `POWER_AUTOMATE_TRACKER_BATCH` = `200` (default 25), lalu Redeploy. Kiriman per batch jadi
   lebih sedikit dan setiap batch hanya satu panggilan Excel.
5. Hasil script (`{"updated":..,"added":..,"skipped":..}`) terlihat di Run history.

Script yang sama bisa dipakai untuk Judgement Register: `tableName` = `JudgementRegister`, `keyColumn` = `code`,
`rowsJson` = `string(triggerBody())`. Script tidak pernah menghapus baris dan tidak menimpa kolom rumus (misalnya *Judgement state*).

Kenapa lambat/gagal: tanpa Concurrency = 1, dua baris bisa bentrok di Excel. Dengan pemicu Teams webhook, balasan 202 hanya berarti diterima, bukan sudah tertulis; status sebenarnya terlihat di **Run history**.

## 6. Flow C: kirim email beruntun per supplier

1. Instant cloud flow `IMDS Tracker - Supplier Follow-up`, pemicu sama seperti Flow A.
2. **Parse JSON**: Content `triggerBody()`; Schema = `docs/power-automate/supplier-email.schema.json`.
3. **Condition** rahasia (sama seperti Flow A langkah 3), lalu di True:
4. **Data Operations > Select** (lampiran): From = `body('Parse_JSON')?['files']`. Map `Name` → `item()?['name']`, `ContentBytes` → `base64ToBinary(item()?['contentBytes'])` (wajib `base64ToBinary`: tanpa itu Outlook menyandikan file dua kali dan lampiran terbuka kosong/rusak).
   (Versi lama memakai `first(...)`, sehingga hanya lampiran pertama yang terkirim. Pakai Select agar PDF **dan** Excel ikut.)
5. **Office 365 Outlook > Send an email (V2)** (atau *Send an email from a shared mailbox (V2)* bila `from` terisi):
   - To = `to`, CC = `cc`, Subject = `subject`, Body = `bodyHtml` (HTML aman, baris baru sudah benar).
   - Attachments: klik *Switch to input entire array*, isi `body('Select')`.
   - Jika ingin pengirim dari daftar `FOLLOWUP_SENDERS`: tambahkan Condition `empty(body('Parse_JSON')?['from'])`; **True** = Send an email (V2); **False** = Send an email from a shared mailbox (V2) dengan Mailbox Address = `from`. (Akun Anda harus punya hak *Send As* pada mailbox itu.)
6. Pemicu: *Who can trigger* = **Anyone**; Settings → Concurrency **On / 1**.
7. Simpan, salin URL > Vercel `POWER_AUTOMATE_EMAIL_URL`, Redeploy.

Pengiriman beruntun: tombol **Send all sequentially** di Tracker > Follow-up mengirim satu supplier, menunggu balasan, lalu lanjut ke berikutnya. Supplier yang sudah diemail dalam `FOLLOWUP_MIN_GAP_HOURS` terakhir dilewati dan dilaporkan.

## 6c. Menyalakan pengiriman e-mail (tanpa Power Automate Premium)

Gejala "Power Automate is not ready" di Follow-up → Send e-mails berarti salah satu variabel di Vercel belum ada. Urutannya:

1. **Buat flow** (power automate.com → My flows → New flow → Instant cloud flow, nama `IMDS Tracker - Supplier Follow-up`). Pemicu yang tersedia tanpa Premium: **When a Teams webhook request is received** (jangan pakai *When an HTTP request is received*; itu Premium).
2. **Parse JSON**: Content = `triggerBody()`, Schema = isi `docs/power-automate/supplier-email.schema.json` (Generate from sample bila perlu).
3. **Condition** rahasia: `triggerOutputs()?['headers']?['x-imds-secret']` *is equal to* nilai rahasia Anda (string acak panjang, buat sendiri). **No** = tambahkan aksi *Terminate* (Status: Cancelled). Jangan pakai *Response*: itu Premium.
4. Di **Yes**: **Select** lampiran lalu **Office 365 Outlook → Send an email (V2)** dengan To = `to`, CC = `cc`, Subject = `subject`, Body = `bodyHtml`, Attachments = `body('Select')` (lihat Flow C di atas). Tidak perlu *Response* (Premium): pemicu langsung membalas 202 ke website, dan website menganggap 2xx sebagai diterima. Karena itu "Handed to Power Automate" tidak membuktikan e-mail terkirim; cek *Run history* flow.
5. **Save**, buka pemicu, salin **HTTP POST URL**.
6. Di **Vercel → Project → Settings → Environment Variables** (Production) isi:
   - `POWER_AUTOMATE_EMAIL_URL` = URL dari langkah 5
   - `POWER_AUTOMATE_SECRET` = rahasia yang sama dengan langkah 3
   - (opsional) `FOLLOWUP_SENDERS` = `Aiko <aiko@toyota.co.id>; Ayu <ayu@toyota.co.id>` (dipisah titik koma; hanya mailbox yang akun flow Anda boleh *Send As*); `FOLLOWUP_MIN_GAP_HOURS` = jeda minimum antar e-mail ke supplier yang sama.
7. **Redeploy** (Deployments → ⋯ → Redeploy). Variabel baru tidak terbaca sebelum redeploy.
8. Buka Tracker → Follow-up → **Send e-mails**. Banner kuning harus hilang. Jika masih ada, centang ✔/✖ di banner menunjukkan variabel mana yang belum terbaca.

**Uji tanpa risiko ke supplier (urutan yang disarankan):**
1. Langkah 5 → **Send a connection test to me**: mengirim 1 e-mail uji ke alamat Anda. Cek inbox dan *Run history* flow.
2. Mode **🧪 Test — only to me** (default): pilih jenis e-mail, pilih sampai 1/3/5/10 supplier, klik **Send test to me**. Semua e-mail masuk hanya ke alamat Anda, tanpa CC, subjek diawali `[TEST]`, lampiran PDF/Excel dibuat sungguhan. Server menolak alamat uji di luar domain Anda.
3. Baru ganti ke **🚀 Live — to suppliers**, mulai dengan *First 1 selected*, lalu naikkan. Opsi *Pause between e-mails* dan *Stop at the first failure* melindungi dari antrean gagal.

**Pengiriman terjadwal otomatis (belum ada, sengaja).** Aplikasi belum mengirim sendiri pada jam tertentu: template memakai tenggat per model yang hanya ada di browser, jadi pengiriman terjadwal memerlukan tenggat itu disimpan di server lebih dulu. Sampai itu dibuat, pengiriman dipicu dari tombol di layar (sudah mendukung batch dan jeda).

**Buyer:** e-mail 10 buyer PUD (Puguh, Luthfy, Omen, Irman, Taris, Liza, Aries, Bangun, Fifi, Regia) sudah terisi otomatis di Directory → PUD buyers (hanya jika kosong; tidak menimpa isian Anda). Pemetaan supplier → buyer: seret file `Supplier List & Buyer.xlsx` ke halaman Tracker (atau tempel di kotak *Update buyers from a pasted list*). Daftar supplier tidak disimpan di GitHub.

## 6b. Pusat e-mail (Tracker → Follow-up → "Send e-mails")

Semua e-mail ke supplier sekarang lewat **satu tempat**. Tombol *Remind*, *Send reminder*, *Status recap e-mail* di mana pun hanya membuka pusat ini (modal lama sudah dihapus).

**Tiga jenis e-mail, masing-masing punya template (teks asli, boleh diubah sedikit):**
1. **Request (kick-off):** minta supplier konfirmasi status dan tanggal rencana submit.
2. **Follow-up:** kejar satu supplier tentang part yang belum submit.
3. **Status recap:** satu e-mail progres ke semua PIC supplier (lampiran: PDF executive summary + Excel semua part outstanding).

**Alur 5 langkah di layar:** jenis e-mail → part & model (belum submit, atau semua yang belum ACCEPTED; semua model atau model tertentu) → template/pengirim → CC & lampiran → Preview lalu kirim. Template default per jenis ditandai "(default)".

**CC wajib:** `fuad-qc@`, `hendrick.kurdianto@`, `Michael.Aldryan@` (@toyota.co.id) selalu ikut CC dan tidak bisa dimatikan saat mengirim; server menambahkannya lagi jika hilang. Anggota tim pengirim lain juga ikut CC (kecuali pengirimnya sendiri). Opsional per kirim: management menengah, top management, PUD buyer, dan CC tambahan. Daftar CC wajib diubah di **Settings → E-mail templates and rules**.

**Lampiran per supplier (otomatis):** PDF recap dan Excel daftar part number yang belum submit (kolom kanan untuk tanggal rencana supplier). Di panel supplier juga ada tombol **Export Excel** (semua part supplier + status).

**Pengiriman:** lewat Power Automate (sequential, ada progress). "Handed to Power Automate" berarti flow menerima; cek Outlook Sent items untuk memastikan terkirim. Belum dikonfigurasi? Tiap e-mail tetap bisa dibuka sebagai **draft Outlook** lewat Preview. Supplier yang baru dikirimi dilewati kecuali "Send even if e-mailed recently" dicentang (`FOLLOWUP_MIN_GAP_HOURS`).

**Migrasi sekali jalan (wajib agar template & Directory tersimpan di server):** jalankan `supabase/migrations/20261110000000_tracker_settings.sql` di Supabase → SQL editor (atau tombol **Copy the SQL** di Settings → E-mail templates). Sebelum itu, template bawaan tetap dipakai tetapi tidak bisa disimpan. Cek versi migrasi remote dulu; jangan reset database.

**Directory tersimpan di database.** Kontak (sampai top management) dimuat otomatis di setiap browser; tersimpan otomatis ±2 detik setelah diedit.

**PUD buyer:** Directory → tab PUD buyers → *Update buyers from a pasted list*. Tempel baris dari Excel: `email ⇥ nama buyer` (mengisi e-mail buyer) dan/atau `kode ⇥ kode ⇥ nama supplier ⇥ buyer` (menetapkan buyer ke supplier). Tidak ada yang dihapus; supplier yang belum ada di Directory dilaporkan.

## 6d. Follow-up otomatis (Follow-up → Automatic)

1. Vercel → Settings → Environment Variables: tambah `CRON_SECRET` (acak, panjang), pastikan `SUPABASE_SERVICE_ROLE_KEY`, `POWER_AUTOMATE_EMAIL_URL`, `POWER_AUTOMATE_SECRET` dan `APP_BASE_URL` ada, lalu **Redeploy**.
2. Tracker → Follow-up → tab **Automatic** → **+ New automation**:
   - jenis: follow-up per supplier, request per supplier, atau **ringkasan ke semua supplier** (satu e-mail, hanya berisi **Executive summary PDF** dari Tracker, sama dengan tombolnya; saat dikirim, server menggambar ulang PDF itu dari master terbaru dengan pengaturan model Tracker, jadi angkanya selalu angka hari itu; salinan browser hanya cadangan dan tidak pernah dikirim bila lebih dari 1 hari); Pilihan model di PDF (Settings → kolom *PDF*), label, warna, opsi PDF di Reports, dan **Settings → Progress %** (*Accepted only* atau *Accepted + TMMIN Working*) tersimpan untuk seluruh tim dan dipakai juga oleh PDF e-mail otomatis;
   - frekuensi: tiap minggu, tiap 2 minggu (pilih minggu pertama), atau tiap bulan (minggu ke-1 sampai ke-4, atau minggu terakhir);
   - hari dan jam (WIB), model, part, template, pengirim, CC, file (PDF, Excel, dan **Standard files**);
   - **pengingat ke PIC TMMIN** (default 24 jam sebelumnya, ke e-mail pengirim; bisa diubah). Isinya daftar lengkap supplier, penerima, CC dan file.
3. **Preview this run**: kiri daftar e-mail per supplier, kanan isi e-mail supplier yang dipilih (To, CC, subjek, file, teks lengkap) dengan Previous/Next, dan **Download as Outlook draft** dengan file aslinya. Tidak ada yang terkirim.
4. Di kartu automation: **Switch on/off**, **Skip next run**, **Send now…**, **Edit**, **Delete**. Riwayat (pengingat dan pengiriman) ada di bawahnya.

Cara kerja: `vercel.json` berisi 24 cron harian (satu per jam; paket Hobby hanya boleh harian dan menjalankannya dalam jam itu, ±59 menit). Setiap jam `/api/cron/followups` mengirim pengingat yang jatuh tempo dan menjalankan automation yang cocok hari/jam WIB-nya; setiap slot hanya sekali (dicatat di `audit_events`). Supplier yang baru dikirimi dalam `FOLLOWUP_MIN_GAP_HOURS` dilewati. "Handed off" = flow menerima (HTTP 202), bukan bukti terkirim.

**Standard files:** file Anda sendiri (mis. *IMDS Supplier Check Form*) diunggah sekali di Follow-up → Automatic → Standard files (atau di kotak Attachments saat kirim manual) dan dilampirkan **persis seperti diunggah**, tidak diubah. Butuh migrasi `20261123010000_tracker_attachment_library.sql`.

**Kontak dan strata (Directory):** IMDS PIC (To) · Additional contacts (*Always CC* / *To* / info saja) · Middle management · Top management · **Director** (terpisah). Supplier tanpa IMDS PIC otomatis dikirim ke middle management (staff/supervisor, jika kosong dept. head/GM); bisa dimatikan di Settings → E-mail templates. E-mail PUD buyer bawaan dipakai jika Directory belum punya.

**File update Directory:** Directory → *Restore backup / update file* menerima file update (mode *merge*): supplier baru ditambah, yang ada diisi tanpa menimpa isian manual tim, kecuali koreksi yang ditandai di file.

## 6e. Menambah dan mengganti part number di Tracker

- Buka supplier → **+ Add part numbers** → tempel baris dari Excel/e-mail/daftar (kolom bebas urutannya, header boleh ada atau tidak) → **Check the rows** → periksa daftar (Ready / Check / Not added + apa yang diisi otomatis) → **Add N part numbers**. Supplier, vendor code, PIC e-mail, model, status dan plan date diisi otomatis; duplikat ditolak. Baris baru masuk master bersama dan antrean Excel.
- Part number berubah (suffix baru, ECI): di baris part → **Actions → Change part number…**. Baris, KEY Excel, status dan tanggal tetap; nomor lama tercatat di log.
- Pencarian atas mencari supplier **dan part number** (boleh tanpa tanda "-"); klik part langsung membuka supplier-nya di part itu.

## 6f. Status manual dan WhatsApp blast

- **Ubah status part:** di drawer supplier, klik badge status → pilih Not Submitted Yet / Working / Accepted / Rejected. Status ini tidak ditimpa import workbook berikutnya (tanda *Set by hand*) sampai dipilih **Follow the workbook again**. Pilih beberapa part → **Set status** untuk sekaligus. Tindakan lain ada di tombol **Actions**.
- **WhatsApp blast (gratis):** Follow-up → **WhatsApp blast**. Nomor diambil dari Directory (IMDS PIC 1–3, kontak tambahan berperan "To"; jika kosong, marketing staff / supervisor). Pilih supplier, centang pernyataan, **Start**, lalu untuk tiap pesan tekan **O** (WhatsApp terbuka dengan teks terisi) → tekan Send di WhatsApp → kembali dan tekan **S**. Pertama kali pakai WhatsApp Web, login sekali dengan QR.
- Kenapa tidak terkirim otomatis: pengiriman otomatis resmi (WhatsApp Cloud API) berbayar per pesan, dan library tidak resmi (Baileys / whatsapp-web.js) melanggar ketentuan WhatsApp sehingga nomor bisa diblokir. Mode ini gratis dan aman, satu klik per pesan.
- Log bersama mencatat "chat opened", "sent by hand", "skipped" — bukan "delivered". Supplier yang di-WA dalam 3 hari terakhir tidak dipilih otomatis.

## 6g. Follow-up & Campaigns (satu menu untuk Tracker, Judgement, Custom)

Sidebar → **Follow-up & Campaigns** (`/follow-up`). Tracker (React maupun Tracker ungu `/imds-tracker`) → Follow-up memakai menu yang sama: *Who needs follow-up · Email · WhatsApp · Templates*, lalu *Manual / Automate*.

1. **Pilih untuk apa:** **Tracker** (submission IMDS), **Judgement** (record G-CATS), atau **Custom** (tombol kuning: pesan bebas, tidak terikat IMDS).
2. **Pilih menu:** *Who needs follow-up* · *Email* · *WhatsApp* · *Templates* (Custom tanpa *Who needs follow-up*).
3. **Email / WhatsApp → pilih cara:**
   - **Manual** (biru): aplikasi menyiapkan pesan, Anda yang menekan Send. Email = file Outlook draft (.eml) per penerima dengan lampiran sudah terpasang; WhatsApp = chat terbuka dengan teks terisi.
   - **Automate** (hijau): satu alur 4 langkah: 1 Sender (status + setup) · 2 Recipients · 3 Message & files (template, field klik-sisip, preview, drag & drop file) · 4 Send.
4. **Tombol kirim (selalu berurutan dan berwarna sama):** **Send test to me** (outline, hanya ke Anda) → **Blast now** (hijau, langsung ke semua penerima) → **Schedule** (ungu, sekali pada tanggal/jam tertentu atau tiap minggu). Semua yang terkirim/terjadwal muncul di **Your automations** dengan hitungan terkirim / menunggu / gagal, plus Pause / Resume / Stop.
5. **Default per scope:**
   - Tracker: penerima = semua supplier dengan part belum submit / rejected; email otomatis membawa PDF supplier + Excel part list + file standar; WhatsApp membawa daftar part masing-masing.
   - Judgement: pilih record sekali di *Who needs follow-up* (email PIC dan nomor WA dari Directory terisi otomatis, nomor bisa diketik), lalu **E-mail them** / **WhatsApp them**. Outlook draft dicatat sebagai follow-up record.
   - Custom: **Pick from database** (Supplier Directory, PIC Judgement, penerima sebelumnya: cari, centang, Add) dan/atau ketik penerima satu per baris (`Nama, alamat`), tulis pesan, drop file.
   - Tracker Email → Automate = semua fitur "Automatic" Tracker: kartu automation (Switch on/off, Skip next run, Preview, Send now, Delete), editor 6 langkah (nama & tipe, kapan, part, pesan, CC & file, reminder ke PIC TMMIN), preview tiap e-mail + unduh Outlook draft, Standard files, History, plus **Send test to me**.
   - Tracker WhatsApp → Automate = layar WhatsApp blast yang sama (pilih part, supplier, template, edit per supplier), tetapi dikirim oleh WA Relay. Tracker → Templates punya *Edit templates · Recipients & files · Signature & layout*.
6. **Consent tidak perlu dicatat** (keputusan owner 2026-11-29) dan orang yang menekan Send/Schedule adalah approver-nya. Opt-out tetap dihormati: siapa pun yang membalas **STOP** di WhatsApp tidak dikirimi lagi.
6b. **Automate = satu penyusun automation (6 langkah):** 1 Sender (pengirim; untuk email pilih mailbox *Send from*) · 2 Recipients (Tracker/Judgement: daftar langsung tampil dari database — default "Everyone on this list, refreshed before every run"; hilangkan centang untuk daftar tetap) · 3 Message & files · 4 **When**: *Now (blast)* / *Once, later* (tanggal + jam) / *Repeat* (every day · every week · every 2 weeks · every month (minggu ke-n atau tanggal), hari, jam:menit WIB) dengan pratinjau 3 run berikutnya · 5 **Safety**: maks pesan per hari (rekomendasi 40 WA / 100 email, boleh dinaikkan), lewati yang sudah dikirimi dalam N hari, jam kirim atau *Any time*, dan untuk *Now*: **Send right away** (tetap terkirim di luar jam, mis. tes malam hari) · 6 Review: ringkasan + **Send test to me** + **Blast now** / **Save automation**. Automation tersimpan bisa **Edit**, **Copy**, Pause, Resume, Stop.
6d. **Your automations** dibagi tiga: *Scheduled* (jadwal + run berikutnya, Edit/Pause/Resume/Stop), *Waiting to be sent* (alasan pesan belum terkirim, mis. bot di PC versi lama / PC mati / batas harian, plus **Cancel**), dan *History* (Copy, **Delete**, **Clear history**, dan **Send again** untuk pesan WhatsApp yang tidak pernah dikonfirmasi bot). **Cancel** juga menghentikan pesan yang sudah diambil bot tetapi belum terkirim (bot bertanya ke web tepat sebelum menekan kirim); **Delete** di *Waiting* = cancel + hapus beserta log-nya. Pesan yang sudah terkirim tetap terkirim. Kiriman selesai yang lebih tua dari 30 hari dihapus otomatis; heartbeat relay tidak lagi ditulis ke audit log.
6e. **Tracker ungu (`/imds-tracker`) → Follow-up** menampilkan komponen yang sama persis (Follow-up & Campaigns, scope Tracker) di dalam halaman Tracker; tombol "Remind" membuka Email · Manual untuk supplier itu.
6c. **Sender settings (anti-ban, WhatsApp):** batas per hari, jeda acak antar pesan, jam kirim (atau any time) — diatur dari web, diterapkan bot dalam 5 menit. Maksimum 60 pesan per hari per nomor, satu per satu; setelah batas tercapai hanya Test yang tetap jalan. Bot v2.4 mengunduh lampiran terpisah (foto dikirim sebagai foto, file lain sebagai dokumen) dan pesan yang diambil tetapi tidak dikonfirmasi kembali ke antrean setelah 5 menit — tidak ada lagi pesan "macet". Bot relay v2 memperbarui dirinya sendiri; PC dengan bot versi lama menampilkan **Download the update** (sekali, WhatsApp tetap tertaut tanpa scan QR ulang).
6e2. **Sebelum kirim selalu ada ringkasan:** *Blast now* / *Save automation* membuka konfirmasi: jumlah pesan, dari nomor WhatsApp / mailbox mana, kapan, daftar penerima, dan pesan pertama persis seperti yang diterima. **Cancel** = tidak ada yang dikirim. Pesan WhatsApp tidak lagi ditutup dengan "Balas STOP …"; balasan STOP tetap dihormati.
6e3. **Fill in the fields:** setiap `{field}` di pesan tampil dengan keterangan berapa penerima yang sudah punya nilainya dari database. Ketik teks pengganti untuk yang kosong, atau centang *Same for everyone*. Template Custom memakai `{message}` (kotak teks pesan Anda), `{event}`, `{date}`, `{place}`; field buatan sendiri seperti `{deadline}` boleh dipakai dan diisi di sini.
6e4. **Pick from database:** pilih daftar (*Everyone*, *IMDS outstanding*, *Judgement follow-up*, *Supplier Directory*, *Judgement PICs*, *Sent before*), saring per supplier dan peran, *One person per supplier*, centang lalu **Add**. Penerima dari daftar IMDS / Judgement membawa nilai field-nya (part, jumlah, error type). Di HP muncul dari bawah layar.
6e4b. **Import list (Excel / CSV):** di Custom e-mail / WhatsApp, klik **Import list**, lalu drop file .xlsx / .csv / .txt atau tempel baris dari Excel → **Read pasted rows**. Baris judul dicari otomatis; kolom (supplier, nama, jabatan, e-mail, nomor, kolom lain jadi {field}) bisa diganti lewat pilihan di atas tiap kolom. Baris yang hanya berisi nama supplier diisi dari database (PIC dulu, atau centang *All contacts of that supplier*); nama yang mirip tapi tidak pasti ditandai *not found*, tidak ditebak. Cek ringkasan dan pratinjau, lalu **Add N recipients**. File tidak diunggah atau disimpan. Kolom *cadangan / backup* (WA, e-mail, jabatan) menjadi orang tersendiri, sehingga nomor cadangan tidak memakai nama kontak utama. Pratinjau dikelompokkan per supplier. Semua nomor dicek: yang hilang 0 / kelebihan 0 diperbaiki otomatis (*Fixed*); yang meragukan (+8…, telepon kantor, panjang salah) menunggu dikoreksi di tabel atau dicentang *Number is right*; yang salah tidak pernah ikut.
6e5. **Database supplier lengkap:** impor workbook *TMMIN SUPPLIER DATABASE* (sheet ALL SUPPLIER, DIRECT MATERIAL, WA Community) di Tracker → Directory → Import. Yang ikut: semua orang (PIC IMDS / engineer + jabatan, marketing staff, supervisor, dept. head, GM, marketing director, VP, presiden direktur, kontak tambahan), semua nomor dan e-mail per sel, serta data perusahaan (HQ, negara HQ, area Jakarta/Karawang, alamat plant 1–3, alamat korespondensi). Impor ulang sekali setelah update ini: e-mail yang berupa link di Excel sebelumnya terlewat. Di *Pick from database*: chip peran, *More filters* (tipe supplier, area, negara HQ, buyer PUD, WA community), dan tampilan **By supplier** (detail perusahaan + pilih semua orang di supplier itu). Workbook tidak pernah disimpan di repository.
6e6. **Pengirim (tim TMMIN) dan test e-mail Tracker:** Tracker → Templates → *Signature & layout* → **Senders**: tambah/ubah/hapus nama pendek + mailbox (mis. Aiko = aiko.barjera@toyota.co.id). Semua sender ikut CC di setiap e-mail supplier. Kolom *Sends from this mailbox?* = "Not yet" berarti mailbox itu belum ada di `FOLLOWUP_SENDERS` (Vercel) atau belum punya izin *Send As* di flow: e-mail tetap terkirim dari mailbox flow. Di Email → Automate → editor, langkah **7 Test**: isi *Send the test to* (maks. 5 alamat) dan pilih supplier dari *Preview this run*; test dikirim dari sender automation dengan file asli (PDF sama dengan tombol *Supplier PDF*). Riwayat run menampilkan *Why it failed* per supplier.
6f. **Check before sending (sebelum kirim, Manual & Automate):** kotak ✓ / ! / ✕ memeriksa pesan: `{field}` salah ketik (mis. `{nmae}` → *Did you mean {name}?* + tombol **Fix**), kurung ganda `{{name}}`, kurung tidak ditutup `{name`, spasi `{ name }`, field yang tidak dikenal, pesan kosong / tanpa subject, WhatsApp > 4.000 karakter, baris nomor/alamat yang tidak terbaca, nomor telepon kantor (tanpa WhatsApp). Tanda ✕ mengunci tombol kirim sampai diperbaiki. Penerima yang tidak punya nilai untuk sebuah field: pilih **Skip those recipients** (default, aman) atau **Send with the field left blank**. Tracker WhatsApp blast juga menolak kirim bila masih ada `{…}` di pesan.
6g. **Status pengiriman (setelah Send test / Blast now, dan *Details* di Your automations):** per penerima, otomatis diperbarui tiap 4 detik: *Waiting for the sender* → *Sending…* → **Sent ✓** → **Delivered ✓✓** → **Read ✓✓**, atau *Not on WhatsApp* / *Not sent* / *Failed* dengan alasannya. Untuk nomor salah: ketik nomor yang benar di baris itu → **Resend** (langsung dikirim ke nomor baru saja). Ringkasan di atas: "✓ All N sent" atau "N sent · M not sent". Email: *Handed to Power Automate ✓* = diserahkan ke flow, bukan bukti diterima.
6h. **Konfirmasi Manual:** setelah **Open WhatsApp** / **Outlook draft** / **Outlook web** / **Mail app** muncul *Did you press Send?* → **Yes, sent** / **Not sent**; hitungan "x/y sent" di langkah 3. **Copy** menyalin teks pesan per penerima.
6i. **Di HP (iPhone / Android):** buka https://imds-gcats-control.vercel.app lalu pasang sebagai aplikasi — iPhone: Safari → **Share** → **Add to Home Screen**; Android: Chrome → **⋮** → **Install app** / *Add to Home screen*. Ikon "IMDS Control" membuka Follow-up layar penuh. Di HP **Open WhatsApp** membuka aplikasi WhatsApp dengan teks terisi (lampiran ditambahkan di WhatsApp, atau pakai Automate), **Mail app** membuka Outlook/Gmail/Mail, tombol kirim menempel di bawah layar. WA Relay tetap berjalan di PC; dari HP Anda hanya mengatur dan memantau.
7. **Sekali saja di Supabase:** jalankan migration `20261129010000`, `20261129020000`, `20261129030000`, dan `20261130010000_comm_single_approver.sql` `20261130020000_comm_relay_settings.sql` dan `20261130030000_comm_relay_state.sql`.
8. **Email otomatis** memakai flow Power Automate yang sama (`POWER_AUTOMATE_EMAIL_URL`, `POWER_AUTOMATE_SECRET`, payload v2, `source` = tracker / judgement / custom). "Sent" di aplikasi berarti diserahkan ke flow (HTTP 202), bukan bukti diterima.
9. **Darurat:** Stop di *Your automations*, **Remove** sender WhatsApp, atau `COMM_EMERGENCY_STOP=1` di Vercel.

Catatan: WhatsApp Cloud API resmi (berbayar Meta) tetap didukung lewat env `COMM_WA_ENABLED=1`, `COMM_WA_TOKEN`, `COMM_WA_PHONE_NUMBER_ID`, `COMM_WA_APP_SECRET`, `COMM_WA_VERIFY_TOKEN` dan webhook `/api/comm/webhooks/whatsapp`, tetapi hanya untuk template yang sudah di-approve Meta. Blast teks bebas memakai WA Relay (6h).

## 6h. WhatsApp otomatis GRATIS: WA Relay (bot di PC)

Bot kecil (`tools/wa-relay`) berjalan di PC kantor, login ke **nomor WhatsApp khusus** lewat QR (seperti WhatsApp Web), lalu mengirim pesan dari Follow-up & Campaigns. Aplikasi memeriksa opt-out, file, dan batas sesaat sebelum menyerahkan tiap pesan ke bot.

> Risiko: klien WhatsApp tidak resmi (Baileys). WhatsApp bisa membatasi atau memblokir nomor yang mengirim otomatis. Pakai nomor khusus (bukan nomor pribadi / nomor utama kantor), batas harian rendah (bawaan 40), dan pastikan boleh menurut kebijakan IT.

**Pasang (3 langkah, dari browser):** Follow-up & Campaigns → WhatsApp → **Automate** → langkah 1 *Sender*:
1. **Set up WhatsApp sender** (admin) → browser mengunduh `setup-imds-wa-relay.cmd` (Windows) atau `.sh`. File ini berisi kunci relay: jangan dibagikan.
2. Klik dua kali file itu di PC yang selalu menyala (Windows: *More info → Run anyway*). Installer memasang Node.js portabel bila perlu, mengunduh bot, memasang library, membuat shortcut Startup, lalu menjalankan bot. ±2 menit.
3. QR muncul di halaman itu. Di HP nomor khusus: WhatsApp → *Perangkat tertaut* → *Tautkan perangkat* → scan. Status menjadi **Connected**.

- Status di web: ✓ Installer downloaded · ✓ Bot running on the PC (nama PC, versi, terakhir terlihat) · ✓ WhatsApp linked, plus langkah berikutnya bila ada yang belum (PC offline, scan QR, ter-logout).
- **Ganti nomor / logout / QR baru:** tombol **Link another number (new QR)** atau **Show a new QR** — bot logout sendiri dan QR baru muncul di halaman. Kalau WhatsApp di HP mencabut tautannya, QR baru juga muncul otomatis.
- **Repair / reinstall on this PC:** unduh installer baru, klik dua kali di PC yang sama; tautan WhatsApp tetap. Bot juga restart sendiri setelah error/crash/update (jendela "IMDS WA Relay" jangan ditutup; boleh di-minimise).
- Pindah PC: **Repair / reinstall** di PC baru, lalu **Remove** relay lama bila masih ada.
- Folder bot: `%LOCALAPPDATA%\IMDS-WA-Relay` (Windows) atau `~/.imds-wa-relay`; log di `relay.log`, pengaturan (batas harian 60 — maksimum, jam kerja 08–17, jeda 25–75 detik) di `.env`.
- Uji tanpa kirim: di folder bot `npm run dry-run` (job yang diambil tercatat "sent", pakai pesan uji).
- Cara lama tetap bisa: `RELAY_TOKEN` = `COMM_WA_RELAY_TOKEN` (env Vercel, ≥ 24 karakter) di `.env`, lalu `npm install && npm start`.

## 7. Flow B: Excel Master → website (edit manual di Excel)

Detail lengkap: `POWER_AUTOMATE_ALL_FLOWS.md` Lampiran C. Ringkas:
1. Pemicu SharePoint **When a file is created or modified (properties only)** pada master. Concurrency On/1.
2. **Delay** 45 detik, lalu **List rows present in a table** (`PartMaster`, Pagination 5000).
3. **HTTP** (aksi ini Premium; tanpa Premium lewati Flow B, edit dilakukan di Tracker saja): `POST https://<APP_BASE_URL>/api/imds-master/sync-from-excel`, header `Content-Type: application/json` dan `x-imds-secret: <POWER_AUTOMATE_SECRET>`, body `{"type":"imds_master_snapshot","source":"sharepoint_excel","rows": <body('List_rows_present_in_a_table')?['value']>}`.
4. Tulis balik `assignedKeys` ke kolom KEY (lihat Lampiran C).

Tanpa Premium: edit **di Tracker** (otomatis ke Excel via Flow A). Edit manual di Excel tidak bisa dikirim balik ke website tanpa aksi HTTP.

## 8. Kerja harian

1. Buka Tracker (otomatis memuat dari database).
2. **Seret file Excel ke halaman mana pun di Tracker** (Overview, Settings, dll.). Aplikasi mengenali sendiri hasil MD System (sheet "Export") atau master IMDS Remaining (sheet "Part List LATEST"); jika keduanya dijatuhkan sekaligus, master diproses lebih dulu. Selama menyeret muncul bingkai putus-putus tipis; hasil tampil sebagai notifikasi singkat. Kotak di Settings tetap bisa diklik.
3. Follow-up > **Send e-mails** (lihat 6b).

Catatan teknis: file kecil (≤3,5 MB) dikirim dalam satu permintaan; import MD System memperbarui baris secara paralel; dorongan ke Excel diantrekan dan dikirim otomatis oleh Tracker segera setelah import. Jika koneksi terputus saat server masih bekerja, Tracker memeriksa hasilnya dulu sebelum menyatakan gagal, jadi tidak ada import ganda.

## 9. Urutan uji (jangan dilewati)

1. Tracker membuka dan menampilkan jumlah part. Jika kosong, upload master dulu.
2. Tombol **Sync to Excel now** di Settings; periksa antrean di panel dan *Run history* Flow A.
3. Ubah satu baris di Tracker; pastikan baris yang sama berubah di Excel.
4. Upload MD System; periksa bahwa status ACCEPTED tidak turun dan ada ringkasan matched/ambiguous/unmatched.
5. Kirim satu email ke alamat Anda sendiri sebelum **Send all**.

## 10. Pemecahan masalah

| Gejala | Penyebab umum |
|---|---|
| Panel menulis "not configured" | URL/rahasia belum diisi di Vercel, atau belum Redeploy |
| Flow selalu masuk cabang False | rahasia berbeda satu karakter / spasi |
| `Invalid time value` saat impor | sel tanggal rusak di Excel; sudah diabaikan di versi terbaru |
| Upload gagal "storage" | bucket `import-staging` belum ada / migrasi belum diterapkan |
| Baris dobel di Excel | kolom `KEY` kosong/diubah, atau Concurrency bukan 1 |
| Excel tidak berubah, antrean "pending" | flow mati/lisensi; lihat Run history, lalu **Sync to Excel now** |

## 11. Auto-judge dan memori (Judgement)

**Sekali jalan:** jalankan `supabase/migrations/20261118000000_judgement_memory_autojudge.sql` lalu `20261118010000_judgement_escalations.sql` di Supabase → SQL editor (setelah `20261110000000_tracker_settings.sql`). Cek versi migrasi remote dulu; jangan reset.

**Memori ("tidak ditanya lagi"):** jawaban Toyota per part number (destination, kelas toleransi massa, jawaban flow milik Toyota) disimpan sekali dan otomatis dipakai untuk kasus yang sama. Di panel kasus tertulis *Remembered from <nama> on <tanggal>*. Pilih jawaban lain untuk menggantinya.

**Auto-judge (kartu dengan kucing di atas halaman Judgement):**
1. **Preview** menjalankan semua kasus pending dan menunjukkan berapa yang *akan* OK/NG dan berapa yang masih perlu orang, beserta alasannya. Tidak ada yang ditulis.
2. **Accuracy check** membandingkan keputusan mesin dengan keputusan yang sudah dibuat orang.
3. **Rules** (admin / rule approver): saklar induk, *Shadow mode*, dan saklar per keluarga aturan (mass, SMS, App 44, Pb, substances). Nama dan tanggal yang menyalakan dicatat.
4. Kalau saklar induk ON, shadow OFF, dan keluarganya ON: tombol menjadi **Auto-judge** dan kasus yang lengkap disimpan FINAL oleh `Auto-judgement (System)`, dicatat di audit, dan ikut disinkronkan ke Excel seperti simpan manual. Error Type 19, HOLD, data kurang, dan flow yang belum dikodekan tidak pernah difinalkan.
5. Keputusan otomatis bertanda **Auto OK / Auto NG** di daftar; buka kasusnya lalu **Reopen** (wajib alasan) untuk mengembalikannya ke antrean.

**Eskalasi TMC:** kalau flow berakhir "Contact TMC", panel kasus menampilkan strip kuning. Klik **Mark as sent to TMC** saat sudah dikirim (strip biru), lalu **Record TMC answer** (OK/NG + catatan) saat TMC menjawab (strip hijau). Jawaban itu otomatis dipakai untuk kasus identik berikutnya (part, error type, CAS, flow sama) dan bisa difinalkan oleh auto-judge bila keluarga *substances* dinyalakan.

## 12. Kirim e-mail tanpa Power Automate (untuk semua orang)

Di Tracker → Follow-up → **Send e-mails**, langkah 5 punya tiga mode:
1. **🧪 Test — only to me**: lewat Power Automate, hanya ke alamat Anda.
2. **📨 Outlook drafts — my own mailbox**: bisa dipakai **semua orang**, tanpa Power Automate. Website menyiapkan e-mail lengkap (To, CC wajib, subjek, isi, lampiran PDF + Excel) sebagai file `.eml`. Satu supplier → satu file `.eml`; banyak supplier → satu `.zip`. Buka file `.eml` (klik dua kali) → Outlook desktop membukanya sebagai **e-mail baru dari mailbox Anda sendiri** dengan lampiran sudah terpasang → periksa → **Send**. Tidak ada yang terkirim otomatis.
3. **🚀 Send now — Power Automate**: kirim otomatis lewat flow tim.

Di pratinjau tiap supplier juga ada tombol **📨 Outlook draft with attachments**.

Catatan: file `.eml` terbuka sebagai draft di **Outlook desktop (Windows/Mac)**. Outlook di browser tidak bisa membuka `.eml` sebagai draft; untuk itu pakai **Quick e-mail (no attachments)** lalu lampirkan file yang diunduh.

## 13. Kenapa rekan tidak bisa upload / kirim?

- **Peran**: upload dan kirim butuh peran *preparer*, *reviewer* atau *admin*. Peran *viewer* hanya melihat (tetap bisa membuat Outlook drafts). Admin mengubahnya di **Settings → Team access**.
- **Tabel belum dibuat**: selama migrasi `20261110000000_tracker_settings.sql` belum dijalankan, Directory (kontak supplier) dan template **hanya tersimpan di browser yang mengisinya**, sehingga rekan lain tidak melihat kontak dan e-mail mereka "tidak siap". Jalankan semua migrasi di bagian 11 sekali, maka semua orang memakai data yang sama.
