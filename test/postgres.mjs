// A PostgreSQL cluster of the tests' own: created with initdb, on a free port, and
// deleted at the end. It uses the newest installed server; PG_BIN names another.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

import pg from 'pg'

import { tempDir } from './support.mjs'

const DEBIAN = '/usr/lib/postgresql'

function binDir() {
  if (process.env.PG_BIN) return process.env.PG_BIN
  if (existsSync(DEBIAN)) {
    const [newest] = readdirSync(DEBIAN).sort((a, b) => Number(b) - Number(a))
    return join(DEBIAN, newest, 'bin')
  }
  return execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim()
}

const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

/** Starts the cluster: { database(sql) → client on a new database, stop() }. */
export async function startPostgres() {
  const bin = binDir()
  const data = join(tempDir('postgres'), 'data')
  const port = await freePort()
  const run = (command, args) =>
    execFileSync(join(bin, command), args, { stdio: ['ignore', 'ignore', 2] })
  run('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-sync'])
  const options = `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off`
  run('pg_ctl', ['-D', data, '-w', '-l', `${data}.log`, '-o', options, 'start'])

  const clients = []
  const connect = async (database) => {
    const client = new pg.Client({
      host: '127.0.0.1',
      port,
      user: 'postgres',
      database,
    })
    await client.connect()
    clients.push(client)
    return client
  }
  const admin = await connect('postgres')
  let made = 0
  return {
    async database(sql) {
      const name = `t${++made}`
      await admin.query(`CREATE DATABASE ${name}`)
      const client = await connect(name)
      if (sql) await client.query(sql)
      return client
    },
    async stop() {
      await Promise.all(clients.map((client) => client.end()))
      run('pg_ctl', ['-D', data, '-w', '-m', 'immediate', 'stop'])
    },
  }
}
