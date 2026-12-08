// Cloudflare Workers 입구 (2026-12-08, Vercel → Cloudflare 이전)
// - 화면(dist/)은 Workers 정적 자산이 그대로 내보낸다. 없는 주소는 index.html (SPA) — wrangler.jsonc 의 not_found_handling.
// - /api/* 만 이 파일을 먼저 거친다 (run_worker_first). 핸들러는 Vercel 때 쓰던 api/*.ts 를 그대로 부른다.
//   process.env 는 nodejs_compat 이 wrangler vars·secret 으로 채운다.
// - Vercel 엣지 캐시(s-maxage) 대신 Cache API 로 /api/public 을 5초 묶는다 — 손님 폴링이 DB 로 직접 몰리지 않게.
// - 매일 크론(wrangler.jsonc triggers)이 keepalive 를 부른다 (vercel.json crons 대체).
import publicHandler from '../api/public'
import healthHandler from '../api/health'
import keepaliveHandler from '../api/keepalive'
import planImportHandler from '../api/plan-import'

type Env = { ASSETS: { fetch: (req: Request) => Promise<Response> } }
type Ctx = { waitUntil: (p: Promise<unknown>) => void }

const routes: Record<string, (req: Request) => Promise<Response>> = {
  '/api/public': publicHandler,
  '/api/health': healthHandler,
  '/api/keepalive': keepaliveHandler,
  '/api/plan-import': planImportHandler,
}

// /api/public 은 응답의 s-maxage(5초)만큼 Cloudflare 캐시에 둔다. 같은 fn·slug 면 DB 는 5초에 한 번.
async function cachedPublic(req: Request, ctx: Ctx): Promise<Response> {
  if (req.method !== 'GET') return publicHandler(req)
  const cache = (caches as unknown as { default: Cache }).default
  const hit = await cache.match(req)
  if (hit) return hit
  const res = await publicHandler(req)
  if (res.ok) {
    const toCache = new Response(res.clone().body, res)
    toCache.headers.set('Cache-Control', 'public, max-age=5')
    ctx.waitUntil(cache.put(req, toCache))
  }
  return res
}

export default {
  async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
    const { pathname } = new URL(req.url)
    if (pathname === '/api/public') return cachedPublic(req, ctx)
    const handler = routes[pathname]
    if (handler) return handler(req)
    if (pathname.startsWith('/api/')) return new Response('not found', { status: 404 })
    return env.ASSETS.fetch(req)
  },
  async scheduled(_event: unknown, _env: Env, ctx: Ctx) {
    ctx.waitUntil(keepaliveHandler(new Request('https://wait.flitunion.com/api/keepalive')))
  },
}
