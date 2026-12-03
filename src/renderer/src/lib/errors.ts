/** Turns anything thrown by the API (or the runtime) into a message that is safe to show. */
export function errorMessage(error: unknown): string {
  const raw =
    error instanceof Error ? error.message : typeof error === 'string' ? error : 'Something went wrong'
  // Electron prefixes IPC rejections with "Error invoking remote method '...': Error: ".
  return raw.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '').trim() || 'Something went wrong'
}
