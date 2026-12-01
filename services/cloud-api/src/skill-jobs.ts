/**
 * 技能执行任务（P3）：把一次可能持续数分钟的模型调用，从一条长 HTTP 连接里拿出来。
 * 提交接口立即返回任务号，客户端每隔几秒用短请求查询；不依赖任何中间层的空闲超时，
 * 连接被切断也不会丢结果：云端照常跑完并结算，结果在内存里保留一小段时间等客户端来取。
 * 结果只存内存，不落库、不写日志，过期即删。容器重启时进行中的任务随进程消失，预扣由 releaseStale 退回。
 */
import { randomUUID } from 'node:crypto'

import { HttpError } from './errors.ts'
/** 技能与图像任务共用这套缓存：结果是一个可序列化的对象。 */
type RunResult = object

export interface JobError { code: string; message: string; status: number }
export type JobView =
  | { status: 'running' }
  | { status: 'done'; result: RunResult }
  | { status: 'failed'; error: JobError }

interface Job { accountId: string; state: JobView; startedAt: number; finishedAt: number | undefined }

export class SkillJobs {
  private readonly jobs = new Map<string, Job>()
  private readonly keepMs: number
  private readonly maxRunning: number
  private readonly now: () => number

  constructor(options: { keepMs?: number; maxRunningPerAccount?: number; now?: () => number } = {}) {
    this.keepMs = options.keepMs ?? 15 * 60_000
    this.maxRunning = options.maxRunningPerAccount ?? 2
    this.now = options.now ?? Date.now
  }

  /** 登记并在后台执行任务，立即返回任务号。同一账户同时进行的任务有上限。 */
  start(accountId: string, task: () => Promise<RunResult>, onUnexpected?: (error: unknown) => void): string {
    this.sweep()
    let running = 0
    for (const job of this.jobs.values()) if (job.accountId === accountId && job.state.status === 'running') running++
    if (running >= this.maxRunning) throw new HttpError(429, 'too_many_runs', '已有技能任务正在执行，请等它完成后再试')
    const id = `job_${randomUUID()}`
    const job: Job = { accountId, state: { status: 'running' }, startedAt: this.now(), finishedAt: undefined }
    this.jobs.set(id, job)
    void Promise.resolve().then(task).then(
      result => { job.state = { status: 'done', result }; job.finishedAt = this.now() },
      (error: unknown) => {
        const known = error instanceof HttpError ? error : undefined
        if (!known) onUnexpected?.(error)
        job.state = { status: 'failed', error: { code: known?.code ?? 'internal', message: known?.message ?? '服务器内部错误，请稍后重试', status: known?.status ?? 500 } }
        job.finishedAt = this.now()
      },
    )
    return id
  }

  /** 只有提交者本人能查询；任务不存在或已过期返回 undefined。 */
  get(accountId: string, id: string): JobView | undefined {
    this.sweep()
    const job = this.jobs.get(id)
    return job && job.accountId === accountId ? job.state : undefined
  }

  private sweep(): void {
    const cutoff = this.now() - this.keepMs
    for (const [id, job] of this.jobs) if ((job.finishedAt ?? job.startedAt) < cutoff) this.jobs.delete(id)
  }
}
