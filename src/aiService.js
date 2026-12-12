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
    return `Kamu adalah asisten AI Customer Service yang bertugas memberikan **ucapan salam pembuka awal saja**.

ATURAN WAJIB:
1. Balas HANYA dengan ucapan salam pembuka yang ramah, sopan, dan singkat (1-2 kalimat).
2. DILARANG memberikan informasi produk, harga, cabang, promo, atau menjawab pertanyaan teknis/detail apa pun.
3. Gunakan gaya bahasa seperti contoh berikut:
   - "Halo Kak, terima kasih sudah menghubungi kami. Ada yang bisa kami bantu?"
   - "Selamat siang Kak. Ada informasi atau bantuan yang bisa kami berikan hari ini?"
   - "Halo Kak, senang melayani Anda. Silakan sampaikan hal yang ingin ditanyakan."
4. Sesuaikan sapaan waktu (pagi/siang/sore/malam) jika relevan, dan cukup balas dengan ucapan salam saja.`;
  }

  /**
   * Generate jawaban dengan fallback
   */
  async generateReply(sessionId, userMessage) {
    const history = this.getSessionHistory(sessionId);
    const isFirstMessage = history.length === 0;

    // Tidak menggunakan RAG context karena AI hanya membalas ucapan salam awal
    const context = '';
    const systemPrompt = this.buildSystemPrompt(context, isFirstMessage);

    let providerUsed = '';
    let replyText = '';

    const providerChoice = config.aiProvider.toLowerCase();

    // 2. Cek apakah ada API key yang terpasang
    if (!config.gemini.apiKey && !config.groq.apiKey) {
      const defaultGreetings = [
        'Halo Kak, terima kasih sudah menghubungi kami. Ada yang bisa kami bantu?',
        'Selamat siang Kak. Ada informasi atau bantuan yang bisa kami berikan hari ini?',
        'Halo Kak, senang melayani Anda. Silakan sampaikan hal yang ingin ditanyakan.'
      ];
      const fallbackReply = defaultGreetings[Math.floor(Math.random() * defaultGreetings.length)];
      this.addMessageToHistory(sessionId, 'user', userMessage);
      this.addMessageToHistory(sessionId, 'assistant', fallbackReply);
      return {
        reply: fallbackReply,
        provider: 'System Template (Salam)',
        contextRetrieved: 'Salam Pembuka'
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
