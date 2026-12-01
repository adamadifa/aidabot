# Panduan Instalasi & Deploy Aida Bot (`aidabot`) di aaPanel VPS

Panduan ini menjelaskan langkah-langkah lengkap memasang **Aida** (WhatsApp Gateway + AI CS CV Makmur Permata) di **aaPanel** dengan dukungan HTTPS domain dan auto-restart 24/7.

---

## 1. Prasyarat di aaPanel
Pastikan service berikut sudah terpasang melalui menu **App Store** di aaPanel:
1. **Nginx** (untuk Reverse Proxy & SSL).
2. **Node.js Version Manager** (install **Node.js v20 LTS**).
3. *(Opsional)* **PM2 Manager** — atau gunakan fitur bawaan **Website → Node Project** di aaPanel.

---

## 2. Clone Repository & Install Dependencies
Buka **Terminal** di aaPanel (atau SSH ke VPS), lalu jalankan:

```bash
cd /www/wwwroot
git clone https://github.com/adamadifa/aidabot.git
cd /www/wwwroot/aidabot
npm install --omit=dev
```

---

## 3. Konfigurasi `.env`
Salin template `.env.example` menjadi `.env`:

```bash
cp .env.example .env
nano .env
```

Isi konfigurasi penting berikut:
```env
PORT=3000
CAMPUS_NAME="CV Makmur Permata"
BOT_NAME="Aida (CS Makmur Permata)"

# Provider AI: 'auto' | 'gemini' | 'groq'
AI_PROVIDER=auto
GEMINI_API_KEY=ISI_API_KEY_GEMINI_ANDA
GROQ_API_KEY=ISI_API_KEY_GROQ_ANDA

# Pengaturan WhatsApp
ENABLE_WHATSAPP=true
REPLY_ONLY_PRIVATE_CHAT=true
REQUIRE_START_COMMAND=true

# API Key untuk WA Gateway (samakan dengan WA_GATEWAY_API_KEY di pacificv4)
WA_GATEWAY_API_KEY=BUAT_KEY_RAHASIA_YANG_KUAT
```

---

## 4. Menjalankan Aplikasi & Domain HTTPS di aaPanel

### Cara A: Menggunakan **Node Project** aaPanel (Paling Mudah)
1. Buka menu **Website** → tab **Node Project** → klik **Add Node Project**.
2. Isi pengaturan:
   * **Path:** `/www/wwwroot/aidabot`
   * **Run opt:** `Custom` → isi `node src/index.js` (atau pilih script `start`)
   * **Port:** `3000`
   * **Node Version:** pilih `v20.x`
   * **Domain:** isi subdomain Anda, misalnya `wa.domainanda.com` (pastikan DNS A record sudah mengarah ke IP VPS).
3. Klik **Submit**. aaPanel otomatis menjalankan aplikasi dan membuatkan Reverse Proxy Nginx ke port `3000`.
4. Masuk ke pengaturan project tersebut → tab **SSL** → aktifkan **Let's Encrypt** agar bisa diakses via `https://wa.domainanda.com`.

### Cara B: Menggunakan **PM2 + Reverse Proxy Manual**
1. Jalankan di terminal:
   ```bash
   cd /www/wwwroot/aidabot
   pm2 start src/index.js --name "aida-bot"
   pm2 save
   pm2 startup
   ```
2. Di aaPanel → **Website** → **Add site** (PHP Version: `Static`), masukkan domain `wa.domainanda.com`, aktifkan **SSL (Let's Encrypt)**.
3. Buka pengaturan site → **Reverse Proxy** → **Add Reverse Proxy**:
   * **Target URL:** `http://127.0.0.1:3000`
   * **Sent Domain:** `$host`

---

## 5. Scan QR Code WhatsApp
1. Buka browser ke `https://wa.domainanda.com`.
2. Scan QR Code yang tampil menggunakan WhatsApp di HP (**Perangkat Tertaut → Tautkan Perangkat**).
3. Pastikan status berubah menjadi **CONNECTED**.
4. **Penting:** Pastikan `aidabot` di komputer lokal (Mac) **sudah dimatikan** jika memakai nomor/sesi WA yang sama, agar tidak terjadi konflik sesi (`440`) yang membuat WA sering diskonek.

---

## 6. Hubungkan ke `pacificv4` & `landingpage`
* Di `.env` **`pacificv4`**:
  ```env
  WA_GATEWAY_URL=https://wa.domainanda.com
  WA_GATEWAY_API_KEY=SAMA_DENGAN_DI_ATAS
  ```
* Di `.env` **`landingpage`**:
  ```env
  AIDA_BOT_URL=https://wa.domainanda.com
  ```
Setelah mengubah `.env` di Laravel, jalankan `php artisan config:clear` dan restart `php artisan queue:work` (jika aktif).

---

## 7. Cara Update Kode di VPS
Jika ada pembaruan di GitHub, jalankan di terminal VPS:

```bash
cd /www/wwwroot/aidabot
git pull origin main
npm install --omit=dev
```
Lalu **Restart** project di **Website → Node Project** (atau `pm2 restart aida-bot`).
*(Folder `session/` dan `.env` tidak akan tertimpa karena sudah masuk `.gitignore`.)*
