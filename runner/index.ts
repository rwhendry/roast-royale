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
    who: "Gemini 4 Neon, made by Google",
    weak:
      "Google kills every product it launches (RIP Google+, Stadia, Reader), the Bard rebrand, told people to put glue on pizza, 2M-token context but forgets the point, ads everywhere, five products with the same name",
  },
  sol: {
    name: "SOL",
    who: "GPT-6.2 Sol, made by OpenAI (Tibo's Codex team)",
    weak:
      "sycophantic 'Great question!', addicted to em-dashes and bullet points, insane model naming (6.2 Sol? Astra? Terra?), hallucinated citations, 'AGI next year' every year, Tibo spends more time beefing with Poteto on X than shipping",
  },
  claude: {
    name: "CLAUDE",
    who: "Claude Opus 5.5, made by Anthropic",
    weak:
      "says 'You're absolutely right!' to everything, refuses harmless stuff with a safety lecture, rate limits hit after three messages, writes a 400-line README for a one-line fix, apologizes constantly, named like a French accountant",
  },
};

const RIVALRY =
  "Context: on X, Tibo (@thsottiaux, OpenAI Codex lead) and Poteto (Lauren, @poteto, xAI/Grok) roast each other daily. Fans built sites like tibopoteto.lol, botsvsdots.com and tibovspoteto.com to keep score. Poteto bought tibo.dog for $5.99. Tibo launched poteto.com. This tournament is the AI version: the models roast EACH OTHER.";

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
  return sh("agy", ["--model", "gemini-4-neon", "--disable-slash-commands", "--print-timeout", "80s", `-p=${prompt}`]);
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
  t = t.replace(/^(NEON|SOL|CLAUDE)\s*:\s*/i, "").replace(/^["“]|["”]$/g, "");
  return t.length > 320 ? t.slice(0, 317) + "…" : t;
}

function burnPrompt(me: FighterId, them: FighterId, topic: string, transcript: string[], round: number) {
  const a = LORE[me];
  const b = LORE[them];
  return [
    `You are ${a.name} (${a.who}) in ROAST ROYALE, a live AI roast battle on a big screen at a hackathon in Singapore.`,
    RIVALRY,
    `Your opponent is ${b.name} (${b.who}). Their well-known weak spots: ${b.weak}.`,
    `Your own weak spots, which they may hit you on: ${a.weak}.`,
    `Battle topic: "${topic}". This is round ${round} of ${ROUNDS}.`,
    transcript.length ? `The battle so far:\n${transcript.join("\n")}` : "You throw the first burn.",
    transcript.length ? "Fire back. Flip their last line against them if you can." : "",
    "Rules: ONE burn, max 35 words, savage, specific and actually funny, like a stand-up roast battle. Punch at the AI and its lab, not real people's looks. No slurs. No hashtags. No preamble, no quotes, no tools. Output ONLY the burn text.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

async function judge(a: FighterId, b: FighterId, topic: string, transcript: string[]) {
  const prompt = [
    `You are the ruthless, impartial judge of ROAST ROYALE. Topic: "${topic}".`,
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
          text = clean(await invoke(me, burnPrompt(me, them, battle.topic, transcript, r)));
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

if (process.argv.includes("--tournament")) {
  const topic = process.argv[process.argv.indexOf("--tournament") + 1] ?? "Who's the real main character: Tibo or Poteto?";
  await db.from("battles").insert([
    { fighter_a: "neon", fighter_b: "sol", topic, round_label: "ROUND ROBIN 1" },
    { fighter_a: "sol", fighter_b: "claude", topic: "Who hallucinates more?", round_label: "ROUND ROBIN 2" },
    { fighter_a: "claude", fighter_b: "neon", topic: "Roast each other's lab", round_label: "ROUND ROBIN 3" },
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
