import type { StockItem } from './types.ts';

export interface StockCandidate {
  id: string;
  code: string | null;
  name: string;
  quantity?: number;
  unit?: string;
  isArchived?: boolean;
}

export interface StockMatchResult<T extends StockCandidate> {
  stock: T;
  matchedBy: 'code' | 'name';
  confidence: number;
}

export function normalizeTurkishText(input: string): string {
  return (input || '')
    .toLowerCase()
    .replaceAll('İ', 'i')
    .replaceAll('I', 'i')
    .replaceAll('ı', 'i')
    .replaceAll('ş', 's')
    .replaceAll('ğ', 'g')
    .replaceAll('ü', 'u')
    .replaceAll('ö', 'o')
    .replaceAll('ç', 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizePartCode(input: string): string {
  return (input || '')
    .toLowerCase()
    .replaceAll('İ', 'i')
    .replaceAll('I', 'i')
    .replaceAll('ı', 'i')
    .replaceAll('ş', 's')
    .replaceAll('ğ', 'g')
    .replaceAll('ü', 'u')
    .replaceAll('ö', 'o')
    .replaceAll('ç', 'c')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

function tokenOverlapScore(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter((t) => t.length >= 2));
  const tb = new Set(b.split(' ').filter((t) => t.length >= 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let common = 0;
  for (const t of ta) {
    if (tb.has(t)) {
      common += 1;
      continue;
    }
    for (const u of tb) {
      if (t.length >= 4 && u.length >= 4 && (t.includes(u) || u.includes(t))) {
        common += 0.7;
        break;
      }
    }
  }
  return common / Math.max(ta.size, tb.size);
}

/**
 * Ürün kodu veya ürün adı üzerinden Türkçe karakter duyarsız akıllı stok eşleştirme.
 * Önce tam/normalize kod eşleşmesi, ardından tam/normalize isim ve belirteç benzerliği dener.
 */
export function findBestStockMatchSmart<T extends StockCandidate>(
  candidates: T[],
  rawCode: string,
  rawName: string,
): StockMatchResult<T> | null {
  const active = candidates.filter((s) => !s.isArchived);
  const codeTrim = (rawCode || '').trim().toUpperCase();
  const codeNorm = normalizePartCode(rawCode || '');
  const nameNorm = normalizeTurkishText(rawName || '');

  // 1) Tam veya normalize kod eşleşmesi
  if (codeTrim || codeNorm) {
    for (const s of active) {
      const sCode = (s.code || '').trim().toUpperCase();
      if (codeTrim && sCode && sCode === codeTrim) {
        return { stock: s, matchedBy: 'code', confidence: 1 };
      }
    }
    if (codeNorm.length >= 3) {
      for (const s of active) {
        const sNorm = normalizePartCode(s.code || '');
        if (sNorm && sNorm === codeNorm) {
          return { stock: s, matchedBy: 'code', confidence: 0.96 };
        }
      }
      // Kod alanı isim içine gömülmüş veya isim kodla başlıyor olabilir
      for (const s of active) {
        const sNorm = normalizePartCode(s.code || '');
        if (
          sNorm.length >= 4 &&
          codeNorm.length >= 4 &&
          (sNorm.includes(codeNorm) || codeNorm.includes(sNorm))
        ) {
          return { stock: s, matchedBy: 'code', confidence: 0.85 };
        }
      }
    }
  }

  // 2) Kod aslında ürün adında geçiyorsa eşleştir
  if (nameNorm) {
    const nameCompact = normalizePartCode(rawName);
    for (const s of active) {
      const sCodeNorm = normalizePartCode(s.code || '');
      if (sCodeNorm.length >= 5 && nameCompact.includes(sCodeNorm)) {
        return { stock: s, matchedBy: 'code', confidence: 0.88 };
      }
    }
  }

  // 3) İsim eşleşmesi (tam, kapsayan veya belirteç benzerliği)
  if (nameNorm) {
    let best: StockMatchResult<T> | null = null;
    for (const s of active) {
      const sNameNorm = normalizeTurkishText(s.name);
      if (!sNameNorm) continue;

      let score = 0;
      if (sNameNorm === nameNorm) {
        score = 1;
      } else if (
        (sNameNorm.length >= 4 && nameNorm.includes(sNameNorm)) ||
        (nameNorm.length >= 4 && sNameNorm.includes(nameNorm))
      ) {
        const ratio = Math.min(sNameNorm.length, nameNorm.length) / Math.max(sNameNorm.length, nameNorm.length);
        score = Math.max(0.75, 0.72 + ratio * 0.23);
      } else {
        score = tokenOverlapScore(nameNorm, sNameNorm);
      }

      if (score >= 0.55 && (!best || score > best.confidence)) {
        best = { stock: s, matchedBy: 'name', confidence: score };
      }
    }
    if (best) return best;
  }

  // 4) Son çare: gelen kod değeri ürün adıyla eşleşiyor olabilir
  if (codeNorm.length >= 4) {
    const codeAsName = normalizeTurkishText(rawCode);
    for (const s of active) {
      const sNameNorm = normalizeTurkishText(s.name);
      if (sNameNorm === codeAsName) {
        return { stock: s, matchedBy: 'name', confidence: 0.82 };
      }
    }
  }

  return null;
}

export function findBestStockMatchForUi(
  stocks: StockItem[],
  code: string,
  name: string,
): StockMatchResult<StockItem> | null {
  return findBestStockMatchSmart(stocks, code, name);
}
