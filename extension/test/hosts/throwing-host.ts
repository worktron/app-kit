// A native host built on the kit whose own callbacks throw, for the kit's tests: `refuse` on the request type
// `refuse-throws` and `describe` on `describe-throws`. It keeps its socket and log in KIT_HOST_DIR.

import { join } from 'node:path'
import { serveHost } from '../../host/index.ts'

const dir = process.env.KIT_HOST_DIR
if (!dir) throw new Error('KIT_HOST_DIR names the folder for the socket and the log')

await serveHost({
  socketPath: join(dir, 'throwing.sock'),
  logPath: join(dir, 'throwing.log'),
  refuse: (request) => {
    if (request.type === 'refuse-throws') throw new TypeError('no rule for private words')
    return null
  },
  describe: (request) => {
    if (request.type === 'describe-throws') throw new TypeError('no line for private words')
    return `${request.type} described`
  },
})
