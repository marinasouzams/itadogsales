/**
 * Avisos no celular (Web Push) para as Edge Functions.
 * - Chaves VAPID no Vault ('push_vapid'); geradas aqui na 1ª vez (a privada nunca sai do servidor)
 * - Aparelhos em push_subscriptions; os que o navegador descartou (404/410) são apagados
 */
import webpush from 'npm:web-push@3.6.7'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

type SB = SupabaseClient
export interface PushMessage { title: string; body: string; url?: string; tag?: string }
export interface PushResult { sent: number; failed: number; removed: number; devices: number; errors: string[] }

const SUBJECT = 'https://itadogsales.vercel.app'

export const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export async function vapidKeys(sb: SB): Promise<{ publicKey: string; privateKey: string }> {
  const { data } = await sb.rpc('push_vapid')
  if (data?.publicKey && data?.privateKey) return data
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const raw = await crypto.subtle.exportKey('raw', kp.publicKey)
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey)
  await sb.rpc('push_save_vapid', { p_keys: { publicKey: b64url(raw), privateKey: jwk.d } })
  // Outro processo pode ter gravado antes: vale sempre o que está no Vault
  const { data: saved } = await sb.rpc('push_vapid')
  if (!saved?.publicKey) throw new Error('Não foi possível criar as chaves dos avisos.')
  return saved
}

async function configure(sb: SB) {
  const keys = await vapidKeys(sb)
  webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey)
}

/** Envia para os aparelhos dos usuários informados. */
export async function sendPush(sb: SB, userIds: string[], msg: PushMessage): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, removed: 0, devices: 0, errors: [] }
  if (!userIds.length) return result
  const { data: subs } = await sb.from('push_subscriptions').select('id, endpoint, p256dh, auth').in('user_id', userIds)
  result.devices = subs?.length ?? 0
  if (!subs?.length) return result
  await configure(sb)
  const payload = JSON.stringify(msg)
  for (const s of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 24 * 3600, urgency: 'high' },
      )
      result.sent++
      await sb.from('push_subscriptions').update({ last_used_at: new Date().toISOString(), last_error: null }).eq('id', s.id)
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) {
        result.removed++
        await sb.from('push_subscriptions').delete().eq('id', s.id)
      } else {
        result.failed++
        const message = `${status ?? ''} ${(e as { body?: string }).body ?? (e as Error).message ?? e}`.trim().slice(0, 300)
        result.errors.push(message)
        await sb.from('push_subscriptions').update({ last_error: message }).eq('id', s.id)
      }
    }
  }
  return result
}

export async function sendPushToAdmins(sb: SB, msg: PushMessage): Promise<PushResult> {
  const { data: admins } = await sb.from('profiles').select('id').eq('role', 'admin')
  return sendPush(sb, (admins ?? []).map(a => a.id as string), msg)
}

/** Confere se a criptografia do push funciona neste servidor (sem enviar nada). */
export async function selfCheck(sb: SB): Promise<boolean> {
  await configure(sb)
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const p256dh = b64url(await crypto.subtle.exportKey('raw', kp.publicKey))
  const auth = b64url(crypto.getRandomValues(new Uint8Array(16)))
  const details = webpush.generateRequestDetails(
    { endpoint: 'https://web.push.apple.com/teste', keys: { p256dh, auth } },
    JSON.stringify({ title: 'teste', body: 'teste' }),
  )
  return !!details?.body && !!details.headers?.Authorization
}
