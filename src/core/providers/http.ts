import { AppError } from '../errors'

/** Map an HTTP failure from a model API to an actionable AppError. */
export async function httpError(response: Response, provider: string): Promise<AppError> {
  let detail = ''
  try {
    const text = await response.text()
    try {
      const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
      detail =
        (typeof json.error === 'string' ? json.error : json.error?.message) ?? json.message ?? text
    } catch {
      detail = text
    }
  } catch {
    /* body unreadable */
  }
  detail = detail.slice(0, 500).trim()
  const suffix = detail ? `: ${detail}` : ''
  const status = response.status
  if (status === 401 || status === 403)
    return new AppError(`${provider} rejected the credentials (HTTP ${status})${suffix}. Check the API key in Settings.`, 'auth')
  if (status === 404)
    return new AppError(`${provider} returned 404${suffix}. Check the base URL and model name.`, 'not-found')
  if (status === 429)
    return new AppError(`${provider} rate limit reached${suffix}`, 'rate-limit', { retryable: true })
  if (status === 529 || status >= 500)
    return new AppError(`${provider} is unavailable (HTTP ${status})${suffix}`, 'overloaded', { retryable: true })
  return new AppError(`${provider} request failed (HTTP ${status})${suffix}`, 'bad-request')
}

export function networkError(error: unknown, provider: string): AppError {
  if (error instanceof AppError) return error
  const message = error instanceof Error ? error.message : String(error)
  const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : ''
  return new AppError(`Could not reach ${provider}: ${message}${cause}`, 'network', { retryable: true, cause: error })
}
