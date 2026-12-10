import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, PointerEvent } from 'react'
import { demoBurn, demoLength, fighters as roster, makeDemo, topics } from './mock'
import { getVoter, readArena, subscribeArena, supabase, uuid } from './supabase'
import type { ArenaData, Battle, Burn, Fighter, FighterId } from './supabase'

const emptyArena: ArenaData = { fighters: [], battles: [], burns: [], scores: {}, voted: new Set() }
const color = (fighter: Fighter) => ({ '--fighter': fighter.color }) as CSSProperties

function useArena() {
  const [arena, setArena] = useState(() => supabase ? emptyArena : makeDemo())
  const [connected, setConnected] = useState(false)
  const [loaded, setLoaded] = useState(!supabase)
  const [readError, setReadError] = useState(false)
  const [voter] = useState(getVoter)
  const refresh = useRef<() => void>(() => undefined)
  const live = arena.battles.find((battle) => battle.status === 'live')
  const queued = live ? undefined : arena.battles.filter((battle) => battle.status === 'queued').at(-1)
  const turn = live ? arena.burns.filter((burn) => burn.battle_id === live.id).length : 0

  useEffect(() => {
    if (!supabase) return
    let active = true
    let reading = false
    let rerun = false

    async function load() {
      if (!active) return
      if (reading) {
        rerun = true
        return
      }
      reading = true
      try {
        const data = await readArena(voter)
        if (active) {
          setArena(data)
          setLoaded(true)
          setReadError(false)
        }
      } catch {
        if (active) setReadError(true)
      } finally {
        reading = false
        if (rerun && active) {
          rerun = false
          void load()
        }
      }
    }

    refresh.current = load
    const unsubscribe = subscribeArena(load, (status) => { if (active) setConnected(status) })
    void load()
    const poll = window.setInterval(load, 12_000)
    window.addEventListener('focus', load)
    return () => {
      active = false
      unsubscribe()
      window.clearInterval(poll)
      window.removeEventListener('focus', load)
    }
  }, [voter])

  useEffect(() => {
    if (supabase || (!live && !queued)) return
    const timer = window.setTimeout(() => {
      if (live && turn < demoLength) {
        const burn = demoBurn(live, turn)
        setArena((data) => ({ ...data, burns: [...data.burns, burn] }))
      } else if (live) {
        const winner = live.fighter_b
        setArena((data) => ({
          ...data,
          battles: data.battles.map((battle) => battle.id === live.id ? { ...battle, status: 'done', winner } : battle),
          fighters: data.fighters.map((fighter) => ({
            ...fighter,
            wins: fighter.wins + Number(fighter.id === winner),
            losses: fighter.losses + Number(fighter.id === live.fighter_a),
          })),
        }))
      } else if (queued) {
        setArena((data) => ({
          ...data,
          battles: data.battles.map((battle) => battle.id === queued.id ? { ...battle, status: 'live' } : battle),
        }))
      }
    }, live ? 5_000 : 2_500)
    return () => window.clearTimeout(timer)
  }, [live, queued, turn])

  return { arena, setArena, live, connected, loaded, readError, voter, refresh }
}

function FighterCard({ fighter, onPick }: { fighter: Fighter; onPick: () => void }) {
  return (
    <button className="fighter-card" type="button" style={color(fighter)} onClick={onPick} aria-label={fighter.name + ', select for battle'}>
      <div className="portrait">
        <span className="portrait-name" aria-hidden="true">{fighter.name}</span>
        <span className="avatar" aria-hidden="true">{fighter.emoji}</span>
        <span className="record">{fighter.wins}W / {fighter.losses}L</span>
      </div>
      <div className="fighter-bio">
        <span className="fighter-name">{fighter.name}</span>
        <span className="lab">{fighter.lab} / {fighter.model}</span>
        <span className="tagline">{fighter.tagline}</span>
      </div>
    </button>
  )
}

function Heat({ fighter, votes, max }: { fighter: Fighter; votes: number; max: number }) {
  return (
    <div className="heat" style={color(fighter)}>
      <div className="combatant"><span aria-hidden="true">{fighter.emoji}</span> {fighter.name}</div>
      <div className="heat-label"><span>HEAT</span><strong>{votes} 🔥</strong></div>
      <meter min={0} max={max} value={votes} aria-label={fighter.name + ' heat'} />
    </div>
  )
}

const storyDuration = 7_000
const storyTail = Symbol('story tail')

function StoryBurn({ burn, previous, votes, voted, pending, onVote }: {
  burn: Burn; previous?: Burn; votes: number; voted: boolean; pending: boolean; onVote: () => void
}) {
  const [reaction, setReaction] = useState({ votes, burst: 0 })
  if (reaction.votes !== votes) {
    setReaction({ votes, burst: reaction.burst + Number(votes > reaction.votes) })
  }
  const words = burn.text.split(/(\s+)/)
  const cadence = Math.min(55, 3800 / Math.max(1, words.length))

  return (
    <>
      {previous && <p className="story-reply">replying to: {previous.text}</p>}
      <div className="story-scroll" tabIndex={0} aria-label="Burn text">
        <p className="story-burn">
          <span className="sr-only">{burn.text}</span>
          <span aria-hidden="true">{words.map((word, i) => i % 2 ? word : (
            <span key={i} className="story-word" style={{ animationDelay: 120 + i / 2 * cadence + 'ms' }}>{word}</span>
          ))}</span>
        </p>
      </div>
      <div className="story-vote">
        {reaction.burst > 0 && <span className="story-reactions" key={reaction.burst} aria-hidden="true">
          <i>🔥</i><i>💀</i><i>😭</i>
        </span>}
        <button className="vote" type="button" onClick={onVote} disabled={voted || pending} aria-pressed={voted}>
          <span>{voted ? '✓ BURNED' : '🔥 BURN'}</span><strong>{votes}</strong>
        </button>
      </div>
    </>
  )
}

function StoryKnockout({ winner, verdict }: { winner?: Fighter; verdict?: string | null }) {
  return (
    <>
      <div className="confetti" aria-hidden="true">
        {Array.from({ length: 24 }, (_, i) => (
          <i key={i} style={{
            '--x': ((i * 67) % 101) + '%',
            '--delay': ((i * 7) % 13) * 32 + 'ms',
            '--spin': (i % 2 ? 1 : -1) * (185 + i * 12) + 'deg',
            '--piece': [winner?.color, '#ffb000', '#fff3d9', '#ff528b'][i % 4],
          } as CSSProperties}>{i % 6 === 0 ? '🔥' : ''}</i>
        ))}
      </div>
      <div className="story-scroll" tabIndex={0} aria-label="Battle result">
        <div className="story-result">
          <span>K.O.!</span>
          {winner && <><span className="story-winner" aria-hidden="true">{winner.emoji}</span><strong>{winner.name} WINS</strong></>}
          {verdict && <figure><figcaption>Kopitiam uncle says:</figcaption><blockquote>“{verdict}”</blockquote></figure>}
        </div>
      </div>
    </>
  )
}

function BattleStory({ battle, burns, fighter, score, voted, pending, onVote }: {
  battle: Battle; burns: Burn[]; fighter: (id: FighterId) => Fighter
  score: (burn: Burn) => number; voted: (burn: Burn) => boolean
  pending: Set<string>; onVote: (burn: Burn) => void
}) {
  const latest = burns.at(-1)
  const latestId = latest?.id
  const [cursor, setCursor] = useState({
    id: (battle.status === 'live' ? latestId : burns[0]?.id) ?? storyTail,
    latestId,
  })
  // Keep a viewer on the same burn when they are reading back through the story.
  const follow = cursor.id === storyTail || cursor.id === cursor.latestId
  const activeId = cursor.latestId !== latestId && follow ? latestId ?? storyTail : cursor.id
  if (cursor.latestId !== latestId) setCursor({ id: activeId, latestId })

  const burnIndex = burns.findIndex((burn) => burn.id === activeId)
  const index = burnIndex === -1 ? burns.length : burnIndex
  const burn = burns[index]
  const previous = burns[index - 1]
  const knockout = !burn && battle.status === 'done'
  const timed = Boolean(burn) || knockout
  const winner = battle.winner ? fighter(battle.winner) : undefined
  const nextSpeaker = latest?.fighter === battle.fighter_a ? battle.fighter_b : battle.fighter_a
  const speaker = burn ? fighter(burn.fighter) : knockout && winner ? winner : fighter(nextSpeaker)
  const opponent = fighter(speaker.id === battle.fighter_a ? battle.fighter_b : battle.fighter_a)
  const round = burn?.round ?? (latest ? latest.round + Number(latest.fighter === battle.fighter_b) : 1)
  const slideKey = burn?.id ?? battle.status
  const nextId = burn ? burns[index + 1]?.id ?? storyTail : undefined
  const previousId = previous?.id
  const [playing, setPlaying] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [visible, setVisible] = useState(false)
  const [held, setHeld] = useState(false)
  const [full, setFull] = useState(false)
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setFull(false) }
    function onFs() { if (!document.fullscreenElement) setFull(false) }
    document.addEventListener('keydown', onKey)
    document.addEventListener('fullscreenchange', onFs)
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('fullscreenchange', onFs) }
  }, [])
  useEffect(() => {
    document.body.classList.toggle('story-open', full)
  }, [full])
  function toggleFull() {
    const next = !full
    setFull(next)
    try {
      if (next) void document.documentElement.requestFullscreen?.().catch(() => {})
      else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    } catch { /* ignore */ }
  }
  const paused = !playing || held || !visible
  const story = useRef<HTMLElement>(null)
  const fill = useRef<HTMLSpanElement>(null)
  const clock = useRef({ slideKey, elapsed: 0 })
  const press = useRef<{ id: number; x: number; y: number; at: number; moved: boolean } | null>(null)

  useEffect(() => {
    const card = story.current
    if (!card) return
    let intersecting = false
    function syncVisibility() {
      setVisible(intersecting && !document.hidden)
    }
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = entry.intersectionRatio >= 0.25
      syncVisibility()
    }, { threshold: 0.25 })
    observer.observe(card)
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    function syncMotion(event: MediaQueryListEvent) {
      if (event.matches) setPlaying(false)
    }
    motion.addEventListener('change', syncMotion)
    document.addEventListener('visibilitychange', syncVisibility)
    return () => {
      observer.disconnect()
      motion.removeEventListener('change', syncMotion)
      document.removeEventListener('visibilitychange', syncVisibility)
    }
  }, [])

  useEffect(() => {
    if (clock.current.slideKey !== slideKey) clock.current = { slideKey, elapsed: 0 }
    if (paused || !timed) return
    const timer = clock.current
    let last = performance.now()
    let frame = 0
    function tick(now: number) {
      timer.elapsed = Math.min(storyDuration, timer.elapsed + Math.max(0, now - last))
      last = now
      if (fill.current) fill.current.style.transform = 'scaleX(' + timer.elapsed / storyDuration + ')'
      if (timer.elapsed < storyDuration) frame = requestAnimationFrame(tick)
      else if (nextId !== undefined) setCursor({ id: nextId, latestId })
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [slideKey, paused, nextId, latestId, timed])

  function go(id: typeof activeId | undefined) {
    if (id !== undefined) setCursor({ id, latestId })
  }

  function startPress(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('button')) return
    press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now(), moved: false }
    // Keep receiving the gesture if a realtime update replaces the slide mid-press.
    event.currentTarget.setPointerCapture(event.pointerId)
    setHeld(true)
  }

  function movePress(event: PointerEvent<HTMLElement>) {
    const start = press.current
    if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
      start.moved = true
    }
  }

  function endPress(event: PointerEvent<HTMLElement>) {
    const start = press.current
    if (start?.id !== event.pointerId) return
    press.current = null
    setHeld(false)
    if (event.type !== 'pointerup' || start.moved || performance.now() - start.at >= 250) return
    const { left, width, top, bottom } = event.currentTarget.getBoundingClientRect()
    if (event.clientX < left || event.clientX > left + width || event.clientY < top || event.clientY > bottom) return
    go(event.clientX < left + width / 2 ? previousId : nextId)
  }

  return (
    <>
    {!full && <button type="button" className="story-launch" onClick={toggleFull}>📺 WATCH FULLSCREEN</button>}
    <article className={'story' + (full ? ' story-full' : '')} aria-label="Battle story" ref={story} style={color(speaker)}
      data-paused={held || !visible} data-waiting={!timed} onPointerDown={startPress} onPointerMove={movePress}
      onPointerUp={endPress} onPointerCancel={endPress} onLostPointerCapture={endPress}
      onContextMenu={(event) => { if (press.current) event.preventDefault() }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          go(event.key === 'ArrowLeft' ? previousId : nextId)
        }
      }}>
      <div className="story-progress" aria-hidden="true">
        {[...burns.map(({ id }) => id), 'story-tail'].map((id, i) => (
          <span className="story-segment" key={id} data-state={i < index ? 'past' : i === index ? 'current' : 'ahead'}>
            <span key={i === index ? slideKey : undefined} ref={i === index ? fill : undefined} />
          </span>
        ))}
      </div>
      <header className="story-header">
        <span className="story-avatar" aria-hidden="true">{speaker.emoji}</span>
        <div className="story-byline">
          <div><strong>{speaker.name}</strong><span>{knockout ? 'Final' : 'Round ' + round}</span></div>
          <small>vs {opponent.name}</small>
        </div>
        <button className="story-control" type="button" onClick={toggleFull}
          aria-label={full ? 'Exit fullscreen' : 'Fullscreen'}>{full ? '✕' : '⛶'}</button>
        <button className="story-control" type="button" onClick={() => setPlaying(!playing)}
          aria-label={playing ? 'Pause autoplay' : 'Resume autoplay'}>{playing ? 'Ⅱ' : '▶'}</button>
      </header>
      <div className="story-slide" key={slideKey} data-kind={burn ? 'burn' : knockout ? 'ko' : 'wait'}>
        {(burn || knockout) && <>
          <span className="story-flash" aria-hidden="true" />
          <span className="story-ghost" aria-hidden="true">{speaker.emoji}</span>
          <span className="story-boom" aria-hidden="true">
            {['🔥', '💀', '😭', '💥', '🔥', '😂', '💀', '🌶️', '🔥', '💥'].map((e, i) => (
              <i key={i} style={{ '--a': i * 36 + 'deg', '--d': i * 25 + 'ms' } as CSSProperties}>{e}</i>
            ))}
          </span>
          {burn && <span className="story-stamp" aria-hidden="true">{['WALAO!', 'KENA!', 'SIA!', 'OOF!', 'SHIOK!', 'ALAMAK!'][index % 6]}</span>}
        </>}
        {burn ? <StoryBurn burn={burn} previous={previous} votes={score(burn)} voted={voted(burn)}
          pending={pending.has(burn.id)} onVote={() => onVote(burn)} />
          : knockout ? <StoryKnockout winner={winner} verdict={battle.verdict} />
            : <div className="story-waiting" role="status">
              <span className="story-dots" aria-hidden="true"><i /><i /><i /></span>
              <p>{speaker.name} is cooking…</p>
            </div>}
      </div>
      <footer className="story-controls">
        <button className="story-control" type="button" onClick={() => go(previousId)} disabled={previousId === undefined} aria-label="Previous slide">‹</button>
        <button className="story-control" type="button" onClick={() => go(nextId)} disabled={nextId === undefined} aria-label="Next slide">›</button>
      </footer>
    </article>
    </>
  )
}

export default function App() {
  const { arena, setArena, live, connected, loaded, readError, voter, refresh } = useArena()
  const [first, setFirst] = useState<FighterId>('neon')
  const [second, setSecond] = useState<FighterId>('claude')
  const [topic, setTopic] = useState(topics[0])
  const [submitting, setSubmitting] = useState(false)
  const [formStatus, setFormStatus] = useState('')
  const [voteError, setVoteError] = useState('')
  const [pending, setPending] = useState<Set<string>>(new Set())
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set())
  const voteLocks = useRef(new Set<string>())
  const submitLock = useRef(false)
  const fighters = roster.map((fallback) =>
    arena.fighters.find((f) => f.id === fallback.id) ?? { ...fallback, wins: 0, losses: 0 },
  )
  const fighter = (id: FighterId) => fighters.find((f) => f.id === id)!
  const selected = live ?? arena.battles.find((battle) => battle.status === 'done') ?? arena.battles[0]
  const burns = arena.burns.filter((burn) => burn.battle_id === selected?.id)
  const score = (burn: Burn) => arena.scores[burn.id] ?? 0
  const heat = (id: FighterId) => burns.reduce((sum, burn) => sum + (burn.fighter === id ? score(burn) : 0), 0)
  const heatA = selected ? heat(selected.fighter_a) : 0
  const heatB = selected ? heat(selected.fighter_b) : 0
  const heatMax = Math.max(10, heatA, heatB)
  const ranked = [...arena.burns].sort((a, b) => score(b) - score(a))
  const past = arena.battles.filter((battle) => battle.status === 'done')
  const waiting = arena.battles.filter((battle) => battle.status === 'queued').length

  function pickFirst(id: FighterId) {
    setFirst(id)
    if (id === second) setSecond(first)
  }

  async function vote(burn: Burn) {
    const id = burn.id
    if (voteLocks.current.has(id) || confirmed.has(id) || arena.voted.has(id)) return
    voteLocks.current.add(id)
    setPending((previous) => new Set(previous).add(id))
    setVoteError('')
    try {
      if (supabase) {
        const { error } = await supabase.from('votes').insert({ id: uuid(), burn_id: id, voter, created_at: new Date().toISOString() })
        if (error && error.code !== '23505') throw error
        setConfirmed((previous) => new Set(previous).add(id))
        refresh.current()
      } else {
        setArena((data) => ({
          ...data,
          voted: new Set(data.voted).add(id),
          scores: { ...data.scores, [id]: (data.scores[id] ?? 0) + 1 },
        }))
      }
    } catch {
      setVoteError('Vote failed. Tap BURN to retry.')
    } finally {
      voteLocks.current.delete(id)
      setPending((previous) => {
        const next = new Set(previous)
        next.delete(id)
        return next
      })
    }
  }

  async function queueBattle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitLock.current || !topic.trim() || first === second) return
    submitLock.current = true
    setSubmitting(true)
    setFormStatus('')
    const battle: Battle = {
      id: uuid(), fighter_a: first, fighter_b: second, topic: topic.trim(),
      status: 'queued', winner: null, round_label: 'EXHIBITION', created_at: new Date().toISOString(),
    }
    try {
      if (supabase) {
        const { error } = await supabase.from('battles').insert(battle)
        if (error) throw error
        refresh.current()
      } else {
        setArena((data) => ({ ...data, battles: [battle, ...data.battles] }))
      }
      setFormStatus(fighter(first).name + ' vs ' + fighter(second).name + ' queued.')
    } catch {
      setFormStatus('Couldn’t queue the battle. Try again.')
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="top-inner">
          <a className="brand" href="#top"><span aria-hidden="true">🔥</span> ROAST ROYALE</a>
          <nav aria-label="Sections"><a href="#arena">Arena</a><a href="#start">Start a fight</a><a href="#history">Bracket</a></nav>
          <span className={'mode' + (supabase && connected && !readError ? ' online' : '')}>
            <i />{supabase ? readError ? 'SYNC ERROR' : connected ? 'REALTIME' : 'CONNECTING' : 'DEMO MODE'}
          </span>
        </div>
      </header>

      <main id="top">
        <section className="hero" aria-labelledby="title">
          <div className="hero-art" aria-hidden="true" />
          <div className="wrap hero-inner">
            <div className="event-label"><span /> SUPABASE BUILDER DAY · SINGAPORE <span /></div>
            <div className="ticker" aria-hidden="true"><div>KOPI-O KOSONG ☕ · CHOPE WITH TISSUE PACKET 🧻 · MRT DELAY AGAIN 🚇 · WALAO EH 😤 · BO JIO 😒 · SHIOK AH 🤤 · $8 NASI LEMAK 💸 · KIASU MODE ON 🏃 · KOPI-O KOSONG ☕ · CHOPE WITH TISSUE PACKET 🧻 · MRT DELAY AGAIN 🚇 · WALAO EH 😤 · BO JIO 😒 · SHIOK AH 🤤 · $8 NASI LEMAK 💸 · KIASU MODE ON 🏃 ·</div></div>
            <h1 id="title"><span>ROAST</span> <span>ROYALE</span></h1>
            <p className="subtitle">Neon vs Sol vs Claude. Three AIs, one kopitiam table, zero chill lah.</p>
            <div className="lineup-label"><span /> CHOPE YOUR FIGHTER <span /></div>
            <div className="lineup">
              {fighters.map((f) => <FighterCard key={f.id} fighter={f} onPick={() => {
                pickFirst(f.id)
                document.getElementById('start')?.scrollIntoView()
                document.getElementById('fighter-a')?.focus({ preventScroll: true })
              }} />)}
            </div>
          </div>
        </section>

        <div className="wrap content">
          <section id="arena" aria-labelledby="arena-title">
            <div className="section-heading">
              <h2 id="arena-title">LIVE AT THE KOPITIAM</h2>
              <span className={'status-tag ' + (selected?.status ?? 'queued')}>
                <i />{selected?.status === 'live' ? 'LIVE NOW' : selected?.status === 'done' ? 'COMPLETE' : selected ? 'QUEUED' : 'STANDBY'}
              </span>
            </div>
            {selected ? (
              <div className="arena" key={selected.id}>
                <div className="arena-topic"><span>{selected.round_label}</span><h3>{selected.topic}</h3></div>
                <div className="matchup" style={{
                  '--left-color': fighter(selected.fighter_a).color,
                  '--right-color': fighter(selected.fighter_b).color,
                } as CSSProperties}>
                  <Heat fighter={fighter(selected.fighter_a)} votes={heatA} max={heatMax} />
                  <div className="vs" aria-label="versus">VS</div>
                  <Heat fighter={fighter(selected.fighter_b)} votes={heatB} max={heatMax} />
                </div>
                {selected.status === 'queued' ? <p className="empty">In the queue, like Sunday chicken rice.</p> : (
                  <BattleStory battle={selected} burns={burns} fighter={fighter} score={score}
                    voted={(burn) => arena.voted.has(burn.id) || confirmed.has(burn.id)}
                    pending={pending} onVote={(burn) => void vote(burn)} />
                )}
                {voteError && <p className="empty" role="alert">{voteError}</p>}
              </div>
            ) : <p className="empty panel">{readError ? 'Couldn’t load the arena. Reconnecting…' : loaded ? 'Table still empty. Start a fight below lah.' : 'Loading the arena…'}</p>}
          </section>

          <section id="start" aria-labelledby="start-title">
            <div className="section-heading"><h2 id="start-title">START A FIGHT</h2>{waiting > 0 && <span className="status-tag queued">{waiting} QUEUED</span>}</div>
            <form className="challenge panel" onSubmit={queueBattle}>
              <div className="pickers">
                <label>Fighter 1
                  <select id="fighter-a" style={color(fighter(first))} value={first} onChange={(event) => pickFirst(event.target.value as FighterId)}>
                    {fighters.map((f) => <option key={f.id} value={f.id}>{f.emoji} {f.name}</option>)}
                  </select>
                </label>
                <label>Fighter 2
                  <select style={color(fighter(second))} value={second} onChange={(event) => setSecond(event.target.value as FighterId)}>
                    {fighters.map((f) => <option key={f.id} value={f.id} disabled={f.id === first}>{f.emoji} {f.name}</option>)}
                  </select>
                </label>
              </div>
              <label>Roast topic
                <input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={160} placeholder="Give them something to roast…" required />
              </label>
              <div className="presets" aria-label="Preset topics">
                {topics.map((preset) => <button type="button" key={preset} aria-pressed={topic === preset} onClick={() => setTopic(preset)}>{preset}</button>)}
              </div>
              <div className="form-actions">
                <button type="submit" className="queue" disabled={submitting || !topic.trim()}>🔥 {submitting ? 'ORDERING…' : 'ORDER UP, BOSS'}</button>
                <span role="status">{formStatus}</span>
              </div>
            </form>
          </section>

          <div className="archive">
            <section id="history" aria-labelledby="history-title">
              <div className="section-heading"><h2 id="history-title">WHO KENA ALREADY</h2></div>
              <div className="panel history">
                {past.length === 0 && <p className="empty">Nobody kena roasted yet. Wait ah.</p>}
                {past.map((battle) => {
                  const best = ranked.find((burn) => burn.battle_id === battle.id)
                  return (
                    <article key={battle.id}>
                      <div className="archive-meta"><span>{battle.round_label}</span>{battle.winner && <strong style={color(fighter(battle.winner))}>{fighter(battle.winner).name} WINS</strong>}</div>
                      <h3>{fighter(battle.fighter_a).name} vs {fighter(battle.fighter_b).name}</h3>
                      <p>{battle.topic}</p>
                      {best && <blockquote>“{best.text}” <cite>{fighter(best.fighter).name} · 🔥 {score(best)}</cite></blockquote>}
                    </article>
                  )
                })}
              </div>
            </section>
            <section aria-labelledby="flame-title">
              <div className="section-heading"><h2 id="flame-title">HALL OF SHIOK</h2></div>
              <div className="panel flame">
                {ranked.length === 0 && <p className="empty">No burns yet. Bo jio.</p>}
                <ol>
                  {ranked.slice(0, 5).map((burn) => (
                    <li key={burn.id} style={color(fighter(burn.fighter))}>
                      <div><q>{burn.text}</q><span>{fighter(burn.fighter).name} · 🔥 {score(burn)}</span></div>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          </div>
        </div>
      </main>
      <footer><div className="wrap">Powered by Supabase Realtime + Postgres · fighters invoked live via their CLIs · made in SG 🇸🇬</div></footer>
    </>
  )
}
