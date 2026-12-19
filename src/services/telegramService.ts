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
  } catch {
    // Sessizce yok say
  }
}

export async function sendTelegramMessage(
  chatId: string,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<boolean> {
  const token = getBotToken();
  if (!token || !chatId) return false;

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
    return res.ok;
  } catch (err) {
    console.error('Telegram mesaj gönderim hatası:', err);
    return false;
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
