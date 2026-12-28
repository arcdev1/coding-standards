// Finds a deploy that can take a test build (§12.1): one with code that only the tests
// need. A test build is `vite build` in a test mode, or a build that a package script
// such as `build:e2e` runs.
//
// Not judged: an image, as `.dockerignore` keeps the test build out of it; a job that also
// makes the production build, as the two have output folders of their own; and an artifact
// whose path does not look like a build.
const TEST_MODE = /\bbuild\b.*\s--mode[ =]["']?(test|testing|e2e|playwright)\b/
const TEST_SCRIPT =
  /^(build[:_-](test|testing|e2e|playwright)|(test|e2e)[:_-]build)$/
const RUNS_BUILD = /\bvite\s+build\b/
const OUT_DIR = /--outDir[ =]["']?([\w./-]+)/
const BUILD_FOLDER =
  /(^|[\s/])(\.output|\.vercel|\.netlify|dist|build|out)([-_.]\w+)*(\/|\s|$)/
const MAKES_IMAGE =
  /\bdocker\s|\baz\s+acr\s+build\b|\baz\s+containerapp\b|\bfly(ctl)?\s+deploy\b|\bkubectl\s|\bhelm\s|\becs\s+update-service\b/
const IMAGE_ACTION =
  /^docker\/|^Docker@|container-?apps?-?deploy|^AzureContainerApps|k8s-deploy/i
// What a test run leaves behind can go to a server too.
const REPORT = /report|results|coverage|trace|screenshot/i
const TEST_PLACE = /\b(test|testing|e2e|preview)\b/i

/** `jobs` and `canTake` are those of index.mjs; `ships` tells a step that deploys. */
export function testBuilds({ jobs, canTake, ships }) {
  const targets = jobs.filter(
    ({ environment, steps }) =>
      !TEST_PLACE.test(environment) &&
      steps.some(
        (step) => ships(step) && !makesImage(step) && !sendsReport(step),
      ),
  )
  return jobs
    .filter((job) => job.steps.some(isTestBuild) && !buildsProduction(job))
    .flatMap((from) =>
      targets
        .filter((to) => takesBuild({ from, to, canTake }))
        .map((to) => ({
          rule: 'client-canary-test-build',
          at: `${to.file}#${to.id}`,
          message: `${to.file}: job ${to.id} deploys, and it can take the test build that ${from === to ? 'the same job' : `job ${from.id}`} makes. That build holds code for the tests only. Deploy a production build, and give the test build an output folder and an artifact of its own (§12.1)`,
        })),
    )
}

function takesBuild({ from, to, canTake }) {
  if (from === to) return true
  const folders = from.steps.flatMap(({ lines }) =>
    lines.flatMap(({ line }) => line.match(OUT_DIR)?.[1] ?? []),
  )
  const handsOn = from.handsOn.filter(
    ({ path }) =>
      BUILD_FOLDER.test(path) || folders.some((dir) => path.includes(dir)),
  )
  // A cache comes back to the path it was made of. An artifact goes where the job wants.
  const takes = to.takes.filter(
    ({ cache, path }) => !cache || handsOn.some((own) => own.path === path),
  )
  return canTake({ from: { ...from, handsOn }, to: { ...to, takes } })
}

/** Whether the line belongs to a test build, also one that such a script leads to. */
const isOfTest = ({ line, names, via }) =>
  [line, ...via.map((by) => by.line)].some((text) => TEST_MODE.test(text)) ||
  [...names, ...via.map((by) => by.name)].some((n) => TEST_SCRIPT.test(n))

const isTestBuild = ({ lines }) =>
  lines.some(({ line }) => RUNS_BUILD.test(line)) && lines.some(isOfTest)

const buildsProduction = ({ steps }) =>
  steps.some(({ lines }) =>
    lines.some(
      (entry) =>
        !isOfTest(entry) &&
        (RUNS_BUILD.test(entry.line) ||
          entry.names.some((n) => /^build([:_-]prod(uction)?)?$/.test(n))),
    ),
  )

const makesImage = ({ uses, lines }) =>
  IMAGE_ACTION.test(uses) || lines.some(({ line }) => MAKES_IMAGE.test(line))

const sendsReport = ({ lines }) => lines.some(({ line }) => REPORT.test(line))
