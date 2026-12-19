export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMAGE_DIMENSION = 1200;

export interface PreparedQuoteFile {
  base64: string;
  mimeType: string;
  fileName: string;
  fileSizeBytes: number;
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });
}

function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

/**
 * Yüklenen görselleri istemcide en fazla 1200px genişlik/yükseklik olacak şekilde
 * JPEG (%82 kalite) olarak sıkıştırır — OCR hızı ve ağ aktarımını katlar.
 * PDF dosyalarında 5 MB üst sınırını zorlar.
 */
export async function prepareQuoteFileForUpload(file: File): Promise<PreparedQuoteFile> {
  const nameLower = file.name.toLowerCase();
  const typeLower = (file.type || '').toLowerCase();

  const isPdf = typeLower === 'application/pdf' || nameLower.endsWith('.pdf');
  const isImage =
    typeLower === 'image/png' ||
    typeLower === 'image/jpeg' ||
    typeLower === 'image/webp' ||
    nameLower.endsWith('.png') ||
    nameLower.endsWith('.jpg') ||
    nameLower.endsWith('.jpeg') ||
    nameLower.endsWith('.webp');
  const isSheet =
    typeLower.includes('spreadsheetml') ||
    typeLower.includes('ms-excel') ||
    typeLower === 'text/csv' ||
    typeLower === 'application/csv' ||
    nameLower.endsWith('.xlsx') ||
    nameLower.endsWith('.xls') ||
    nameLower.endsWith('.csv');

  if (!isPdf && !isImage && !isSheet) {
    throw new Error('Desteklenen formatlar: PDF, PNG, JPG, WEBP veya Excel (.xlsx / .xls / .csv).');
  }

  if (isPdf) {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('PDF dosya boyutu en fazla 5 MB olabilir.');
    }
    const dataUrl = await readAsDataUrl(file);
    return {
      base64: stripDataUrlPrefix(dataUrl),
      mimeType: 'application/pdf',
      fileName: file.name,
      fileSizeBytes: file.size,
    };
  }

  if (isSheet) {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('Excel dosya boyutu en fazla 5 MB olabilir.');
    }
    const dataUrl = await readAsDataUrl(file);
    const mime =
      typeLower ||
      (nameLower.endsWith('.csv')
        ? 'text/csv'
        : nameLower.endsWith('.xls')
          ? 'application/vnd.ms-excel'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return {
      base64: stripDataUrlPrefix(dataUrl),
      mimeType: mime,
      fileName: file.name,
      fileSizeBytes: file.size,
    };
  }

  // Görsel sıkıştırma (max 1200px)
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Görsel decode edilemedi.'));
        el.src = objectUrl;
      });

      const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.width, img.height, 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas bağlamı alınamadı.');
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.82);
      const base64 = stripDataUrlPrefix(compressedDataUrl);
      const approxBytes = Math.floor((base64.length * 3) / 4);

      const cleanName = file.name.replace(/\.(png|webp|jpeg|jpg)$/i, '') + '.jpg';
      return {
        base64,
        mimeType: 'image/jpeg',
        fileName: scale < 1 ? cleanName : file.name,
        fileSizeBytes: approxBytes,
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('Görsel dosyası 5 MB sınırını aşıyor.');
    }
    const dataUrl = await readAsDataUrl(file);
    return {
      base64: stripDataUrlPrefix(dataUrl),
      mimeType: typeLower || 'image/jpeg',
      fileName: file.name,
      fileSizeBytes: file.size,
    };
  }
}
