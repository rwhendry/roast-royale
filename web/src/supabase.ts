import { createClient } from '@supabase/supabase-js'

export type FighterId = 'neon' | 'sol' | 'claude'
export type Fighter = {
  id: FighterId
  name: string
  model: string
  lab: string
  color: string
  emoji: string
  tagline: string
  wins: number
  losses: number
}
export type Battle = {
  id: string
  fighter_a: FighterId
  fighter_b: FighterId
  topic: string
  status: 'queued' | 'live' | 'done'
  winner: FighterId | null
  verdict?: string | null
  round_label: string
  created_at: string
}
export type Burn = {
  id: string
  battle_id: string
  fighter: FighterId
  round: number
  text: string
  created_at: string
}
export type ArenaData = {
  fighters: Fighter[]
  battles: Battle[]
  burns: Burn[]
  scores: Record<string, number>
  voted: Set<string>
}
type Score = { burn_id: string; votes: number }
type Vote = { burn_id: string }

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
export const supabase = url && key ? createClient(url, key) : null

export function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

const voterKey = 'roast-royale-voter'
export function getVoter() {
  const id = localStorage.getItem(voterKey) || uuid()
  localStorage.setItem(voterKey, id)
  return id
}

async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = []
  const size = 500
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1)
    if (error) throw error
    if (!data?.length) return rows
    rows.push(...data)
    if (data.length < size) return rows
  }
}

export async function readArena(voter: string): Promise<ArenaData> {
  const db = supabase!
  const [fighters, battles, burns, scores, voted] = await Promise.all([
    allRows<Fighter>((from, to) => db.from('fighters').select('*').order('id').range(from, to)),
    allRows<Battle>((from, to) => db.from('battles').select('*')
      .order('created_at', { ascending: false }).order('id').range(from, to)),
    allRows<Burn>((from, to) => db.from('burns').select('*')
      .order('created_at').order('id').range(from, to)),
    allRows<Score>((from, to) => db.from('burn_scores').select('burn_id,votes').order('burn_id').range(from, to)),
    allRows<Vote>((from, to) => db.from('votes').select('burn_id').eq('voter', voter).order('burn_id').range(from, to)),
  ])

  return {
    fighters, battles, burns,
    scores: Object.fromEntries(scores.map((score) => [score.burn_id, Number(score.votes)])),
    voted: new Set(voted.map((vote) => vote.burn_id)),
  }
}

export function subscribeArena(refresh: () => void, connection: (connected: boolean) => void) {
  const db = supabase!
  const channel = db.channel('roast-royale-' + uuid())
  for (const table of ['battles', 'burns', 'votes', 'fighters']) {
    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table }, refresh)
    channel.on('postgres_changes', { event: 'UPDATE', schema: 'public', table }, refresh)
  }
  channel.subscribe((status) => {
    connection(status === 'SUBSCRIBED')
    if (status === 'SUBSCRIBED') refresh()
  })
  return () => { void db.removeChannel(channel) }
}
