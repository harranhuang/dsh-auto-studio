/**
 * Host 进程内唯一的云端客户端引用。
 *
 * index.js（Host 半）创建客户端；preset.js 的 Agent 工具和技能提供方在 preset 作用域里运行，
 * 通过这里读取授权状态，避免两边各建一个客户端、各刷一套令牌。
 */
let current

export function setCloudClient(client) {
  current = client
}

export function cloudClient() {
  return current
}

/** Agent 工具执行前检查：未授权或离线时给出明确的中文原因。 */
export function requireUnlocked() {
  const snapshot = current?.snapshot?.()
  if (!snapshot) return
  if (!snapshot.locked) return
  const reasons = {
    starting: '正在连接橙果AI云端，请稍候',
    'signed-out': '请先在橙果AI工作台登录',
    offline: '连不上橙果AI云端，请检查网络后重试',
    'no-card': '尚未激活卡密，请在工作台输入卡密',
    expired: '卡密已到期，请续费后继续使用',
    'device-mismatch': '当前卡密绑定在其他设备上；如需换机，请联系客服解绑',
    'needs-rebind': '卡密已解绑，请在本机重新输入卡密',
    'account-disabled': '该账户已被停用，请联系客服',
  }
  throw new Error(reasons[snapshot.lockReason] ?? '橙果AI未授权，暂不能操作')
}
