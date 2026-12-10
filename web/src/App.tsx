import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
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

function BurnCard({ burn, fighter, active, right, votes, voted, pending, onVote }: {
  burn: Burn; fighter: Fighter; active: boolean; right: boolean
  votes: number; voted: boolean; pending: boolean; onVote: () => void
}) {
  const [length, setLength] = useState(0)
  const animate = active && !window.matchMedia('(prefers-reduced-motion: reduce)').matches

  useEffect(() => {
    if (!animate) return
    const start = performance.now()
    const cadence = Math.min(17, 2200 / Math.max(1, burn.text.length))
    let frame = 0
    function tick(now: number) {
      const next = Math.min(burn.text.length, Math.floor((now - start) / cadence))
      setLength(next)
      if (next < burn.text.length) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [animate, burn.text])

  const typing = animate && length < burn.text.length
  return (
    <article className={'burn ' + (right ? 'burn-right ' : '') + (active ? 'impact' : '')} style={color(fighter)}>
      {active && <span className="burst" aria-hidden="true"><i>🔥</i><i>💀</i><i>😭</i></span>}
      <div className="burn-meta"><strong>{fighter.emoji} {fighter.name}</strong><span>ROUND {burn.round}</span></div>
      <p className={'burn-text' + (typing ? ' typing' : '')}>
        <span className="sr-only">{burn.text}</span>
        <span className="text-sizer" aria-hidden="true">{burn.text}</span>
        <span className="typed-text" aria-hidden="true">{typing ? burn.text.slice(0, length) : burn.text}</span>
      </p>
      <button className="vote" type="button" onClick={onVote} disabled={voted || pending} aria-pressed={voted}>
        <span>{voted ? '✓ BURNED' : '🔥 BURN'}</span><strong>{votes}</strong>
      </button>
    </article>
  )
}

function Knockout({ winner }: { winner: Fighter }) {
  return (
    <div className="knockout" style={color(winner)} role="status">
      <div className="confetti" aria-hidden="true">
        {Array.from({ length: 30 }, (_, i) => (
          <i key={i} style={{
            '--x': ((i * 67) % 101) + '%',
            '--delay': ((i * 7) % 13) * 32 + 'ms',
            '--spin': (i % 2 ? 1 : -1) * (185 + i * 12) + 'deg',
            '--piece': [winner.color, '#ffb000', '#fff3d9', '#ff528b'][i % 4],
          } as CSSProperties}>{i % 6 === 0 ? '🔥' : ''}</i>
        ))}
      </div>
      <span className="ko-label">K.O.!</span><strong>{winner.name} WINS</strong>
    </div>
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
  const transcript = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const followBurns = useRef(true)
  const fighters = roster.map((fallback) =>
    arena.fighters.find((f) => f.id === fallback.id) ?? { ...fallback, wins: 0, losses: 0 },
  )
  const fighter = (id: FighterId) => fighters.find((f) => f.id === id)!
  const selected = live ?? arena.battles.find((battle) => battle.status === 'done') ?? arena.battles[0]
  const burns = arena.burns.filter((burn) => burn.battle_id === selected?.id)
  const latest = burns.at(-1)
  const score = (burn: Burn) => arena.scores[burn.id] ?? 0
  const heat = (id: FighterId) => burns.reduce((sum, burn) => sum + (burn.fighter === id ? score(burn) : 0), 0)
  const heatA = selected ? heat(selected.fighter_a) : 0
  const heatB = selected ? heat(selected.fighter_b) : 0
  const heatMax = Math.max(10, heatA, heatB)
  const ranked = [...arena.burns].sort((a, b) => score(b) - score(a))
  const past = arena.battles.filter((battle) => battle.status === 'done')
  const waiting = arena.battles.filter((battle) => battle.status === 'queued').length

  useEffect(() => {
    followBurns.current = true
  }, [selected?.id])

  useEffect(() => {
    const list = transcript.current
    if (list && followBurns.current) list.scrollTop = list.scrollHeight
    if (!latest?.id || selected?.status !== 'live' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const shake = stage.current?.animate(
      [0, -3, 3, -2, 0].map((x) => ({ transform: 'translateX(' + x + 'px)' })),
      { duration: 290, easing: 'ease-out' },
    )
    return () => shake?.cancel()
  }, [selected?.id, selected?.status, latest?.id])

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
              <div className="arena" key={selected.id} ref={stage}>
                <div className="arena-topic"><span>{selected.round_label}</span><h3>{selected.topic}</h3></div>
                <div className="matchup" style={{
                  '--left-color': fighter(selected.fighter_a).color,
                  '--right-color': fighter(selected.fighter_b).color,
                } as CSSProperties}>
                  <Heat fighter={fighter(selected.fighter_a)} votes={heatA} max={heatMax} />
                  <div className="vs" aria-label="versus">VS</div>
                  <Heat fighter={fighter(selected.fighter_b)} votes={heatB} max={heatMax} />
                  {selected.status === 'done' && selected.winner && <Knockout winner={fighter(selected.winner)} />}
                </div>
                {burns.length > 0 ? (
                  <div className="transcript" ref={transcript} aria-label="Battle transcript" tabIndex={0} onScroll={(event) => {
                    const list = event.currentTarget
                    followBurns.current = list.scrollHeight - list.clientHeight - list.scrollTop < 28
                  }}>
                    {burns.map((burn) => (
                      <BurnCard key={burn.id} burn={burn} fighter={fighter(burn.fighter)}
                        active={burn.id === latest?.id && selected.status === 'live'} right={burn.fighter === selected.fighter_b}
                        votes={score(burn)} voted={arena.voted.has(burn.id) || confirmed.has(burn.id)}
                        pending={pending.has(burn.id)} onVote={() => void vote(burn)} />
                    ))}
                  </div>
                ) : <p className="empty">{selected.status === 'queued' ? 'In the queue, like Sunday chicken rice.' : selected.status === 'live' ? 'Waiting for the first burn…' : 'No burns recorded.'}</p>}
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
