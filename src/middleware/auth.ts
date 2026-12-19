import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { getAllowedTelegramIds } from '../services/telegramService.ts';
import type { AuthUser, OperatorName } from '../lib/types.ts';

export interface AuthRequest extends Request {
  authUser?: AuthUser;
}

export function isDevBypassEnabled(): boolean {
  return process.env['NODE_ENV'] !== 'production' && process.env['DEV_AUTH_BYPASS'] === 'true';
}

function pickOperatorName(raw: string | undefined, fallback: OperatorName = 'Ömer'): OperatorName {
  if (raw === 'Kamil') return 'Kamil';
  if (raw === 'Ömer') return 'Ömer';
  if (raw && raw.toLowerCase().includes('kamil')) return 'Kamil';
  if (raw && (raw.toLowerCase().includes('ömer') || raw.toLowerCase().includes('omer'))) return 'Ömer';
  return fallback;
}

/**
 * Telegram Mini App ham initData imzasını HMAC-SHA256 ile doğrular.
 */
export function verifyTelegramInitData(initData: string): {
  valid: boolean;
  reason?: string;
  user?: { id: string; firstName: string; username?: string };
} {
  const botToken = process.env['TELEGRAM_BOT_TOKEN']?.trim();
  if (!botToken) {
    return { valid: false, reason: 'Sunucuda TELEGRAM_BOT_TOKEN yapılandırılmamış.' };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
    return { valid: false, reason: 'Telegram imza verisi eksik veya geçersiz.' };
  }

  const authDateRaw = params.get('auth_date');
  const authDate = authDateRaw ? Number(authDateRaw) : 0;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDate || Number.isNaN(authDate) || nowSec - authDate > 86400 || authDate - nowSec > 300) {
    return { valid: false, reason: 'Telegram oturum süresi dolmuş. Lütfen uygulamayı yeniden açın.' };
  }

  const dataCheckArr: string[] = [];
  params.forEach((value, key) => {
    if (key !== 'hash') {
      dataCheckArr.push(`${key}=${value}`);
    }
  });
  dataCheckArr.sort((a, b) => a.localeCompare(b));
  const dataCheckString = dataCheckArr.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const a = Buffer.from(computedHash, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Telegram imza doğrulaması başarısız.' };
  }

  const userJson = params.get('user');
  if (!userJson) {
    return { valid: false, reason: 'Telegram kullanıcı bilgisi bulunamadı.' };
  }

  try {
    const parsed = JSON.parse(userJson) as { id?: number | string; first_name?: string; username?: string };
    const tgId = String(parsed.id ?? '').trim();
    if (!tgId) {
      return { valid: false, reason: 'Telegram kullanıcı ID geçersiz.' };
    }
    const allowed = getAllowedTelegramIds();
    if (allowed.size === 0) {
      console.warn('Telegram Mini App reddedildi: Sunucuda yetkili ID tanımlı değil (ALLOWED_TELEGRAM_IDS / OMER_CHAT_ID / KAMIL_CHAT_ID).');
      return {
        valid: false,
        reason: 'Sunucuda yetkili Telegram ID listesi tanımlı değil (ALLOWED_TELEGRAM_IDS / OMER_CHAT_ID / KAMIL_CHAT_ID).',
      };
    }
    if (!allowed.has(tgId)) {
      console.warn(`Telegram Mini App reddedildi: Kullanıcı ID (${tgId}) yetkili listede değil.`);
      return {
        valid: false,
        reason: `Bu Telegram hesabının (${tgId}) depo erişim yetkisi yok. Yöneticiden bu ID'yi eklemesini isteyin.`,
      };
    }
    return {
      valid: true,
      user: {
        id: tgId,
        firstName: parsed.first_name || parsed.username || `Kullanıcı ${tgId}`,
        username: parsed.username,
      },
    };
  } catch {
    return { valid: false, reason: 'Telegram kullanıcı verisi okunamadı.' };
  }
}

async function upsertUserRecord(
  uid: string,
  email: string,
  displayName: string,
  preferredOperator?: OperatorName,
): Promise<OperatorName> {
  const op = preferredOperator ?? pickOperatorName(displayName, 'Ömer');
  try {
    const rows = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName,
        operatorName: op,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName,
          updatedAt: new Date(),
        },
      })
      .returning({ operatorName: users.operatorName });
    return pickOperatorName(rows[0]?.operatorName, op);
  } catch (err) {
    console.error('Kullanıcı kaydı güncellenemedi:', err);
    return op;
  }
}

export async function resolveAuthUser(req: Request): Promise<{
  user: AuthUser | null;
  error?: string;
}> {
  const requestedOp = req.header('x-operator-name');
  const tgInitData = req.header('x-telegram-init-data')?.trim();

  // 1) Telegram Mini App HMAC-SHA256 verification (kimlik doğrudan Telegram ID'sinden kilitlenir)
  if (tgInitData) {
    const verified = verifyTelegramInitData(tgInitData);
    if (!verified.valid || !verified.user) {
      return { user: null, error: verified.reason || 'Yetkisiz Telegram erişimi.' };
    }
    const kamilId =
      process.env['KAMIL_CHAT_ID']?.trim() || process.env['KAMIL_TELEGRAM_ID']?.trim();
    const omerId =
      process.env['OMER_CHAT_ID']?.trim() || process.env['OMER_TELEGRAM_ID']?.trim();
    const resolvedOp: OperatorName =
      kamilId && verified.user.id === kamilId
        ? 'Kamil'
        : omerId && verified.user.id === omerId
          ? 'Ömer'
          : pickOperatorName(verified.user.firstName, 'Ömer');
    const uid = `tg:${verified.user.id}`;
    await upsertUserRecord(
      uid,
      verified.user.username ? `${verified.user.username}@telegram` : `${verified.user.id}@telegram`,
      verified.user.firstName,
      resolvedOp,
    );
    return {
      user: {
        uid,
        email: '',
        displayName: verified.user.firstName,
        operatorName: resolvedOp,
        authMode: 'telegram',
      },
    };
  }

  // 2) Firebase Auth Bearer ID token verification (Google Sign-In)
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return { user: null, error: 'Oturum anahtarı boş.' };
    }
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const email = decoded.email ?? '';
      const displayName = decoded.name || email.split('@')[0] || 'Kullanıcı';
      const resolvedOp = pickOperatorName(displayName, 'Ömer');
      const storedOp = await upsertUserRecord(decoded.uid, email, displayName, resolvedOp);
      return {
        user: {
          uid: decoded.uid,
          email,
          displayName,
          operatorName: storedOp,
          authMode: 'firebase',
        },
      };
    } catch (err) {
      console.error('Firebase token doğrulama hatası:', err);
      return { user: null, error: 'Oturum doğrulanamadı. Lütfen yeniden giriş yapın.' };
    }
  }

  // 3) Development preview bypass (strictly disabled in production)
  if (isDevBypassEnabled()) {
    const op = pickOperatorName(requestedOp, 'Ömer');
    return {
      user: {
        uid: 'dev:local',
        email: 'onizleme@eliar-elips.local',
        displayName: `${op} (Önizleme)`,
        operatorName: op,
        authMode: 'dev',
      },
    };
  }

  return { user: null, error: 'Bu alana erişmek için giriş yapmanız gerekiyor.' };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const { user, error } = await resolveAuthUser(req);
  if (!user) {
    res.status(401).json({ error: error || 'Yetkisiz erişim.' });
    return;
  }
  req.authUser = user;
  next();
};
