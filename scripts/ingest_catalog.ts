import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { db } from '../src/db/index.ts';
import { catalogItems } from '../src/db/schema.ts';
import { STOCK_CATEGORIES, type StockCategory } from '../src/lib/types.ts';

async function main() {
  const pdfPath = path.resolve(process.cwd(), 'data', 'katalog.pdf');
  if (!fs.existsSync(pdfPath)) {
    console.log(
      `Katalog dosyası bulunamadı: ${pdfPath}\nLütfen Eliar PDF kataloğunu data/katalog.pdf konumuna koyup komutu tekrar çalıştırın.`,
    );
    process.exit(0);
  }

  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey) {
    console.error('GEMINI_API_KEY ortam değişkeni tanımlı değil.');
    process.exit(1);
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const base64 = fs.readFileSync(pdfPath).toString('base64');
  console.log('data/katalog.pdf taranıyor...');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Bu endüstriyel yedek parça kataloğundaki tüm ürün kodlarını, ürün adlarını, kategorilerini (Mekatronik, Elektronik, Kontrolörler), kısa teknik özelliklerini, sayfa numarasını ve şema referansını JSON dizisi olarak çıkar. Ürün kodlarını büyük harfe çevir.',
    input: [
      { type: 'document', mime_type: 'application/pdf', data: base64 },
      { type: 'text', text: 'Tüm katalog parçalarını yapılandırılmış JSON olarak çıkar.' },
    ],
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            code: { type: 'string' },
            name: { type: 'string' },
            category: { type: 'string', enum: ['Mekatronik', 'Elektronik', 'Kontrolörler'] },
            specs: { type: 'string' },
            pageRef: { type: 'string' },
            schemaRef: { type: 'string' },
          },
          required: ['code', 'name', 'category'],
        },
      },
    },
  });

  const raw = interaction.output_text?.trim();
  if (!raw) {
    console.error('Katalogdan yapılandırılmış çıktı alınamadı.');
    process.exit(1);
  }

  const rows = JSON.parse(raw) as Array<{
    code: string;
    name: string;
    category: string;
    specs?: string;
    pageRef?: string;
    schemaRef?: string;
  }>;

  let count = 0;
  for (const row of rows) {
    const code = String(row.code || '').trim().toUpperCase();
    const name = String(row.name || '').trim();
    if (!code || !name) continue;
    const category = (STOCK_CATEGORIES.includes(row.category as StockCategory)
      ? row.category
      : 'Mekatronik') as StockCategory;

    await db
      .insert(catalogItems)
      .values({
        code,
        name,
        category,
        specs: String(row.specs ?? '').trim(),
        pageRef: String(row.pageRef ?? '').trim(),
        schemaRef: String(row.schemaRef ?? '').trim(),
      })
      .onConflictDoUpdate({
        target: catalogItems.code,
        set: {
          name,
          category,
          specs: String(row.specs ?? '').trim(),
          pageRef: String(row.pageRef ?? '').trim(),
          schemaRef: String(row.schemaRef ?? '').trim(),
        },
      });
    count++;
  }

  console.log(`Katalog taraması tamamlandı. Toplam ${count} parça catalog_items tablosuna işlendi.`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Katalog içe aktarma hatası:', err);
  process.exit(1);
});
