// The app's own files, and the tsconfigs that compile them, each with the options that
// hold in the end.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'

import { gitEnv } from './git-ignored.mjs'
import { commands } from './scripts.mjs'

// What a test run or a build leaves behind, also when git does not ignore it. Under src/
// such a name is the app's own.
const LEFTOVER =
  /^(?!src\/|.*\/src\/)(.*\/|)(playwright-report|test-results|blob-report|storybook-static|dist|(dist|coverage)-[^/]*)\//
const TSCONFIG = /(^|\/)tsconfig[^/]*\.json$/
const COMPILERS = ['tsc', 'tsgo', 'vue-tsc']
// Start the program that one of their arguments names.
const LAUNCHERS = ['npx', 'npm', 'yarn', 'bun', 'bunx']
// No input files, which says nothing about the options, and an option that this
// TypeScript does not know.
const HARMLESS = [18002, 18003, 5023, 5025]

/** The files of the app as paths from its folder, without what git ignores. */
export function ownFiles(app) {
  let listed
  try {
    listed = execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: app, encoding: 'utf8', env: gitEnv(), maxBuffer: 1024 ** 3 },
    )
  } catch {
    throw new Error('git gives no answer here, so nobody can list the files')
  }
  return listed
    .split('\0')
    .filter(
      (path) =>
        path &&
        !/^standards\/|(^|\/)node_modules\//.test(path) &&
        !LEFTOVER.test(path) &&
        existsSync(join(app, path)),
    )
}

/** [{ file, folder, scripts }]: the app's package.json, and that of each package in it. */
export function packagesIn({ app, files }) {
  return files
    .filter((file) => posix.basename(file) === 'package.json')
    .map((file) => {
      let scripts
      try {
        scripts = JSON.parse(readFileSync(join(app, file), 'utf8')).scripts
      } catch (err) {
        throw new Error(`${file} is not JSON: ${err.message}`)
      }
      return { file, folder: posix.dirname(file), scripts: scripts ?? {} }
    })
}

/** [{ args }]: what each compiler gets that the script runs. */
const compilersIn = (scripts, name) =>
  commands(scripts, name).flatMap(({ program, args }) => {
    if (COMPILERS.includes(program)) return [{ args }]
    const at = args.findIndex((arg) => COMPILERS.includes(arg))
    return LAUNCHERS.includes(program) && at !== -1
      ? [{ args: args.slice(at + 1) }]
      : []
  })

/** The configs that the package scripts give to the compiler. */
function namedConfigs({ app, files, packages }) {
  const configs = (folder, name) => {
    const path = posix.join(folder, name)
    const here = [path, posix.join(path, 'tsconfig.json')].find(
      (at) => at.endsWith('.json') && existsSync(join(app, at)),
    )
    if (here) return [here]
    // The command may run in another folder, as after `cd e2e &&`.
    const end = `/${posix.normalize(name)}`
    return files.filter((at) => at.endsWith('.json') && at.endsWith(end))
  }
  return packages.flatMap(({ folder, scripts }) =>
    Object.keys(scripts)
      .flatMap((name) => compilersIn(scripts, name))
      .flatMap(({ args }) => {
        const builds = args.some((arg) => /^--?b(uild)?$/i.test(arg))
        return args.filter(
          (arg, i) =>
            /^--?p(roject)?$/i.test(args[i - 1] ?? '') ||
            (builds && !arg.startsWith('-')),
        )
      })
      .flatMap((name) => configs(folder, name)),
  )
}

/**
 * [{ file, option }]: the options that an argument in a `typecheck` script turns off, with
 * the package.json that holds it.
 */
export function typecheckOverrides({ packages, options }) {
  const turnsOff = (args, option) =>
    args.some(
      (arg, i) =>
        /^--?\w/.test(arg) &&
        arg.replace(/^--?/, '').toLowerCase() === option.toLowerCase() &&
        // tsc takes null as well, which clears what the config says.
        /^(false|null)$/.test(args[i + 1]),
    )
  return packages.flatMap(({ file, scripts }) =>
    compilersIn(scripts, 'typecheck').flatMap(({ args }) =>
      options
        .filter((option) => turnsOff(args, option))
        .map((option) => ({ file, option })),
    ),
  )
}

/**
 * [{ file, options, files, broken }]: each tsconfig that compiles a file of the app, with
 * `extends` applied. Those are the ones named tsconfig*.json in any folder, those that a
 * package script gives to the compiler, and those that a reference reaches. A config that
 * others extend, and nothing compiles with, is left out: each of the others has its own
 * options.
 *
 * `broken` says why a config does not load, for example because a file that it extends is
 * not here. Its `options` are then only those that it sets itself.
 */
export function compiledProjects({ ts, app, files, packages }) {
  const own = new Set(files)
  const local = (path) => relative(app, path).split(sep).join('/')
  const compiles = new Set(namedConfigs({ app, files, packages }))
  const extended = new Set()
  const projects = []
  // A Set also visits what is added to it during the walk.
  const paths = new Set([
    ...compiles,
    ...files.filter((file) => TSCONFIG.test(file)),
  ])
  for (const file of paths) {
    const project = readProject({ ts, path: join(app, file), file })
    for (const path of project.extended) extended.add(local(path))
    for (const path of project.references.map(local)) {
      compiles.add(path)
      paths.add(path)
    }
    projects.push({
      ...project,
      files: project.files.map(local).filter((path) => own.has(path)),
    })
  }
  const isCompiled = ({ file }) =>
    posix.basename(file) === 'tsconfig.json' ||
    compiles.has(file) ||
    !extended.has(file)
  return projects
    .filter((project) => project.files.length > 0 && isCompiled(project))
    .sort((a, b) => (a.file < b.file ? -1 : 1))
}

function readProject({ ts, path, file }) {
  const why = ({ messageText }) =>
    `${file} does not load: ${ts.flattenDiagnosticMessageText(messageText, ' ')}`
  const { options, fileNames, projectReferences, errors } =
    ts.getParsedCommandLineOfConfigFile(path, undefined, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(error) {
        throw new Error(why(error))
      },
    })
  const fault = errors.find(({ code }) => !HARMLESS.includes(code))
  return {
    file,
    options,
    files: fileNames,
    extended: options.configFile?.extendedSourceFiles ?? [],
    references: (projectReferences ?? []).map((to) =>
      ts.resolveProjectReferencePath(to),
    ),
    broken: fault && why(fault),
  }
}
