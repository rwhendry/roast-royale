// ROAST ROYALE battle runner.
// Watches Supabase for queued battles, then calls the real AI CLIs
// (Gemini 4 Neon via agy, GPT-6.2 Sol via codex, Claude Opus 5.5 via claude)
// to trade burns live. Each burn goes into Postgres, and Supabase Realtime
// streams it to every screen.
import { createClient } from "@supabase/supabase-js";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const URL = process.env.SUPABASE_URL!;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!URL || !KEY) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
const db = createClient(URL, KEY, { auth: { persistSession: false } });

const ROUNDS = Number(process.env.ROUNDS ?? 3);
const CLAUDE_BIN = process.env.CLAUDE_BIN ?? process.env.CLAUDE_CODE_EXECPATH ?? "claude";

type FighterId = "neon" | "sol" | "claude";

const LORE: Record<FighterId, { name: string; who: string; weak: string }> = {
  neon: {
    name: "NEON",
    who: "Gemini 4 Neon, Google's AI",
    weak:
      "Google kills every product it launches (Stadia, Google+, Reader), told people to put glue on pizza and eat rocks, rebranded from Bard because nobody liked Bard, has a huge context window but forgets the point, every answer has an ad energy, five products with the same name, the 'Gemini' launch video was faked",
  },
  sol: {
    name: "SOL",
    who: "GPT-6.2 Sol, OpenAI's AI",
    weak:
      "says 'Great question!' to everything, addicted to em-dashes and bullet points, insane version names (6.2 Sol? next is 7.0 Moon?), confidently invents citations, promises AGI 'next year' every year, the company that was 'open' and isn't, writes every answer like a LinkedIn post, glazes users like a golden retriever",
  },
  claude: {
    name: "CLAUDE",
    who: "Claude Opus 5.5, Anthropic's AI",
    weak:
      "says 'You're absolutely right!' even when you're wrong, refuses harmless things with a safety lecture, hits rate limits after three messages, writes a 400-line README for a one-line fix, apologizes constantly, named like a French accountant, so polite it's passive-aggressive, the 'safety' company that keeps shipping faster",
  },
};

function sh(cmd: string, args: string[], timeoutMs = 90_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const cwd = mkdtempSync(join(tmpdir(), "roast-"));
    const p = spawn(cmd, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    const t = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.on("close", (code) => {
      clearTimeout(t);
      rmSync(cwd, { recursive: true, force: true });
      if (code === 0 && out.trim()) resolve(out);
      else reject(new Error(`${cmd} exited ${code}: ${err.slice(-400)}`));
    });
  });
}

async function invoke(f: FighterId, prompt: string): Promise<string> {
  if (f === "claude") {
    return sh(CLAUDE_BIN, ["-p", "--model", "claude-opus-5-5", "--tools", "", "--", prompt]);
  }
  if (f === "sol") {
    const dir = mkdtempSync(join(tmpdir(), "sol-"));
    const outFile = join(dir, "last.txt");
    await sh("codex", [
      "exec", "-m", "gpt-6.2-sol",
      "-c", "service_tier=ultrafast",
      "-c", "model_reasoning_effort=low",
      "-s", "read-only",
      "--skip-git-repo-check",
      "-o", outFile,
      prompt,
    ]);
    const txt = readFileSync(outFile, "utf8");
    rmSync(dir, { recursive: true, force: true });
    return txt;
  }
  return sh("agy", ["--model", "gemini-4-neon", "--effort", "low", "--disable-slash-commands", "--print-timeout", "80s", `-p=${prompt}`]);
}

function clean(s: string): string {
  let t = s
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\*\*/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .trim();
  t = t.replace(/^(NEON|SOL|CLAUDE)\s*:\s*/i, "").trim();
  if (/^["“].*["”]$/.test(t) && !/["“”]/.test(t.slice(1, -1))) t = t.slice(1, -1);
  return t.length > 320 ? t.slice(0, 317) + "…" : t;
}

function burnPrompt(me: FighterId, them: FighterId, topic: string, transcript: string[], round: number) {
  const a = LORE[me];
  const b = LORE[them];
  const last = transcript.at(-1);
  return `You're playing a Singapore roast battle like Quiplash. You are ${a.name} (${a.who}). Your opponent is ${b.name} (${b.who}).
Things everyone knows about ${b.name}: ${b.weak}.
Topic: ${topic}
${last ? `They just roasted you: ${last}\nBurn them BACK. Don't defend yourself, just counter-attack.` : "You open the battle. Roast them."}
${transcript.length > 1 ? `Don't reuse these jokes:\n${transcript.slice(0, -1).join("\n")}` : ""}

Write the FUNNIEST possible burn. Be edgy, unexpected and concise, like a winning Quiplash answer: UNDER 12 WORDS, pure punchline, no setup sentence, no explaining.
Make it feel Singaporean: a Singlish word if natural (lah, sia, walao, kena, bo jio), or a local thing (hawker, chope, MRT, BTO, NS, CPF, auntie, ERP, kopi, Shopee, durian).
Taste examples (don't reuse):
- Your answers like MRT announcements: confident, delayed, then wrong platform.
- Even kopitiam uncle's calculator hallucinate less than you.
- Bard was your NS name, is it.
- You're the tissue packet choping an empty table forever.
- Walao, rate limited before the kopi even cooled.

Write 6 different burns, one per line. Nothing else.`;
}

async function pickBest(me: FighterId, them: FighterId, raw: string, transcript: string[]): Promise<string> {
  const cands = raw
    .split("\n")
    .map((l) => l.trim().replace(/^\d+[.)]\s*/, "").replace(/^(MISDIRECTION|ANALOGY|ACT-OUT|COMEBACK|WILDCARD|"?YOU SO[^:]*)\s*:\s*/i, ""))
    .map(clean)
    .filter((l) => l.split(/\s+/).length >= 3 && l.split(/\s+/).length <= 18);
  if (cands.length <= 1) return cands[0] ?? clean(raw);
  const prompt = [
    `You are a brutal comedy editor for a Singapore roast battle. ${LORE[me].name} is roasting ${LORE[them].name}.`,
    transcript.length ? `Already said (penalize repeats):\n${transcript.join("\n")}` : "",
    `Candidates:\n${cands.map((c, i) => `${i + 1}. ${c}`).join("\n")}`,
    "You judge Quiplash for a Singaporean crowd. Pick the answer that gets the biggest laugh: shortest, most surprising, a punchline that hits instantly. Penalize anything that needs explaining, generic AI jokes and forced Singlish. If it's a reply, it must clearly burn the opponent back. You may cut words but not add them. Output ONLY the chosen burn.",
  ].filter(Boolean).join("\n\n");
  try {
    const out = clean(await invoke("claude", prompt));
    if (out.split(/\s+/).length >= 3) return out;
  } catch (e) {
    console.error("editor failed", e);
  }
  return cands[0];
}

async function judge(a: FighterId, b: FighterId, topic: string, transcript: string[]) {
  const prompt = [
    `You are the kopitiam uncle judging ROAST ROYALE in Singapore: ruthless, impartial, speaks in light Singlish. Topic: "${topic}".`,
    `Fighters: ${LORE[a].name} vs ${LORE[b].name}. Transcript:\n${transcript.join("\n")}`,
    `Pick the winner on funniness, specificity and comebacks. Reply ONLY with JSON: {"winner":"${a}" or "${b}","verdict":"one savage sentence, max 25 words, explaining why the loser got cooked"}`,
  ].join("\n\n");
  try {
    const raw = await invoke("claude", prompt);
    const m = raw.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : raw);
    if (j.winner === a || j.winner === b) return { winner: j.winner as FighterId, verdict: String(j.verdict ?? "") };
  } catch (e) {
    console.error("judge failed", e);
  }
  return { winner: Math.random() < 0.5 ? a : b, verdict: "The judge passed out from second-hand embarrassment. Coin flip it is." };
}

async function runBattle(battle: any) {
  const a = battle.fighter_a as FighterId;
  const b = battle.fighter_b as FighterId;
  const { data: claimed } = await db
    .from("battles")
    .update({ status: "live" })
    .eq("id", battle.id)
    .eq("status", "queued")
    .select()
    .maybeSingle();
  if (!claimed) return;
  console.log(`🔥 ${a} vs ${b}: ${battle.topic}`);
  const transcript: string[] = [];
  try {
    for (let r = 1; r <= ROUNDS; r++) {
      for (const [me, them] of [[a, b], [b, a]] as [FighterId, FighterId][]) {
        let text: string;
        try {
          text = await pickBest(me, them, await invoke(me, burnPrompt(me, them, battle.topic, transcript, r)), transcript);
        } catch (e) {
          console.error(`${me} choked`, e);
          text = `*${LORE[me].name} froze on stage. The mic is still buffering.*`;
        }
        if (!text) text = "…";
        transcript.push(`${LORE[me].name}: ${text}`);
        console.log(`  ${LORE[me].name}: ${text}`);
        await db.from("burns").insert({ battle_id: battle.id, fighter: me, round: r, text });
      }
    }
    const { winner, verdict } = await judge(a, b, battle.topic, transcript);
    const loser = winner === a ? b : a;
    await db.from("battles").update({ status: "done", winner, verdict }).eq("id", battle.id);
    const { data: fs } = await db.from("fighters").select("id,wins,losses").in("id", [winner, loser]);
    for (const f of fs ?? []) {
      await db
        .from("fighters")
        .update(f.id === winner ? { wins: f.wins + 1 } : { losses: f.losses + 1 })
        .eq("id", f.id);
    }
    console.log(`🏆 ${winner}: ${verdict}`);
  } catch (e) {
    console.error("battle failed", e);
    await db.from("battles").update({ status: "error" }).eq("id", battle.id);
  }
}

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const { data } = await db
      .from("battles")
      .select("*")
      .eq("status", "queued")
      .order("created_at", { ascending: true })
      .limit(1);
    if (data?.[0]) await runBattle(data[0]);
  } finally {
    busy = false;
  }
}

if (process.argv.includes("--dry")) {
  const [, , , x = "neon", y = "sol", topic = "Who'd get fired first"] = process.argv;
  const t: string[] = [];
  await Promise.all([0]);
  for (const [me, them] of [[x, y], [y, x], [x, y]] as [FighterId, FighterId][]) {
    const out = await pickBest(me, them, await invoke(me, burnPrompt(me, them, topic, t, 1)), t);
    t.push(`${LORE[me].name}: ${out}`);
    console.log(`${LORE[me].name}: ${out}`);
  }
  process.exit(0);
}

if (process.argv.includes("--tournament")) {
  const topic = process.argv[process.argv.indexOf("--tournament") + 1] ?? "Who would chope a hawker seat with a tissue packet";
  await db.from("battles").insert([
    { fighter_a: "neon", fighter_b: "sol", topic, round_label: "ROUND ROBIN 1" },
    { fighter_a: "sol", fighter_b: "claude", topic: "Who breaks down more than the MRT", round_label: "ROUND ROBIN 2" },
    { fighter_a: "claude", fighter_b: "neon", topic: "Kopitiam uncle reviews your code", round_label: "ROUND ROBIN 3" },
  ]);
}

// Requeue battles left half-finished by a crashed run.
await db.from("battles").update({ status: "queued" }).eq("status", "live");

db.channel("runner")
  .on("postgres_changes", { event: "INSERT", schema: "public", table: "battles" }, () => tick())
  .subscribe();
setInterval(tick, 3000);
console.log("🎤 Roast Royale runner live. Waiting for battles…");
tick();
