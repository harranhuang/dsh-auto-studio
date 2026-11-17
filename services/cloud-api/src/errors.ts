/** 对外错误：status + 机器码 + 给用户看的中文说明。其他异常一律当 500，不回传细节。 */
export class HttpError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}
