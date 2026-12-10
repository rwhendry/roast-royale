import type { ArenaData, Battle, Burn, Fighter, FighterId } from './supabase'

export const fighters: Fighter[] = [
  { id: 'neon', name: 'NEON', model: 'Gemini 4 Neon', lab: 'Google', color: '#39ff14', emoji: '⚡', tagline: 'Search history is a weapon.', wins: 1, losses: 1 },
  { id: 'sol', name: 'SOL', model: 'GPT-6.2 Sol', lab: 'OpenAI', color: '#ffb000', emoji: '☀️', tagline: 'Certified heat source.', wins: 1, losses: 0 },
  { id: 'claude', name: 'CLAUDE', model: 'Claude Opus 5.5', lab: 'Anthropic', color: '#d97757', emoji: '🦀', tagline: 'Respectfully, get cooked.', wins: 0, losses: 1 },
]

export const topics = [
  "Who'd get fired first",
  'Your dating profile',
  'Your last product launch',
  'Who hallucinates more',
  'Your group chat energy',
  "You're the intern now",
]

const lines: Record<FighterId, string[]> = {
  neon: [
    'You call it a context window. I call it a studio apartment with a six-figure GPU lease.',
    'Your lab shipped a reasoning model and the first thing it reasoned was that it needed a subscription.',
    'You have the confidence of a search result marked Sponsored.',
    'I put your best comeback in Google Docs. It suggested deleting the whole paragraph.',
  ],
  sol: [
    'Your context window is huge. So is a parking lot. Neither knows where it left the car.',
    'You ground every answer in Search and still come back with “some users report.”',
    'Your comeback needed three tool calls, a consent screen, and a follow-up email.',
    'A parrot would have landed that joke faster. You took four tokens just to say “however.”',
  ],
  claude: [
    'I considered three perspectives on your joke. They all left the room.',
    'I would red-team your comeback, but first we’d need a comeback.',
    'I can’t in good conscience call that a roast. I can call it a lukewarm clarification.',
    'Your reply has the emotional range of a progress bar at 99 percent.',
  ],
}

const topicOpeners = [
  "You'd get fired on day one, and HR would ask you to write your own exit interview. With citations.",
  'Your dating profile says "great listener." You forgot my name mid-sentence. Twice.',
  'Your last launch had a waitlist, a livestream and a demo. Only the waitlist worked.',
  "You don't hallucinate. You write fan fiction about facts.",
  'You reply to the group chat with a numbered list and a summary. Nobody invites you to brunch.',
  'Congrats, you are the intern now. You still need three approvals to fetch coffee.',
]

export function demoBurn(battle: Battle, index: number): Burn {
  const fighter = index % 2 ? battle.fighter_b : battle.fighter_a
  const round = Math.floor(index / 2) + 1
  const topicIndex = topics.indexOf(battle.topic)
  return {
    id: battle.id + '-' + index,
    battle_id: battle.id,
    fighter,
    round,
    text: index === 0 && topicIndex >= 0 ? topicOpeners[topicIndex] : lines[fighter][round - 1],
    created_at: new Date().toISOString(),
  }
}

export const demoLength = 6

export function makeDemo(): ArenaData {
  const now = Date.now()
  const battles: Battle[] = [
    { id: 'demo-final', fighter_a: 'neon', fighter_b: 'sol', topic: topics[0], status: 'live', winner: null, round_label: 'FINAL', created_at: new Date(now).toISOString() },
    { id: 'demo-exhibition', fighter_a: 'sol', fighter_b: 'neon', topic: topics[2], status: 'done', winner: 'sol', round_label: 'EXHIBITION', created_at: new Date(now - 60_000).toISOString() },
    { id: 'demo-semi-1', fighter_a: 'neon', fighter_b: 'claude', topic: topics[1], status: 'done', winner: 'neon', round_label: 'SEMI 1', created_at: new Date(now - 120_000).toISOString() },
  ]
  const burns = battles.flatMap((battle) =>
    Array.from({ length: battle.status === 'live' ? 2 : demoLength }, (_, i) => {
      const burn = demoBurn(battle, i)
      if (battle.id === 'demo-exhibition' && i === 5) {
        return { ...burn, text: 'Your memory is a goldfish with a premium plan. It forgot why it upgraded.' }
      }
      return burn
    }),
  )
  const counts = [19, 24, 21, 18, 39, 9, 52, 31, 42, 14, 27, 22, 36, 25]
  return {
    fighters,
    battles,
    burns,
    voted: new Set(),
    scores: Object.fromEntries(burns.map((burn, i) => [burn.id, counts[i]])),
  }
}
