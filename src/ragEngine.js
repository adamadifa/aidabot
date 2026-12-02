import { loadDocuments } from './documentLoader.js';

class RAGEngine {
  constructor() {
    this.chunks = [];
    this.isLoaded = false;
  }

  async initialize() {
    this.chunks = await loadDocuments();
    this.isLoaded = true;
    console.log(`[RAGEngine] Siap melayani pencarian dari ${this.chunks.length} potongan knowledge.`);
  }

  async reload() {
    await this.initialize();
    return this.chunks.length;
  }

  /**
   * Normalisasi dan ekstraksi kata dasar (Indonesian stemming sederhana)
   */
  stemToken(token) {
    if (!token) return '';
    let w = token.toLowerCase();

    // Hapus imbuhan akhiran umum (-nya, -kan, -an, -i, -lah, -kah)
    w = w.replace(/(nya|kan|an|i|lah|kah)$/, '');

    // Hapus imbuhan awalan umum
    w = w.replace(/^(pemberi|pembelajar|pembina|pengembang|pendidik|pendaftar|persyarat|pembiaya|pelayan)/, (match) => {
      if (match.includes('daftar')) return 'daftar';
      if (match.includes('syarat')) return 'syarat';
      if (match.includes('biaya')) return 'biaya';
      return '';
    });

    w = w.replace(/^(meng|meny|men|mem|me|peng|peny|pen|pem|pe|ber|ter|di|ke|se)/, '');
    return w.length > 2 ? w : token;
  }

  /**
   * Tokenizer & normalisasi teks untuk pencarian
   */
  tokenize(text) {
    if (!text) return [];
    const rawTokens = text
      .toLowerCase()
      .replace(/[^\w\s0-9]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 1 && !STOPWORDS.has(w));

    const tokens = new Set();
    for (const t of rawTokens) {
      tokens.add(t);
      const stemmed = this.stemToken(t);
      if (stemmed && stemmed.length > 2) {
        tokens.add(stemmed);
      }
    }
    return Array.from(tokens);
  }

  /**
   * Deteksi unit pendidikan dari sebuah teks.
   * Hanya mengembalikan unit jika terdeteksi secara spesifik/tidak ambigu.
   */
  detectUnit(text) {
    if (!text) return null;
    const lower = text.toLowerCase();
    const matched = [];

    if (/\b(sdit|sekolah dasar)\b/.test(lower) || /\bsd\b/.test(lower)) matched.push('sdit');
    if (/\b(tk|calisa|rabbani|paud|taman kanak)\b/.test(lower)) matched.push('tk');
    if (/\b(asrama|boarding|mukim|syahriah|musyrif|jenguk)\b/.test(lower)) matched.push('asrama');
    if (/\b(mts|tsanawiyyah)\b/.test(lower)) matched.push('mts');
    if (/\b(ma|muallimin|aliyah)\b/.test(lower)) matched.push('ma');
    if (/\b(mdu|diniyah|mdta)\b/.test(lower)) matched.push('mdu');

    // Jika tepat 1 unit yang cocok, berarti spesifik
    if (matched.length === 1) return matched[0];
    return null;
  }

  /**
   * Menentukan unit aktif dari pertanyaan terkini atau menelusuri riwayat percakapan
   * dari pesan TERBARU mundur ke pesan terlama.
   */
  detectActiveUnit(query, conversationHistory = []) {
    // 1. Prioritaskan jika user menyebut unit langsung di pertanyaan sekarang
    const queryUnit = this.detectUnit(query);
    if (queryUnit) return queryUnit;

    // 2. Jika tidak ada di pertanyaan sekarang, cari mundur dari pesan paling baru
    for (let i = conversationHistory.length - 1; i >= 0; i--) {
      const msg = conversationHistory[i];
      if (!msg || !msg.text) continue;
      const unit = this.detectUnit(msg.text);
      if (unit) {
        return unit; // Mengambil konteks unit dari topik obrolan terakhir!
      }
    }

    return null;
  }

  /**
   * Mencari potongan dokumen yang paling relevan dengan pertanyaan
   */
  search(query, conversationHistory = [], topK = 9) {
    if (!this.chunks.length) return [];

    // Deteksi unit aktif dari query atau riwayat (terbaru ke terlama)
    const activeUnit = this.detectActiveUnit(query, conversationHistory);

    const historyText = conversationHistory
      .slice(-4)
      .map(m => m.text)
      .join(' ');

    const queryTokens = this.tokenize(query);
    const combinedTokens = this.tokenize(`${query} ${historyText}`);

    const scoredChunks = this.chunks.map(chunk => {
      let score = 0;
      const fullTextLower = chunk.fullText.toLowerCase();
      const sectionLower = chunk.section.toLowerCase();
      const fileLower = chunk.filename.toLowerCase();

      // 1. UNIT TARGETING & ISOLATION
      // Jika user sedang bertanya tentang SDIT, prioritaskan seluruh data SDIT dan singkirkan unit lain
      if (activeUnit) {
        const isSditFile = fileLower.includes('03_sdit');
        const isTkFile = fileLower.includes('02_tk');
        const isAsramaFile = fileLower.includes('05_asrama');
        const isMtsMaFile = fileLower.includes('04_mts');
        const isMduFile = fileLower.includes('06_madrasah');

        if (activeUnit === 'sdit') {
          if (isSditFile) score += 500;
          else if (isTkFile || isAsramaFile || isMtsMaFile || isMduFile) score -= 1000;
        } else if (activeUnit === 'tk') {
          if (isTkFile) score += 500;
          else if (isSditFile || isAsramaFile || isMtsMaFile || isMduFile) score -= 1000;
        } else if (activeUnit === 'asrama') {
          if (isAsramaFile) score += 500;
          else if (isTkFile || isSditFile || isMduFile) score -= 1000;
        } else if (activeUnit === 'mts' || activeUnit === 'ma') {
          if (isMtsMaFile) score += 500;
          else if (isTkFile || isSditFile || isMduFile) score -= 1000;
        } else if (activeUnit === 'mdu') {
          if (isMduFile) score += 500;
          else if (isTkFile || isSditFile || isAsramaFile || isMtsMaFile) score -= 1000;
        }
      }

      // 2. Keyword Matching di Judul Section & Isi Konten (prioritas tinggi untuk query terbaru)
      for (const token of queryTokens) {
        if (sectionLower.includes(token)) score += 50;
        if (fullTextLower.includes(token)) score += 40;
      }

      // 3. Keyword Matching dari Konteks Riwayat
      for (const token of combinedTokens) {
        if (sectionLower.includes(token)) score += 5;
        if (fullTextLower.includes(token)) score += 2;
      }

      // 4. Sedikit prioritas pada profil umum jika ada kecocokan kata
      if (score > 0 && fileLower.includes('01_profil_perusahaan')) {
        score += 5;
      }

      return {
        ...chunk,
        score
      };
    });

    // Urutkan berdasarkan skor tertinggi
    scoredChunks.sort((a, b) => b.score - a.score);

    // Ambil top-K
    return scoredChunks.slice(0, topK);
  }

  /**
   * Format context dokumen menjadi string untuk prompt LLM
   */
  buildContextString(query, conversationHistory = [], topK = 12) {
    // Jika total chunk masih ringkas (<= 25), sertakan semua chunk yang sudah diurutkan relevansinya
    // agar AI tidak pernah kehilangan konteks cabang, kota, atau produk akibat perbedaan sinonim.
    const effectiveLimit = this.chunks.length <= 25 ? this.chunks.length : topK;
    const relevantChunks = this.search(query, conversationHistory, effectiveLimit);
    if (!relevantChunks.length) return 'Tidak ada data spesifik yang ditemukan.';

    return relevantChunks
      .map((c, i) => `[INFORMASI ${i + 1} - ${c.section} (${c.filename})]:\n${c.content}`)
      .join('\n\n---\n\n');
  }
}

// Stopwords umum bahasa Indonesia
const STOPWORDS = new Set([
  'yang', 'untuk', 'pada', 'ke', 'para', 'namun', 'menurut', 'antara', 'dia', 'dua',
  'ia', 'seperti', 'jika', 'sehingga', 'kembali', 'dan', 'ini', 'karena', 'oleh',
  'saat', 'harus', 'sementara', 'setelah', 'belum', 'kami', 'sekitar', 'bagi',
  'serta', 'di', 'dari', 'telah', 'sebagai', 'masih', 'hal', 'ketika', 'adalah',
  'itu', 'dalam', 'bisa', 'akan', 'ada', 'mereka', 'sudah', 'saya', 'tahu', 'apakah',
  'bagaimana', 'apa', 'kenapa', 'mengapa', 'kapan', 'siapa', 'dimana', 'berapa', 'dong',
  'sih', 'aja', 'ya', 'kan', 'deh', 'nih', 'tuh', 'nya', 'aia'
]);

export const ragEngine = new RAGEngine();
