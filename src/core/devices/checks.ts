import type { DoctorCheck } from '@shared/domain'
import { headedSupport, type BrowserDriverOptions } from './browser'

/** Setup rows for device targets. Names and what to do about a gap, never paths of the user's files. */
export function deviceChecks(options: BrowserDriverOptions = {}): DoctorCheck[] {
  const platform = options.platform ?? process.platform
  if (platform !== 'linux' && platform !== 'darwin') {
    return [{ id: 'devices-browser', label: 'Browser tests', status: 'warn', detail: 'Device targets are available on Linux and macOS.' }]
  }
  const headed = headedSupport(options)
  if (headed.how === 'none') {
    return [
      {
        id: 'devices-browser',
        label: 'Browser tests',
        status: 'ok',
        detail: 'Headless browser tests are ready. Headed ones need a screen, and this session has none and no xvfb-run.',
        fix: 'Only if you want headed browser tests here: install xvfb (for example `sudo apt install xvfb`), then re-check.'
      }
    ]
  }
  const how = headed.how === 'native' ? 'on this screen' : headed.how === 'display' ? 'on the current display' : 'on a virtual display (xvfb-run)'
  return [{ id: 'devices-browser', label: 'Browser tests', status: 'ok', detail: `Headless and headed browser tests are ready (headed run ${how}).` }]
}
