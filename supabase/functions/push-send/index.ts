/**
 * push-send — avisos no celular.
 *
 * POST { init?: true }      → garante as chaves e confere a criptografia (nada é enviado)
 * POST { test?: true }      → manda um aviso de teste: admin logado recebe nos aparelhos dele;
 *                             chamada interna (cron/SQL) manda para todos os admins
 * Admin logado (JWT) ou x-bling-cron-secret. Deploy com verify_jwt = false.
 */
import { adminClient, authorizeInternal } from '../_shared/bling.ts'
import { selfCheck, sendPush, sendPushToAdmins, vapidKeys } from '../_shared/push.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const TEST = {
  title: 'ITADOG · aviso de teste',
  body: 'Funcionou! Você vai receber um aviso assim a cada venda online.',
  url: '/admin/vendas-online',
  tag: 'teste',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)
  const sb = adminClient()
  const who = await authorizeInternal(sb, req)
  if (!who) return json({ error: 'Não autorizado.' }, 401)
  const body = await req.json().catch(() => ({}))
  try {
    if (body.init) {
      const keys = await vapidKeys(sb)
      return json({ ok: true, chave_publica: !!keys.publicKey, criptografia_ok: await selfCheck(sb) })
    }
    if (body.test) {
      const r = who === 'cron' ? await sendPushToAdmins(sb, TEST) : await sendPush(sb, [who], TEST)
      return json({ ok: true, ...r })
    }
    return json({ error: 'Nada a fazer.' }, 400)
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
