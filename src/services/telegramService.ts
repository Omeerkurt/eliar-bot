import { db } from '../db/index.ts';
import { notifications } from '../db/schema.ts';

function getBotToken(): string | null {
  const token = process.env['TELEGRAM_BOT_TOKEN']?.trim();
  return token ? token : null;
}

export function getRecipientChatIds(): {
  omer: string | null;
  kamil: string | null;
  all: string[];
} {
  const omer =
    process.env['OMER_CHAT_ID']?.trim() || process.env['OMER_TELEGRAM_ID']?.trim() || null;
  const kamil =
    process.env['KAMIL_CHAT_ID']?.trim() || process.env['KAMIL_TELEGRAM_ID']?.trim() || null;
  const allowedRaw = process.env['ALLOWED_TELEGRAM_IDS'] ?? '';
  const allowedList = allowedRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const set = new Set<string>();
  if (omer) set.add(omer);
  if (kamil) set.add(kamil);
  if (set.size === 0) {
    for (const id of allowedList) set.add(id);
  }
  return { omer, kamil, all: Array.from(set) };
}

export function getAllowedTelegramIds(): Set<string> {
  const set = new Set<string>();
  const omer = process.env['OMER_CHAT_ID']?.trim() || process.env['OMER_TELEGRAM_ID']?.trim();
  const kamil = process.env['KAMIL_CHAT_ID']?.trim() || process.env['KAMIL_TELEGRAM_ID']?.trim();
  if (omer) set.add(omer);
  if (kamil) set.add(kamil);
  const allowedRaw = process.env['ALLOWED_TELEGRAM_IDS'] ?? '';
  for (const id of allowedRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
    set.add(id);
  }
  return set;
}

export function isAuthorizedTelegramId(telegramId: string): boolean {
  const allowed = getAllowedTelegramIds();
  if (allowed.size === 0) return false;
  return allowed.has(String(telegramId).trim());
}

export function resolveOperatorByTelegramId(telegramId: string): 'Ömer' | 'Kamil' {
  const kamil = process.env['KAMIL_CHAT_ID']?.trim() || process.env['KAMIL_TELEGRAM_ID']?.trim();
  if (kamil && String(telegramId).trim() === kamil) return 'Kamil';
  return 'Ömer';
}

function normalizeHttpsUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim().replace(/\/+$/, '');
  if (!trimmed || !trimmed.startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Mini App URL adresini belirler.
 * GitHub Pages gibi arka ucu olmayan statik adres yerine canlı Render / APP_URL adresini tercih eder.
 */
export function getMiniAppUrl(): string | null {
  const renderUrl = normalizeHttpsUrl(process.env['RENDER_EXTERNAL_URL']);
  const appUrl = normalizeHttpsUrl(process.env['APP_URL']);
  const webAppUrl = normalizeHttpsUrl(process.env['WEBAPP_URL']);

  if (appUrl && !appUrl.includes('github.io')) return appUrl;
  if (renderUrl && !renderUrl.includes('github.io')) return renderUrl;
  if (webAppUrl && !webAppUrl.includes('github.io')) return webAppUrl;
  return renderUrl || appUrl || webAppUrl || null;
}

/**
 * Sabit alt çubuk menüsü (Reply Keyboard).
 * Mini App'i otomatik açmaz; yalnızca kullanıcı "Depo Paneli" butonuna bastığında açılır.
 */
export function getBotMainKeyboard(): Record<string, unknown> {
  const miniAppUrl = getMiniAppUrl();
  const panelButton = miniAppUrl
    ? { text: 'Depo Paneli', web_app: { url: miniAppUrl } }
    : { text: 'Depo Paneli' };

  return {
    keyboard: [
      [panelButton, { text: 'Özet' }],
      [{ text: 'Kritik Stok' }, { text: 'Bekleyenler' }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function getMiniAppInlineMarkup(
  label = 'Depo Panelini Aç',
  viewPath?: string,
): Record<string, unknown> | undefined {
  const baseUrl = getMiniAppUrl();
  if (!baseUrl) return undefined;
  let url = baseUrl;
  if (viewPath) {
    const cleanPath = viewPath.startsWith('/') ? viewPath : `/${viewPath}`;
    url = `${baseUrl}${cleanPath}`;
  }
  return {
    inline_keyboard: [[{ text: label, web_app: { url } }]],
  };
}

export async function syncTelegramBotUi(): Promise<void> {
  const token = getBotToken();
  if (!token) {
    console.warn('Telegram UI senkronizasyonu atlandı: TELEGRAM_BOT_TOKEN tanımlı değil.');
    return;
  }

  try {
    const cmdRes = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commands: [
          { command: 'start', description: 'Karşılama ve alt çubuk menü' },
          { command: 'menu', description: 'Alt menüyü göster' },
          { command: 'ozet', description: 'Canlı depo ve teklif özeti' },
          { command: 'stok', description: 'Stokları ve kritik listeyi gör' },
          { command: 'stokekle', description: 'Yeni stok ekleme ekranını aç' },
          { command: 'teklif', description: 'Teklif yükleme/inceleme ekranı' },
          { command: 'bekleyenler', description: 'Bekleyen teklifleri gör' },
          { command: 'arsiv', description: 'Sonuçlanmış teklif arşivi' },
          { command: 'satislar', description: 'Son satış kayıtları' },
          { command: 'katalog', description: 'Katalogda parça ara' },
          { command: 'gecmis', description: 'Tesise satılan parçalar' },
          { command: 'ref', description: 'Referans numarasına göre ara' },
          { command: 'ekle', description: 'Stoka adet ekle' },
          { command: 'dus', description: 'Stoktan düş / satış kaydet' },
          { command: 'duzenle', description: 'Stok adedini doğrudan düzelt' },
        ],
      }),
    });
    if (!cmdRes.ok) {
      const body = await cmdRes.text().catch(() => '');
      console.warn('Telegram setMyCommands başarısız:', cmdRes.status, body);
    } else {
      console.log('Telegram bot komutları güncellendi.');
    }
  } catch (err) {
    console.error('Telegram komut listesi güncellenemedi:', err);
  }

  const miniAppUrl = getMiniAppUrl();
  if (miniAppUrl) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          menu_button: {
            type: 'web_app',
            text: 'Depo Paneli',
            web_app: { url: miniAppUrl },
          },
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        console.warn('Telegram Menü Butonu ayarlanamadı:', res.status, body);
      } else {
        console.log(`Telegram Mini App menü butonu ayarlandı: ${miniAppUrl}`);
      }
    } catch (err) {
      console.error('Telegram menü butonu güncellenemedi:', err);
    }
  } else {
    console.warn('Uyarı: Geçerli HTTPS APP_URL / WEBAPP_URL / RENDER_EXTERNAL_URL bulunamadı; web_app menü butonu ayarlanmadı.');
  }
}

export async function answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
  const token = getBotToken();
  if (!token || !callbackQueryId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        ...(text ? { text, show_alert: false } : {}),
      }),
    });
  } catch (err) {
    console.error('answerCallbackQuery hatası:', err);
  }
}

export async function sendTelegramMessage(
  chatId: string,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<boolean> {
  const token = getBotToken();
  if (!token || !chatId) {
    console.warn(`Telegram mesaj gönderilemedi (token veya chatId eksik): chat_id=${chatId}`);
    return false;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(`Telegram sendMessage başarısız (chat_id=${chatId}, status=${res.status}):`, errBody);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`Telegram mesaj gönderim hatası (chat_id=${chatId}):`, err);
    return false;
  }
}

export async function editTelegramMessageText(
  chatId: string,
  messageId: number | undefined,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<boolean> {
  const token = getBotToken();
  if (!token || !chatId) return false;
  if (!messageId) {
    return sendTelegramMessage(chatId, text, replyMarkup);
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        text,
        disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    });
    if (res.ok) return true;
    const errBody = await res.text().catch(() => '');
    if (errBody.includes('message is not modified')) return true;
    return sendTelegramMessage(chatId, text, replyMarkup);
  } catch (err) {
    console.error('Telegram mesaj düzenleme hatası:', err);
    return sendTelegramMessage(chatId, text, replyMarkup);
  }
}

export async function downloadTelegramFile(
  fileId: string,
): Promise<{ base64: string; filePath: string } | null> {
  const token = getBotToken();
  if (!token || !fileId) return null;
  try {
    const infoRes = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
    );
    if (!infoRes.ok) return null;
    const info = (await infoRes.json()) as {
      ok?: boolean;
      result?: { file_path?: string; file_size?: number };
    };
    const filePath = info.result?.file_path;
    if (!info.ok || !filePath) return null;
    if (info.result?.file_size && info.result.file_size > 15 * 1024 * 1024) {
      throw new Error('Dosya boyutu 15 MB sınırını aşıyor.');
    }
    const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
    if (!fileRes.ok) return null;
    const arrayBuffer = await fileRes.arrayBuffer();
    return {
      base64: Buffer.from(arrayBuffer).toString('base64'),
      filePath,
    };
  } catch (err) {
    console.error('Telegram dosya indirme hatası:', err);
    return null;
  }
}

export async function sendTelegramDocument(
  chatId: string,
  base64Data: string,
  fileName: string,
  mimeType: string,
  caption?: string,
): Promise<boolean> {
  const token = getBotToken();
  if (!token || !chatId) return false;

  try {
    const buffer = Buffer.from(base64Data, 'base64');
    const form = new FormData();
    form.append('chat_id', chatId);
    if (caption) form.append('caption', caption);
    form.append(
      'document',
      new Blob([buffer], { type: mimeType }),
      fileName || 'teklif.pdf',
    );
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
    });
    return res.ok;
  } catch (err) {
    console.error('Telegram belge gönderim hatası:', err);
    return false;
  }
}

export async function dispatchNotification(params: {
  eventType: 'SALE' | 'DEDUCT' | 'TASK' | 'QUOTE' | 'REMINDER' | 'REPORT';
  title: string;
  body: string;
  target?: 'BOTH' | 'OMER' | 'KAMIL';
  replyMarkup?: Record<string, unknown>;
}): Promise<boolean> {
  const { omer, kamil, all } = getRecipientChatIds();
  const target = params.target ?? 'BOTH';
  let chatIds: string[] = [];
  let recipientsLabel = 'Ömer, Kamil';

  if (target === 'OMER') {
    chatIds = omer ? [omer] : all;
    recipientsLabel = 'Ömer';
  } else if (target === 'KAMIL') {
    chatIds = kamil ? [kamil] : all;
    recipientsLabel = 'Kamil';
  } else {
    chatIds = all;
    recipientsLabel = 'Ömer, Kamil';
  }

  let delivered = false;
  if (getBotToken() && chatIds.length > 0) {
    const message = `${params.title}\n${params.body}`;
    const results = await Promise.all(
      chatIds.map((id) => sendTelegramMessage(id, message, params.replyMarkup)),
    );
    delivered = results.some(Boolean);
  }

  try {
    await db.insert(notifications).values({
      eventType: params.eventType,
      title: params.title,
      body: params.body,
      recipients: recipientsLabel,
      deliveredTelegram: delivered,
    });
  } catch (err) {
    console.error('Bildirim kaydı yazılamadı:', err);
  }

  return delivered;
}
