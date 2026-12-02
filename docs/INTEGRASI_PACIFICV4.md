# Panduan Lengkap Integrasi `pacificv4` & `landingpage` dengan Aida (`aidabot`)

Dokumen ini menjelaskan arsitektur, konfigurasi `.env`, cara pengujian, dan *troubleshooting* integrasi antara:
1. **`pacificv4` (Laravel ERP)** → Mengirim notifikasi Aktifitas SMM ke grup WhatsApp melalui WA Gateway `aidabot`.
2. **`landingpage` (Laravel)** → Menampilkan widget Live Chat **Aida (CS CV Makmur Permata)** di sudut kanan bawah.
3. **`aidabot` (Node.js + Baileys)** → Mesin WhatsApp Gateway & AI Customer Service.

---

## 1. Alur Kerja (Arsitektur)

### A. Notifikasi Aktifitas SMM (`pacificv4` → `aidabot` → Grup WA)
1. User mengirim Aktifitas SMM di `pacificv4` (`AktifitassmmController@store`).
2. `pacificv4` melempar job `App\Jobs\sendActivityJob` ke antrean (*queue*).
3. `sendActivityJob` membaca konfigurasi `config('services.wa_gateway')` lalu mengirim HTTP `POST` JSON:
   - Jika ada foto: ke `WA_GATEWAY_URL/send-media` dengan payload `api_key`, `sender`, `number` (`...@g.us`), `media_type: "image"`, `caption`, `url`, dan `file_base64`.
   - Jika tanpa foto: ke `WA_GATEWAY_URL/send-message` dengan payload `api_key`, `sender`, `number`, dan `message`.
4. `aidabot` memvalidasi `api_key` lalu mengirim pesan/gambar ke grup WA via Baileys.
5. **Keamanan Grup:** Di `src/whatsapp.js`, pesan masuk dari grup (`@g.us`), `@broadcast`, dan `@newsletter` langsung diabaikan sehingga bot **tidak akan pernah auto-reply di grup**.

### B. Live Chat Website (`landingpage` → `aidabot`)
1. Pengunjung membuka widget **"Tanya Aida"** di pojok kanan bawah (`resources/views/components/aida-chat-widget.blade.php`).
2. Browser mengirim `POST /chat-aida` ke backend Laravel `landingpage` (`AidaChatController@send`) agar bebas CORS dan URL bot tetap tersembunyi.
3. Laravel meneruskan ke `AIDA_BOT_URL/api/test-chat` dengan `sessionId` per pengunjung.

---

## 2. Konfigurasi di Sisi `aidabot` (VPS / Lokal)

Edit file `.env` di folder `aidabot` (`/www/wwwroot/aidabot/.env` di VPS):

```env
PORT=3005
CAMPUS_NAME="CV Makmur Permata"
BOT_NAME="Aida (CS Makmur Permata)"

AI_PROVIDER=auto
GEMINI_API_KEY=ISI_API_KEY_GEMINI
GROQ_API_KEY=ISI_API_KEY_GROQ

ENABLE_WHATSAPP=true
REPLY_ONLY_PRIVATE_CHAT=true
REQUIRE_START_COMMAND=true

# Samakan dengan WA_GATEWAY_API_KEY di pacificv4
WA_GATEWAY_API_KEY=ISI_KEY_RAHASIA_YANG_KUAT
```

> **Catatan:**
> - Pastikan nomor WhatsApp yang login di `aidabot` **sudah bergabung (join)** ke grup WA tujuan di `pacificv4`.
> - Jangan menjalankan folder `session/` yang sama di lokal (Mac) dan VPS secara bersamaan agar tidak terjadi konflik sesi (`440`).

---

## 3. Konfigurasi di Sisi `pacificv4`

Tambahkan/ubah variabel berikut di file `.env` project `pacificv4`:

```env
WA_GATEWAY_URL=https://wa.domainanda.com
WA_GATEWAY_API_KEY=ISI_KEY_RAHASIA_YANG_KUAT
WA_GATEWAY_SENDER=628xxxxxxxxxx
```
*(Untuk pengujian lokal, `WA_GATEWAY_URL` bisa diisi `http://127.0.0.1:3000` atau port lokal `aidabot`.)*

Setelah mengubah `.env` di `pacificv4`, jalankan:
```bash
php artisan config:clear
```
Dan **wajib restart queue worker** (`php artisan queue:work` di lokal, atau restart Supervisor/queue di aaPanel VPS) agar konfigurasi baru terbaca.

### File Terkait di `pacificv4`
- `config/services.php` → key `wa_gateway` (`url`, `api_key`, `sender`)
- `app/Jobs/sendActivityJob.php` → logic pengiriman ke `/send-media` dan `/send-message` + logging ke `storage/logs/laravel.log`
- `app/Http/Controllers/AktifitassmmController.php` → dispatch `sendActivityJob`

---

## 4. Konfigurasi di Sisi `landingpage`

Tambahkan di file `.env` project `landingpage`:

```env
AIDA_BOT_URL=https://wa.domainanda.com
```

Lalu jalankan:
```bash
php artisan config:clear
```

### File Terkait di `landingpage`
- `config/services.php` → key `aida.url`
- `app/Http/Controllers/AidaChatController.php` → proxy `/chat-aida` & `/chat-aida/reset`
- `routes/web.php` → route `aida.chat` & `aida.reset`
- `resources/views/components/aida-chat-widget.blade.php` → UI widget chat kanan bawah
- `resources/views/layouts/app.blade.php` → memanggil `@include('components.aida-chat-widget')`

---

## 5. Pengujian Endpoint Gateway (via `curl`)

### 1. Cek Status Koneksi WA
```bash
curl https://wa.domainanda.com/api/status
```
Pastikan `"status": "CONNECTED"`.

### 2. Cek Daftar Grup WA yang Diikuti Bot
```bash
curl -H "x-api-key: ISI_KEY_RAHASIA_YANG_KUAT" https://wa.domainanda.com/api/groups
```
Gunakan ini untuk memastikan ID grup (`...@g.us`) yang dipakai `pacificv4` benar-benar sudah dimasuki nomor bot.

### 3. Tes Kirim Pesan Teks ke Grup
```bash
curl -X POST https://wa.domainanda.com/send-message \
  -H "Content-Type: application/json" \
  -d '{
    "api_key": "ISI_KEY_RAHASIA_YANG_KUAT",
    "number": "120363048652516047@g.us",
    "message": "Tes integrasi pacificv4 -> Aida Gateway"
  }'
```

---

## 6. Troubleshooting Cepat

| Gejala | Penyebab Umum | Solusi |
| :--- | :--- | :--- |
| `401 API Key tidak valid` | `WA_GATEWAY_API_KEY` di `.env` `pacificv4` dan `aidabot` berbeda | Samakan kedua `.env`, lalu `php artisan config:clear` & restart queue |
| `WhatsApp belum terhubung` | QR belum di-scan atau sesi logout | Buka dashboard `aidabot` (`https://wa.domainanda.com`) dan scan ulang QR |
| Job `DONE` tapi WA tidak masuk | `queue:work` masih memakai kode/config lama | Restart `php artisan queue:work` dan cek `storage/logs/laravel.log` |
| `fetch failed` saat kirim gambar | `APP_URL` tidak bisa diakses dari server bot | Pastikan `file_base64` terkirim (sudah aktif di `sendActivityJob.php`) dan `aidabot` sudah versi terbaru |
| WA sering diskonek di VPS | Sesi yang sama aktif di 2 server (lokal + VPS) | Matikan bot di lokal, sisakan hanya 1 instance di VPS |
