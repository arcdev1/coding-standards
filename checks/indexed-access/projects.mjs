// The tsconfigs that compile the app's own files, each with the options that hold in the
// end.
import { existsSync, statSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'

import { gitIgnored } from './git-ignored.mjs'
import { commands } from './scripts.mjs'

// What a test run or a build leaves behind, also when git does not ignore it. Under src/
// such a name is the app's own.
const LEFTOVER =
  /^(?!src\/|.*\/src\/)(.*\/|)(playwright-report|test-results|blob-report|storybook-static|dist|(dist|coverage)-[^/]*)\//
// No input files, which says nothing about the options, and an option that this
// TypeScript does not know.
const HARMLESS = [18002, 18003, 5023, 5025]

/** True for a path from the app that is one of its own files. */
function ownFiles(app) {
  const { ignores } = gitIgnored(app)
  return (path) =>
    !/^(\.\.|standards)\//.test(path) &&
    !/(^|\/)node_modules\//.test(path) &&
    !LEFTOVER.test(path) &&
    !ignores(path)
}

const tscCommands = (scripts, name) =>
  commands(scripts, name).filter(({ program }) => program === 'tsc')

/** The configs that the package scripts give to tsc, as paths from the app. */
function namedConfigs({ app, scripts }) {
  const names = Object.keys(scripts)
    .flatMap((name) => tscCommands(scripts, name))
    .flatMap(({ args }) => {
      const builds = args.some((arg) => /^--?b(uild)?$/i.test(arg))
      return args.filter(
        (arg, i) =>
          /^--?p(roject)?$/i.test(args[i - 1] ?? '') ||
          (builds && !arg.startsWith('-')),
      )
    })
  return names
    .filter((name) => existsSync(join(app, name)))
    .map((name) => configAt(join(app, name)))
    .filter((path) => path.endsWith('.json'))
}

const configAt = (path) =>
  statSync(path).isDirectory() ? join(path, 'tsconfig.json') : path

/** The options that an argument of the `typecheck` script turns off. */
export function typecheckOverrides({ scripts, options }) {
  return tscCommands(scripts, 'typecheck').flatMap(({ args }) =>
    options.filter((option) =>
      args.some(
        (arg, i) =>
          arg.replace(/^--?/, '').toLowerCase() === option.toLowerCase() &&
          arg.startsWith('-') &&
          args[i + 1] === 'false',
      ),
    ),
  )
}

/**
 * [{ file, options, files, broken }]: each tsconfig that compiles a file of the app, with
 * `extends` applied. Those are the ones named tsconfig*.json in any folder, those that a
 * package script gives to tsc, and those that a reference reaches. A config that others
 * extend, and nothing compiles with, is left out: each of the others has its own options.
 *
 * `broken` says why a config does not load, for example because a file that it extends is
 * not here. Its `options` are then only those that it sets itself.
 */
export function compiledProjects({ ts, app, scripts }) {
  const isOwn = ownFiles(app)
  const local = (path) => relative(app, path).split(sep).join('/')
  const named = namedConfigs({ app, scripts })
  const found = ts.sys
    .readDirectory(app, ['.json'], undefined, ['**/tsconfig*.json'])
    .filter((path) => isOwn(local(path)))
  const compiles = new Set(named)
  const extended = new Set()
  const projects = []
  // A Set also visits what is added to it during the walk.
  const paths = new Set([...named, ...found].map(local))
  for (const file of paths) {
    const project = readProject({ ts, path: join(app, file), file })
    for (const path of project.extended) extended.add(local(path))
    for (const path of project.references) {
      compiles.add(path)
      paths.add(local(path))
    }
    projects.push({ ...project, files: project.files.map(local).filter(isOwn) })
  }
  const isCompiled = ({ file }) =>
    basename(file) === 'tsconfig.json' ||
    compiles.has(join(app, file)) ||
    !extended.has(file)
  return projects
    .filter((project) => project.files.length > 0 && isCompiled(project))
    .sort((a, b) => (a.file < b.file ? -1 : 1))
}

function readProject({ ts, path, file }) {
  const say = ({ messageText }) =>
    ts.flattenDiagnosticMessageText(messageText, ' ')
  const refuse = (error) => {
    throw new Error(`${file} does not load: ${say(error)}`)
  }
  const parsed = ts.getParsedCommandLineOfConfigFile(path, undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: refuse,
  })
  const { options, fileNames, projectReferences = [], errors } = parsed
  const fault = errors.find(({ code }) => !HARMLESS.includes(code))
  return {
    file,
    options,
    files: fileNames,
    extended: options.configFile?.extendedSourceFiles ?? [],
    references: projectReferences.map((to) =>
      ts.resolveProjectReferencePath(to),
    ),
    broken: fault && `${file} does not load: ${say(fault)}`,
  }
}
