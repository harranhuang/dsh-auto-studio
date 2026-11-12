/**
 * ent-bundle：Host 半（P0 骨架）。
 *
 * 职责：
 *   1. 注册工作台的 Host HTTP 路由（P0 只有 /api/ent-studio/ping，用于验证双半链路）；
 *   2. 后续在这里挂载项目/文档/分镜等业务工具（P1）。
 *
 * 注意：
 *   - 生产环境必须加鉴权（参考 dsh-media-desk 的 connection.requestRejection）；
 *   - 本文件不导入任何 @deepseek-ai/dsh-* 运行时包，尽量降低安装/版本依赖；
 *     需要 defineTool 时再引入 @deepseek-ai/dsh-tools，并把它声明为 peerDependency。
 */

export const name = 'ent-bundle'

/** 需要 Web 服务存在后才注册路由。 */
export const inject = ['webServer']

const API_PREFIX = '/api/ent-studio'

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: (req, res) => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (url.pathname === `${API_PREFIX}/ping`) {
          sendJson(res, 200, {
            ok: true,
            service: 'ent-studio',
            version: '0.1.0',
            scope: 'P0-skeleton',
            time: new Date().toISOString(),
          })
          return
        }
        sendJson(res, 404, { ok: false, error: 'not-found', path: url.pathname })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), 'ent-studio: /api/ent-studio routes')

  ctx.logger?.info?.('[ent-bundle] ready: /api/ent-studio/*')
}
