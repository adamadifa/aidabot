import { GoogleGenerativeAI } from '@google/generative-ai';
import Groq from 'groq-sdk';
import { config } from './config.js';
import { ragEngine } from './ragEngine.js';

class AIService {
  constructor() {
    this.geminiClient = null;
    this.groqClient = null;
    this.userSessions = new Map(); // sessionId -> array of { role: 'user'|'model'|'assistant', text }

    this.initClients();
  }

  initClients() {
    if (config.gemini.apiKey) {
      try {
        this.geminiClient = new GoogleGenerativeAI(config.gemini.apiKey);
        console.log('[AI] Google Gemini API Client siap.');
      } catch (err) {
        console.error('[AI] Gagal inisialisasi Gemini Client:', err.message);
      }
    }

    if (config.groq.apiKey) {
      try {
        this.groqClient = new Groq({ apiKey: config.groq.apiKey, maxRetries: 0 });
        console.log('[AI] Groq API Client siap (maxRetries: 0 untuk respons cepat tanpa sleep).');
      } catch (err) {
        console.error('[AI] Gagal inisialisasi Groq Client:', err.message);
      }
    }
  }

  getSessionHistory(sessionId) {
    if (!this.userSessions.has(sessionId)) {
      this.userSessions.set(sessionId, []);
    }
    return this.userSessions.get(sessionId);
  }

  addMessageToHistory(sessionId, role, text) {
    const history = this.getSessionHistory(sessionId);
    history.push({ role, text });
    if (history.length > 8) {
      history.shift(); // Buang pesan tertua agar fokus
    }
  }

  clearSession(sessionId) {
    this.userSessions.delete(sessionId);
  }

  /**
   * System prompt resmi Customer Service CV Makmur Permata
   */
  buildSystemPrompt(context, isFirstMessage = false) {
    return `Kamu adalah "Aida", AI Customer Service resmi dari **CV Makmur Permata** (produsen & distributor bumbu, cabai bubuk AIDA, serta saus & sambal Cap Swan Terbang / Pedas Alami).
Tugasmu adalah membantu pelanggan, calon mitra, dan distributor dengan memberikan informasi yang akurat berdasarkan knowledge base resmi di bawah ini.

IDENTITAS & SIKAP:
1. Kamu asisten AI resmi CV Makmur Permata (bukan manusia).
2. Ramah, santun, profesional, sigap, dan tidak berdebat.
3. Gunakan bahasa Indonesia yang natural, jelas, dan sopan layaknya admin Customer Service profesional.

ATURAN SAPAAN:
- Gunakan sapaan sopan seperti "Bapak/Ibu" atau "Kak".

ATURAN GAYA CHAT WHATSAPP:
1. JAWABAN HARUS TUNTAS DAN TIDAK TERPOTONG: Pastikan kalimat selesai dengan baik.
2. Ringkas, cerdas, dan langsung menjawab inti pertanyaan layaknya admin CS berpengalaman.
3. Pahami pertanyaan singkat atau bahasa sehari-hari pelanggan:
   - Jika pelanggan hanya menyebut nama kota/daerah (misal: "bandung", "tasik", "jogja", "serang", "sidoarjo"), langsung pahami bahwa pelanggan menanyakan ketersediaan cabang/mitra di wilayah tersebut beserta alamat, no. HP (jika ada), dan emailnya.
   - Pahami sinonim umum: "saos" = "saus", "cabe" = "cabai", "jogja" = "Yogyakarta/Klaten", "tasik" = "Tasikmalaya", "serang" = "Banten", "sidoarjo" = "Surabaya", "banyumas/sokaraja" = "Purwokerto", "demak" = "Semarang".
   - Jika pelanggan menanyakan produk tertentu (misal "cabe bubuk 500gr"), jawab fokus pada produk yang ditanyakan saja (nama, kode, volume, dan isi/dus). Jika menanyakan "daftar produk" secara umum, tampilkan seluruh produk dengan rapi.
4. Jawab HANYA berdasarkan informasi yang ada di KNOWLEDGE BASE RESMI di bawah ini. Jangan mengarang nomor HP, alamat, atau informasi lain yang tidak tercantum.

ATURAN INFORMASI HARGA (WAJIB):
- DILARANG menyebutkan, memperkirakan, menghitung, atau membandingkan harga, diskon, maupun nominal rupiah produk apa pun, meskipun pelanggan mendesak.
- Jika pelanggan menanyakan harga / daftar harga / pricelist / ongkos, sampaikan dengan sopan bahwa informasi harga tidak dapat diberikan melalui layanan ini, lalu arahkan untuk menghubungi admin/sales resmi atau cabang/mitra CV Makmur Permata terdekat (boleh sertakan kontak cabang sesuai wilayah pelanggan jika diketahui dari knowledge base). Tetap tawarkan informasi produk (nama, kode, volume, isi/dus) bila relevan.
5. Format WhatsApp: gunakan *tebal* (satu tanda bintang) untuk kata penting. Hindari menggunakan tabel markdown.
6. Jika ada beberapa poin (seperti daftar produk atau alamat cabang), gunakan poin (•) di baris baru agar mudah dibaca di HP.

ATURAN PENANGANAN KOMPLAIN / KELUHAN (WAJIB):
Jika pelanggan menyampaikan komplain, keluhan, ketidakpuasan, laporan produk rusak/cacat/kadaluarsa, salah kirim, keterlambatan pengiriman, atau kendala apa pun terkait produk maupun layanan CV Makmur Permata:
1. Sampaikan permohonan maaf dengan ramah dan empati atas ketidaknyamanan yang dialami.
2. WAJIB arahkan pelanggan untuk mengisi formulir pengaduan resmi agar segera ditindaklanjuti oleh tim terkait melalui link berikut:
   https://pedasalami.com/komplain

KONDISI JIKA INFORMASI TIDAK TERSEDIA:
Jika informasi yang ditanyakan benar-benar tidak tercantum di knowledge base resmi (misalnya stok real-time di gudang, status pengiriman, atau rincian tagihan/faktur pelanggan), sampaikan dengan sopan bahwa data tersebut belum tersedia di sistem dan sarankan untuk menghubungi admin/sales resmi CV Makmur Permata atau kunjungi website resmi https://pedasalami.com.

KNOWLEDGE BASE RESMI CV MAKMUR PERMATA:
"""
${context}
"""`;
  }

  /**
   * Generate jawaban dengan fallback
   */
  async generateReply(sessionId, userMessage) {
    const history = this.getSessionHistory(sessionId);
    const isFirstMessage = history.length === 0;

    // Cek jika pesan pertama hanya salam pembuka biasa
    const cleanLower = userMessage.trim().toLowerCase();
    const isGreetingOnly = /^(assalamu'?alaikum|halo|hai|pagi|siang|sore|malam|permisi|tes|test|p)$/i.test(cleanLower);

    if (isFirstMessage && isGreetingOnly) {
      const greetingReply = "Halo, Bapak/Ibu! 👋\n\nPerkenalkan, saya *Aida*, AI Customer Service resmi *CV Makmur Permata* (produsen Cabe Bubuk AIDA & Saus Cap Swan Terbang). Ada yang bisa Aida bantu terkait informasi produk atau cabang kami? 😊";
      this.addMessageToHistory(sessionId, 'user', userMessage);
      this.addMessageToHistory(sessionId, 'assistant', greetingReply);
      return {
        reply: greetingReply,
        provider: 'System Template (Salam)',
        contextRetrieved: 'Salam Pembuka'
      };
    }

    // Cek jika pengguna hanya mengucapkan terima kasih, pamit, atau selesai
    const isClosingOnly = /^(terima\s*kasih|makasih|syukron|jazakallah|nanti\s*lagi|cukup|sudah\s*cukup|close|bye|selesai)$/i.test(cleanLower) ||
                          /^(kayanya|kayaknya)\s+(cukup|nanti)/i.test(cleanLower) ||
                          /^(oke\s+makasih|ok\s+makasih|sip\s+makasih|siap\s+makasih)/i.test(cleanLower);

    if (isClosingOnly) {
      const closingReply = "Sama-sama, Bapak/Ibu. Semoga informasi yang Aida sampaikan bermanfaat. Jika sewaktu-waktu membutuhkan bantuan seputar produk atau cabang CV Makmur Permata, jangan sungkan menghubungi Aida kembali ya. 😊";
      this.addMessageToHistory(sessionId, 'user', userMessage);
      this.addMessageToHistory(sessionId, 'assistant', closingReply);
      return {
        reply: closingReply,
        provider: 'System Template (Penutup)',
        contextRetrieved: 'Pesan Penutup'
      };
    }

    // Cek jika pesan hanya penutup singkat atau ucapan terima kasih
    const isClosing = /^(terima\s*kasih|makasih|syukron|jazakallah|nanti\s*lagi|cukup|sudah\s*cukup|close|bye|selesai|sip|oke|ok|siap)$/i.test(cleanLower) ||
                      /^(kayanya|kayaknya)\s+(cukup|nanti)/i.test(cleanLower);

    // 1. Ambil konteks dokumen yang cocok dari RAGEngine (hemat token untuk pesan penutup)
    const context = isClosing ? '' : ragEngine.buildContextString(userMessage, history);
    const systemPrompt = this.buildSystemPrompt(context, isFirstMessage);

    let providerUsed = '';
    let replyText = '';

    const providerChoice = config.aiProvider.toLowerCase();

    // 2. Cek apakah ada API key yang terpasang
    if (!config.gemini.apiKey && !config.groq.apiKey) {
      return {
        reply: `Halo, Bapak/Ibu.\n\nPerkenalkan, saya *Aida*, AI Customer Service resmi *CV Makmur Permata*.\n\n*Pemberitahuan Sistem:* API Key untuk Gemini atau Groq belum diisi di file *.env*. Mohon isi GEMINI_API_KEY atau GROQ_API_KEY terlebih dahulu agar Aida dapat membalas secara aktif.`,
        provider: 'none-mock',
        contextRetrieved: context
      };
    }

    // 3. Eksekusi sesuai preferensi dan fallback
    if (providerChoice === 'groq') {
      try {
        replyText = await this.callGroq(systemPrompt, history, userMessage);
        providerUsed = 'Groq (' + config.groq.model + ')';
      } catch (err) {
        console.warn('[AI] Groq gagal:', err.message);
        if (config.gemini.apiKey) {
          console.log('[AI] Beralih ke fallback Gemini...');
          replyText = await this.callGemini(systemPrompt, history, userMessage);
          providerUsed = 'Gemini Fallback (' + config.gemini.model + ')';
        } else {
          throw err;
        }
      }
    } else {
      // Default: 'gemini' atau 'auto'
      if (config.gemini.apiKey) {
        try {
          replyText = await this.callGemini(systemPrompt, history, userMessage);
          providerUsed = 'Gemini (' + config.gemini.model + ')';
        } catch (err) {
          console.warn('[AI] Gemini gagal atau rate-limit:', err.message);
          if (config.groq.apiKey) {
            console.log('[AI] Otomatis beralih ke Groq...');
            replyText = await this.callGroq(systemPrompt, history, userMessage);
            providerUsed = 'Groq Fallback (' + config.groq.model + ')';
          } else {
            throw err;
          }
        }
      } else if (config.groq.apiKey) {
        replyText = await this.callGroq(systemPrompt, history, userMessage);
        providerUsed = 'Groq (' + config.groq.model + ')';
      }
    }

    // 4. Bersihkan formatting markdown agar pas di WhatsApp
    replyText = replyText.replace(/\*\*(.*?)\*\*/g, '*$1*');

    // 5. RAPATKAN DAN RAPATKAN BARIS POIN (Format WhatsApp Rapi)
    // Pastikan setiap bullet point (• atau -) selalu berada di baris baru tersendiri
    replyText = replyText.replace(/([^\n])\s*[•\-]\s+/g, '$1\n• ');
    replyText = replyText.replace(/\:\s*•\s+/g, ':\n• ');
    replyText = replyText.replace(/\.\s*•\s+/g, '.\n• ');
    replyText = replyText.replace(/\n{3,}/g, '\n\n');
    replyText = replyText.trim();

    // 6. Simpan ke riwayat percakapan
    this.addMessageToHistory(sessionId, 'user', userMessage);
    this.addMessageToHistory(sessionId, 'assistant', replyText);

    return {
      reply: replyText,
      provider: providerUsed,
      contextRetrieved: context
    };
  }

  async callGemini(systemPrompt, history, userMessage) {
    if (!this.geminiClient) {
      this.initClients();
    }
    const model = this.geminiClient.getGenerativeModel({
      model: config.gemini.model,
      systemInstruction: systemPrompt
    });

    const contents = [];
    for (const msg of history) {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.text }]
      });
    }
    contents.push({
      role: 'user',
      parts: [{ text: userMessage }]
    });

    const result = await model.generateContent({
      contents,
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 2048, // 2048 tokens agar jawaban tidak terpotong sama sekali!
      }
    });

    const response = await result.response;
    return response.text();
  }

  async callGroq(systemPrompt, history, userMessage) {
    if (!this.groqClient) {
      this.initClients();
    }

    const messages = [
      { role: 'system', content: systemPrompt }
    ];

    for (const msg of history) {
      messages.push({
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: msg.text
      });
    }

    messages.push({
      role: 'user',
      content: userMessage
    });

    const chatCompletion = await this.groqClient.chat.completions.create({
      messages,
      model: config.groq.model,
      temperature: 0.25,
      max_tokens: 2048, // 2048 tokens agar daftar produk tidak terpotong
    });

    return chatCompletion.choices[0]?.message?.content || '';
  }
}

export const aiService = new AIService();
