#!/usr/bin/env node
// Steruje pętlą: Gemini (agy) koduje -> Claude recenzuje -> commit na main.
// Bez zależności npm, bo musi działać zanim powstanie T01. Opis: docs/agent-workflow.md
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_FIXES = 2
const MAX_PARALLEL = Number(process.env.FLOW_MAX_PARALLEL || 3)
const WAIT_S = Number(process.env.FLOW_WAIT_S || 7200)
const WORKER = process.env.FLOW_WORKER_AGENT || 'agy'
const REVIEWER = process.env.FLOW_REVIEWER_AGENT || 'claude'
const PROTECTED = /^(\.agents\/|\.claude\/|scripts\/agents\/|AGENTS\.md$|CLAUDE\.md$|GEMINI\.md$|\.antigravity\.md$|docs\/agent-workflow\.md$)/
const SECRET = /(^|\/)\.env(\.(?!example$)[^/]*)?$/

class NeedsHuman extends Error {}

// ---------- backlog ----------
export function parseBacklog(md) {
  const tasks = new Map()
  for (const m of md.matchAll(/^\| (T\d+) \| ([^|]*) \| ([^|]*) \| (\w+) \| ([^|\n]*)\|$/gm)) {
    tasks.set(m[1], { id: m[1], title: m[2].trim(), deps: m[3].match(/T\d+/g) || [], fullTest: [], status: m[4], section: '' })
  }
  for (const m of md.matchAll(/^#### (T\d+) – (.+)\n([\s\S]*?)(?=^#{2,4} |^---$)/gm)) {
    const t = tasks.get(m[1])
    if (!t) continue
    t.title = m[2].trim()
    t.section = m[0].trim()
    const dep = m[3].match(/\*\*Zależy od:\*\*(.*)/)?.[1] || ''
    t.fullTest = expandRefs(dep.match(/pełny test:([^)]*)/)?.[1] || '')
  }
  return tasks
}
const expandRefs = (s) => s.match(/T\d+/g) || []

export function missingDeps(t, tasks) {
  return [...new Set([...t.deps, ...t.fullTest])].filter((d) => tasks.get(d)?.status !== 'DONE')
}

export function setRow(md, id, status, who) {
  const re = new RegExp(`^(\\| ${id} \\| [^|]* \\| [^|]* \\| )\\w+ \\| [^|\\n]*\\|$`, 'm')
  if (!re.test(md)) throw new Error(`Brak wiersza ${id} w sekcji 9`)
  return md.replace(re, (_, head) => `${head}${status} | ${who} |`)
}

// ---------- narzędzia ----------
const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, ...opts }).trim()
const git = (dir, ...args) => run('git', ['-C', dir, ...args])
const gitOk = (dir, ...args) => spawnSync('git', ['-C', dir, ...args], { stdio: 'ignore' }).status === 0
const log = (...a) => console.log(`[${new Date().toLocaleTimeString('pl-PL')}]`, ...a)
const CWD = process.cwd()
let stateRoot
function root() {
  if (!stateRoot) {
    const common = path.resolve(CWD, git(CWD, 'rev-parse', '--git-common-dir'))
    stateRoot = path.join(common, 'agent-flow') // wspólne dla wszystkich worktree, nigdy w commicie
    fs.mkdirSync(stateRoot, { recursive: true })
    const ex = path.join(common, 'info', 'exclude')
    fs.mkdirSync(path.dirname(ex), { recursive: true })
    const cur = fs.existsSync(ex) ? fs.readFileSync(ex, 'utf8') : ''
    if (!cur.includes('.agent/')) fs.appendFileSync(ex, '\n.agent/\n')
  }
  return stateRoot
}
const file = (id, name) => path.join(root(), id, name)
const readState = (id) => (fs.existsSync(file(id, 'state.json')) ? JSON.parse(fs.readFileSync(file(id, 'state.json'), 'utf8')) : null)
function save(id, patch) {
  const s = { ...(readState(id) || { id }), ...patch, updatedAt: new Date().toISOString() }
  fs.mkdirSync(path.join(root(), id), { recursive: true })
  fs.writeFileSync(file(id, 'state.json'), JSON.stringify(s, null, 2))
  return s
}
const states = () => fs.readdirSync(root()).filter((d) => /^T\d+$/.test(d)).map(readState).filter(Boolean)
const readVerdict = (id) => (fs.existsSync(file(id, 'verdict.json')) ? JSON.parse(fs.readFileSync(file(id, 'verdict.json'), 'utf8')) : null)
const writeVerdict = (id, v) => fs.writeFileSync(file(id, 'verdict.json'), JSON.stringify(v, null, 2))
function lock(name, waitS = 1800) {
  const dir = path.join(root(), `${name}.lock`)
  const end = Date.now() + waitS * 1000
  for (;;) {
    try { fs.mkdirSync(dir); break } catch (e) {
      if (e.code !== 'EEXIST') throw e
      if (Date.now() > end) throw new Error(`Blokada ${dir} nie zwalnia się. Jeśli żaden flow nie działa, usuń ten katalog.`)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
    }
  }
  const release = () => fs.rmSync(dir, { recursive: true, force: true })
  process.once('exit', release)
  return release
}
function loadTasks() {
  git(CWD, 'fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main')
  return parseBacklog(run('git', ['-C', CWD, 'show', 'origin/main:backlog.md']))
}
function getTask(id) {
  const tasks = loadTasks()
  const t = tasks.get(id)
  if (!t) throw new Error(`Nie ma zadania ${id} w backlog.md`)
  return { t, tasks }
}
function worktreeOf(branch) {
  for (const b of git(CWD, 'worktree', 'list', '--porcelain').split('\n\n')) {
    if (b.split('\n').includes(`branch refs/heads/${branch}`)) return b.match(/^worktree (.*)$/m)[1]
  }
  throw new NeedsHuman(`Nie znajduję worktree gałęzi ${branch}`)
}
function option(args, name) {
  const i = args.indexOf(name)
  return i < 0 ? undefined : args[i + 1]
}
function textFile(args, name) {
  const p = option(args, name)
  if (!p) throw new Error(`Podaj ${name} <plik>`)
  const s = fs.readFileSync(p, 'utf8').trim()
  if (!s) throw new Error(`${p} jest pusty`)
  return s
}

// ---------- Paradev ----------
function paradev(args) {
  const r = spawnSync('paradev', [...args, '--local', '--json'], { encoding: 'utf8', maxBuffer: 1 << 28 })
  if (r.error) throw new Error(`Nie mogę uruchomić paradev CLI: ${r.error.message}`)
  if (r.status !== 0) throw new NeedsHuman(`paradev ${args.slice(0, 2).join(' ')}: ${(r.stderr || r.stdout).trim()}`)
  return r.stdout.trim() ? JSON.parse(r.stdout) : null
}
function createWorkspace(name, branch, agent, prompt) {
  const project = process.env.FLOW_PROJECT ? ['--project', process.env.FLOW_PROJECT] : []
  const r = paradev(['workspaces', 'create', ...project, '--name', name, '--branch', branch, '--skip-branch-prefix',
    '--base-branch', 'main', '--agent', agent, '--prompt', prompt])
  const a = r.agents?.[0]
  if (!a?.ok) throw new NeedsHuman(`Agent ${agent} nie wystartował: ${a?.error || 'brak szczegółów'}`)
  return { workspace: r.workspace.id, session: a.sessionId, kind: a.kind || 'terminal', branch }
}
function waitFor(a) {
  const r = paradev(['agents', 'wait', '--workspace', a.workspace, a.kind === 'chat' ? '--session' : '--terminal', a.session,
    '--until', 'settled', '--timeout', String(WAIT_S)])
  if (r?.state === 'blocked') throw new NeedsHuman('Agent czeka na zgodę albo odpowiedź w swoim terminalu Paradev.')
}
function send(a, text) {
  if (a.kind === 'chat') throw new NeedsHuman('Agent działa w trybie czatu, a flow umie dopisać wiadomość tylko w terminalu.')
  paradev(['terminals', 'send', '--workspace', a.workspace, '--terminal', a.session, '--text', text, '--wait', '--timeout', String(WAIT_S)])
}

// ---------- pętla ----------
function workerReport(s) {
  const p = path.join(worktreeOf(s.worker.branch), '.agent', 'report.md')
  if (!fs.existsSync(p)) return null
  const text = fs.readFileSync(p, 'utf8')
  const status = text.match(/^STATUS: (READY|BLOCKED)\s*$/m)?.[1]
  return status ? { status, text } : null
}
function workerPrompt(t, brief) {
  return `Jesteś agentem-wykonawcą zadania ${t.id} (${t.title}) w projekcie KanarAlert.
Przeczytaj AGENTS.md i użyj skilla "zadanie". Pracuj wyłącznie w bieżącym worktree.
Nie rób commitów, merge ani push i nie zmieniaj sekcji 9 i 11 w backlog.md.
Na koniec zapisz .agent/report.md zgodnie ze skillem.

# Zadanie z backlogu
${t.section}

# Wskazówki orkiestratora
${brief}`
}
const reviewerPrompt = (t, round) => `Jesteś agentem-reviewerem zadania ${t.id} (${t.title}), runda ${round}.
Użyj skilla "reviewer" (.claude/skills/reviewer/SKILL.md). Pracuj tylko w tym worktree.
Zakończ dokładnie jednym poleceniem: approve, reject albo block.`

function loop(id) {
  const { t } = getTask(id)
  try {
    for (;;) {
      let s = readState(id)
      if (s.phase === 'worker') {
        waitFor(s.worker)
        let rep = workerReport(s)
        if (!rep) {
          log(id, 'brak raportu, przypominam agentowi')
          send(s.worker, 'Nie ma poprawnego .agent/report.md. Dokończ zadanie i zapisz raport zgodnie ze skillem "zadanie".')
          rep = workerReport(s)
        }
        if (!rep) throw new NeedsHuman('Gemini skończył bez raportu.')
        if (rep.status === 'BLOCKED') throw new NeedsHuman(`Gemini zgłasza blokadę:\n${rep.text}`)
        fs.rmSync(file(id, 'verdict.json'), { force: true })
        s = save(id, { phase: 'review-start', round: s.round + 1 })
      }
      if (s.phase === 'review-start') {
        log(id, `Gemini skończył, startuje reviewer (runda ${s.round})`)
        const prompt = reviewerPrompt(t, s.round)
        let reviewer
        if (s.reviewer) {
          const a = paradev(['agents', 'create', '--workspace', s.reviewer.workspace, '--agent', REVIEWER, '--prompt', prompt])
          reviewer = { ...s.reviewer, session: a.sessionId, kind: a.kind || 'terminal' }
        } else reviewer = createWorkspace(`${id} review`, `review-${id.toLowerCase()}`, REVIEWER, prompt)
        s = save(id, { phase: 'review', reviewer })
      }
      if (s.phase === 'review') {
        if (!readVerdict(id)) waitFor(s.reviewer)
        if (!readVerdict(id)) send(s.reviewer, 'Brakuje werdyktu. Zakończ recenzję poleceniem approve, reject albo block.')
        const v = readVerdict(id)
        if (!v) throw new NeedsHuman('Reviewer skończył bez werdyktu.')
        if (v.verdict === 'approved') {
          save(id, { phase: 'done', commit: v.commit })
          log(id, `na main: ${v.commit}`)
          return cleanup(id)
        }
        if (v.verdict === 'blocked') throw new NeedsHuman(`Reviewer zablokował zadanie:\n${v.text}`)
        if (s.fixes >= MAX_FIXES) throw new NeedsHuman(`Odrzucone po ${MAX_FIXES} poprawkach. Ostatnie uwagi:\n${v.text}`)
        s = save(id, { phase: 'fix', fixes: s.fixes + 1, feedback: v.text })
      }
      if (s.phase === 'fix') {
        log(id, `odsyłam uwagi do Gemini (${s.fixes}/${MAX_FIXES})`)
        const dir = path.join(worktreeOf(s.worker.branch), '.agent')
        fs.mkdirSync(dir, { recursive: true })
        fs.rmSync(path.join(dir, 'report.md'), { force: true })
        fs.writeFileSync(path.join(dir, 'feedback.md'), s.feedback)
        send(s.worker, 'Reviewer odrzucił zmiany. Użyj skilla "poprawki": uwagi są w .agent/feedback.md.')
        save(id, { phase: 'worker' })
      }
    }
  } catch (e) {
    if (!(e instanceof NeedsHuman)) throw e
    const s = readState(id)
    save(id, { phase: 'human', resumePhase: s.phase === 'human' ? s.resumePhase : s.phase, reason: e.message })
    console.error(`\n${id} BLOCKED, potrzebny człowiek:\n${e.message}\n`)
    process.exitCode = 2
  }
}
function cleanup(id) {
  const s = readState(id)
  for (const a of [s.worker, s.reviewer]) {
    try {
      if (git(worktreeOf(a.branch), 'status', '--porcelain')) { log(id, `${a.branch} ma niezapisane zmiany, zostawiam worktree`); continue }
      paradev(['workspaces', 'delete', a.workspace])
    } catch (e) { log(id, `nie posprzątałem ${a.branch}: ${e.message}`) }
  }
}

// ---------- kroki reviewera ----------
function reviewContext(id) {
  const s = readState(id)
  if (s?.phase !== 'review') throw new Error(`${id} nie jest w fazie review`)
  const here = git(CWD, 'rev-parse', '--show-toplevel')
  if (git(here, 'branch', '--show-current') !== `review-${id.toLowerCase()}`) throw new Error(`Uruchom to w worktree review-${id.toLowerCase()}`)
  return { s, here, src: worktreeOf(s.worker.branch) }
}
function rejectAuto(id, text) {
  writeVerdict(id, { verdict: 'changes', text })
  throw new Error(`Automatycznie odrzucone:\n${text}`)
}
// Zapisuje pracę Gemini na jego gałęzi, dociąga main i rozkłada całość w worktree reviewera.
function integrate(id) {
  const { t } = getTask(id)
  const { here, src, s } = reviewContext(id)
  if (gitOk(src, 'rev-parse', '--verify', '-q', 'MERGE_HEAD')) {
    // Konflikt z poprzedniej rundy: znaczniki nie mogą trafić do commita.
    const files = git(src, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)
    const bad = files.filter((f) => fs.existsSync(path.join(src, f)) && /^(<{7}|>{7}) /m.test(fs.readFileSync(path.join(src, f), 'utf8')))
    if (bad.length) rejectAuto(id, `Nierozwiązane konflikty w: ${bad.join(', ')}`)
  }
  git(src, 'add', '-A')
  if (git(src, 'status', '--porcelain') || gitOk(src, 'rev-parse', '--verify', '-q', 'MERGE_HEAD')) {
    git(src, 'commit', '--no-verify', '-m', `wip(${id}): runda ${s.round}`)
  }
  const main = git(src, 'rev-parse', 'origin/main')
  const m = spawnSync('git', ['-C', src, 'merge', '--no-edit', main], { encoding: 'utf8' })
  if (m.status !== 0) {
    const files = git(src, 'diff', '--name-only', '--diff-filter=U')
    if (!files) throw new Error(`git merge: ${m.stderr || m.stdout}`)
    rejectAuto(id, `Konflikt z aktualnym main. Znaczniki są już w Twoim worktree. Rozwiąż je w plikach (bez git commit):\n${files}`)
  }
  const changed = git(src, 'diff', '--name-only', main, 'HEAD').split('\n').filter(Boolean)
  if (!changed.length) rejectAuto(id, 'Brak zmian względem main.')
  const forbidden = changed.filter((f) => PROTECTED.test(f))
  if (forbidden.length) rejectAuto(id, `Cofnij zmiany w plikach workflow (git restore --source=origin/main -- <plik>):\n${forbidden.join('\n')}`)
  const secrets = changed.filter((f) => SECRET.test(f))
  if (secrets.length) rejectAuto(id, `Pliki z sekretami nie mogą trafić do repo:\n${secrets.join('\n')}`)
  const tail = (md) => md.slice(md.indexOf('## 9. Tablica statusów')).replace(/## 10\.[\s\S]*?(?=## 11\.)/, '')
  if (changed.includes('backlog.md') && tail(git(src, 'show', 'HEAD:backlog.md')) !== tail(git(src, 'show', `${main}:backlog.md`))) {
    rejectAuto(id, 'Cofnij zmiany w sekcjach 9 i 11 backlog.md. Uzupełnia je reviewer.')
  }
  git(here, 'reset', '--hard', '--quiet', main)
  git(here, 'clean', '-fdq')
  git(here, 'merge', '--squash', s.worker.branch)
  return { t, s, here, main, changed, tree: git(here, 'write-tree') }
}
function check(here) {
  if (!fs.existsSync(path.join(here, 'package-lock.json'))) return 'brak package-lock.json'
  for (const args of [['ci'], ['run', 'check']]) {
    log(`npm ${args.join(' ')}`)
    if (spawnSync('npm', args, { cwd: here, stdio: 'inherit' }).status !== 0) return `npm ${args.join(' ')} nie przechodzi`
  }
  return null
}
function approve(id, args) {
  const summary = textFile(args, '--summary-file')
  const status = option(args, '--status') || 'DONE'
  if (!['DONE', 'BLOCKED'].includes(status)) throw new Error('--status: DONE albo BLOCKED')
  const reviewed = readState(id)?.reviewedTree
  if (!reviewed) throw new Error('Najpierw uruchom prepare i przejrzyj diff.')
  const release = lock('merge') // na main wchodzi jedno zadanie naraz
  try {
    const x = integrate(id)
    if (x.tree !== reviewed) {
      save(id, { reviewedTree: x.tree })
      throw new Error('Kod zmienił się od prepare (nowy main albo zmiany Gemini). Przejrzyj git diff --cached i ponów approve.')
    }
    const err = check(x.here)
    if (err) throw new Error(`${err}. Nic nie trafiło na main. Napraw przyczynę środowiskową albo użyj reject.`)
    if (git(x.here, 'diff', '--name-only') || git(x.here, 'ls-files', '--others', '--exclude-standard')) {
      throw new Error('npm run check zmienił albo utworzył pliki w repo. Użyj reject: check ma niczego nie modyfikować.')
    }
    const p = path.join(x.here, 'backlog.md')
    const now = new Date()
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const md = setRow(fs.readFileSync(p, 'utf8'), id, status, 'Gemini / Claude')
    fs.writeFileSync(p, `${md.trimEnd()}\n\n### ${day} · ${id} · Gemini, review: Claude\n${summary}\n`)
    git(x.here, 'add', 'backlog.md')
    git(x.here, 'commit', '-m', `${id}: ${x.t.title}`)
    git(x.here, 'push', 'origin', 'HEAD:refs/heads/main') // bez --force: wyścig kończy się odmową
    const commit = git(x.here, 'rev-parse', '--short', 'HEAD')
    writeVerdict(id, { verdict: 'approved', commit, status })
    log(`${id} na main: ${commit} (${status})`)
  } finally { release() }
}
// Zmiana statusu przez człowieka, np. po teście na telefonie.
function mark(id, status, args) {
  if (!['TODO', 'BLOCKED', 'DONE'].includes(status)) throw new Error('Status: TODO, BLOCKED albo DONE')
  const note = textFile(args, '--note-file')
  getTask(id)
  const release = lock('merge')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kanar-'))
  try {
    git(CWD, 'fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main')
    git(CWD, 'worktree', 'add', '--detach', '--quiet', tmp, 'origin/main')
    const p = path.join(tmp, 'backlog.md')
    const day = new Date().toLocaleDateString('sv-SE')
    fs.writeFileSync(p, `${setRow(fs.readFileSync(p, 'utf8'), id, status, 'człowiek').trimEnd()}\n\n### ${day} · ${id} · człowiek\n${note}\n`)
    git(tmp, 'commit', '-am', `${id}: status ${status}`)
    git(tmp, 'push', 'origin', 'HEAD:refs/heads/main')
    log(`${id}: ${status}`)
  } finally {
    spawnSync('git', ['-C', CWD, 'worktree', 'remove', '--force', tmp])
    release()
  }
}

// ---------- CLI ----------
const HELP = `flow.mjs <polecenie>
Orkiestrator:
  next                                 zadania gotowe do startu
  status                               stan uruchomionych zadań
  run Txx --brief-file <plik>          Gemini -> review -> main (czeka do końca)
  resume Txx                           wznawia przerwaną pętlę
  retry Txx --feedback-file <plik>     po decyzji człowieka: uwagi do Gemini, nowy limit poprawek
  mark Txx DONE|BLOCKED|TODO --note-file <plik>   status po decyzji człowieka
Reviewer:
  prepare Txx                          rozkłada zmiany w worktree reviewera
  approve Txx --summary-file <plik> [--status BLOCKED]
  reject Txx --feedback-file <plik>
  block Txx --reason-file <plik>`

function main([cmd, id, ...args]) {
  if (id && !/^T\d+$/.test(id)) throw new Error(`Zły identyfikator: ${id}`)
  if (cmd && !['next', 'status', 'help'].includes(cmd) && !id) throw new Error('Podaj identyfikator zadania, np. T01')
  switch (cmd) {
    case 'next': {
      const tasks = loadTasks()
      const started = new Set(states().filter((s) => s.phase !== 'done').map((s) => s.id))
      const ready = [...tasks.values()].filter((t) => t.status === 'TODO' && !started.has(t.id) && !missingDeps(t, tasks).length)
      if (!ready.length) return console.log('Brak zadań gotowych do startu. Sprawdź: status')
      return ready.forEach((t) => console.log(`${t.id}  ${t.title}\n     ${t.section.match(/\*\*Pliki:\*\*.*/)?.[0] || ''}`))
    }
    case 'status': {
      const all = states()
      if (!all.length) return console.log('Nic nie uruchomiono.')
      return all.forEach((s) => console.log(`${s.id}  ${s.phase}  runda ${s.round}, poprawki ${s.fixes}/${MAX_FIXES}${s.commit ? `  ${s.commit}` : ''}${s.phase === 'human' ? `\n     ${s.reason}` : ''}`))
    }
    case 'run': {
      const brief = textFile(args, '--brief-file')
      const release = lock('dispatch', 300)
      try {
        const { t, tasks } = getTask(id)
        if (t.status !== 'TODO') throw new Error(`${id} ma status ${t.status}`)
        const miss = missingDeps(t, tasks)
        if (miss.length) throw new Error(`${id} czeka na: ${miss.join(', ')}`)
        const old = readState(id)
        if (old && old.phase !== 'done') throw new Error(`${id} już wystartował (${old.phase}). Użyj resume albo retry.`)
        if (states().filter((s) => !['done', 'human'].includes(s.phase)).length >= MAX_PARALLEL) throw new Error(`Działa już ${MAX_PARALLEL} zadań`)
        const branch = `${id.toLowerCase()}-gemini`
        if (gitOk(CWD, 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`)) throw new Error(`Gałąź ${branch} już istnieje. Usuń ją lub zmień nazwę.`)
        const prompt = workerPrompt(t, brief)
        const worker = createWorkspace(`${id} ${t.title}`, branch, WORKER, prompt)
        fs.rmSync(path.join(root(), id), { recursive: true, force: true })
        save(id, { phase: 'worker', round: 0, fixes: 0, worker, reviewer: null })
        fs.writeFileSync(file(id, 'prompt.md'), prompt)
        log(id, 'Gemini wystartował')
      } finally { release() }
      return loop(id)
    }
    case 'resume': {
      const s = readState(id)
      if (!s || s.phase === 'done') throw new Error(`${id} nie ma czego wznawiać`)
      let phase = s.phase === 'human' ? s.resumePhase : s.phase
      if (s.phase === 'human' && phase === 'review' && readVerdict(id)?.verdict !== 'approved') {
        fs.rmSync(file(id, 'verdict.json'), { force: true })
        phase = 'review-start' // nowa recenzja zamiast starego werdyktu
      }
      save(id, { phase, reason: null })
      return loop(id)
    }
    case 'retry': {
      const s = readState(id)
      if (s?.phase !== 'human') throw new Error(`${id} nie czeka na człowieka`)
      save(id, { phase: 'fix', fixes: 0, feedback: textFile(args, '--feedback-file'), reason: null })
      return loop(id)
    }
    case 'mark': return mark(id, args[0], args)
    case 'prepare': {
      const release = lock('merge')
      try {
        const x = integrate(id)
        save(id, { reviewedTree: x.tree })
        console.log(`Gotowe do recenzji: git diff --cached\nRaport Gemini: ${path.join(worktreeOf(x.s.worker.branch), '.agent/report.md')}\n\n${x.changed.join('\n')}`)
      } finally { release() }
      return
    }
    case 'approve': return approve(id, args)
    case 'reject': reviewContext(id); return writeVerdict(id, { verdict: 'changes', text: textFile(args, '--feedback-file') })
    case 'block': reviewContext(id); return writeVerdict(id, { verdict: 'blocked', text: textFile(args, '--reason-file') })
    default: console.log(HELP)
  }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) } catch (e) { console.error(`Błąd: ${e.message}${e.stderr ? `\n${e.stderr}` : ''}`); process.exitCode = 1 }
}
