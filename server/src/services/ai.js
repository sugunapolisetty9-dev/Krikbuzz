import { config } from '../config.js';

function getActiveProvider() {
  if (config.llmProvider !== 'auto') {
    if (config.llmProvider === 'gemini' && config.geminiApiKey) return 'gemini';
    if (config.llmProvider === 'groq' && config.groqApiKey) return 'groq';
    if (config.llmProvider === 'openrouter' && config.openrouterApiKey) return 'openrouter';
    if (config.llmProvider === 'openai' && config.openaiApiKey) return 'openai';
    return null;
  }
  if (config.geminiApiKey) return 'gemini';
  if (config.groqApiKey) return 'groq';
  if (config.openrouterApiKey) return 'openrouter';
  if (config.openaiApiKey) return 'openai';
  return null;
}

async function callLLM(systemPrompt, userPrompt, { maxTokens = 220, temperature = 0.2, timeoutMs = 4500 } = {}) {
  const provider = getActiveProvider();
  if (!provider) return null;

  try {
    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        config.geminiModel
      )}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      return text ? { text, provider } : null;
    }

    const endpointMap = {
      groq: {
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key: config.groqApiKey,
        model: config.groqModel,
      },
      openrouter: {
        url: 'https://openrouter.ai/api/v1/chat/completions',
        key: config.openrouterApiKey,
        model: config.openrouterModel,
      },
      openai: {
        url: `${config.openaiBaseUrl.replace(/\/$/, '')}/chat/completions`,
        key: config.openaiApiKey,
        model: config.openaiModel,
      },
    };

    const target = endpointMap[provider];
    const res = await fetch(target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${target.key}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: target.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    return text ? { text, provider } : null;
  } catch {
    return null;
  }
}

export function buildDeterministicBallCommentary(ball) {
  const { bowler, batsman, runs, runsOffBat, extraType, isWicket, wicketType, shotType, displayOver, scoreSnapshot } =
    ball;
  const scoreStr = `${scoreSnapshot?.battingTeam || ''} ${scoreSnapshot?.runs}/${scoreSnapshot?.wickets}`;

  if (isWicket) {
    return `${displayOver}: WICKET! ${bowler} strikes — ${batsman} is out (${wicketType}) after a ${shotType}; score now ${scoreStr}.`;
  }
  if (extraType === 'wide') {
    return `${displayOver}: Wide ball from ${bowler}, ${runs} extra run${runs > 1 ? 's' : ''} added (${scoreStr}).`;
  }
  if (extraType === 'noball') {
    return `${displayOver}: No-ball by ${bowler}! ${batsman} takes ${runsOffBat} off the bat (${runs} total, ${scoreStr}).`;
  }
  if (extraType === 'legbye' || extraType === 'bye') {
    return `${displayOver}: ${bowler} to ${batsman}, ${runs} ${extraType} run${runs > 1 ? 's' : ''} (${shotType}).`;
  }
  if (runsOffBat === 6) {
    return `${displayOver}: MAXIMUM SIX! ${batsman} clears the ropes off ${bowler} — ${shotType} (${scoreStr}).`;
  }
  if (runsOffBat === 4) {
    return `${displayOver}: FOUR! ${batsman} punishes ${bowler} with a ${shotType} (${scoreStr}).`;
  }
  if (runsOffBat === 0) {
    return `${displayOver}: Dot ball — ${bowler} to ${batsman}, ${shotType}.`;
  }
  return `${displayOver}: ${bowler} to ${batsman}, ${runsOffBat} run${runsOffBat > 1 ? 's' : ''} (${shotType}).`;
}

export async function generateBallCommentary(ball) {
  const ballPayload = {
    over: ball.displayOver,
    bowler: ball.bowler,
    batsman: ball.batsman,
    runs: ball.runs,
    runsOffBat: ball.runsOffBat,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    shotType: ball.shotType,
    score: `${ball.scoreSnapshot?.runs}/${ball.scoreSnapshot?.wickets} (${ball.scoreSnapshot?.overs})`,
  };

  const llm = await callLLM(
    'You are a live cricket TV commentator. Write EXACTLY ONE lively sentence of commentary using ONLY the JSON ball event provided. Never invent players, venues, speeds, or numbers not in the JSON.',
    JSON.stringify(ballPayload),
    { maxTokens: 90, temperature: 0.4, timeoutMs: 3500 }
  );

  if (llm?.text) {
    const oneLine = llm.text.replace(/\s+/g, ' ').trim();
    return { commentary: oneLine, source: 'llm' };
  }

  return {
    commentary: buildDeterministicBallCommentary(ball),
    source: 'engine',
  };
}

// --- M5 Chat Moderation ---
const ABUSE_WORD_PATTERNS = [
  /\bf+u+c+k+(?:ing|er|ed|s)?\b/i,
  /\bs+h+i+t+(?:ty|s|head)?\b/i,
  /\bb+i+t+c+h+(?:es|ing)?\b/i,
  /\ba+s+s+h+o+l+e+s?\b/i,
  /\bb+a+s+t+a+r+d+s?\b/i,
  /\bc+u+n+t+s?\b/i,
  /\bd+i+c+k+h+e+a+d+s?\b/i,
  /\bs+l+u+t+s?\b/i,
  /\bw+h+o+r+e+s?\b/i,
  /\br+e+t+a+r+d+(?:ed|s)?\b/i,
  /\bn+i+g+g+(?:a|er)+s?\b/i,
  /\bf+a+g+g+o+t+s?\b/i,
  /\bm+a+d+a+r+c+h+o+d+\b/i,
  /\bb+h+e+n+c+h+o+d+\b/i,
  /\bc+h+u+t+i+y+a+\b/i,
  /\bh+a+r+a+m+i+\b/i,
  /\b(?:kill\s+yourself|kys|go\s+die|hope\s+you\s+die)\b/i,
  /\b(?:you\s+are|u\s+r|ur)\s+(?:trash|garbage|stupid|idiot|moron|loser|pathetic|scum)\b/i,
  /\b(?:stfu|gtfo)\b/i,
  /\b(?:idiot|moron|scumbag|trash)\b/i,
];

function normalizeForModeration(input) {
  return input
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[5$]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/[*_.~-]+/g, '');
}

export async function moderateChatMessage(text) {
  const cleaned = String(text || '').trim();
  const normalized = normalizeForModeration(cleaned);

  for (const rx of ABUSE_WORD_PATTERNS) {
    if (rx.test(cleaned) || rx.test(normalized)) {
      return {
        allowed: false,
        reason: 'Abusive, hateful, or harassing language is not permitted in fan chat.',
      };
    }
  }

  // Optional LLM secondary check when key configured
  const llm = await callLLM(
    'You are a strict live-sports chat moderator. Reply ONLY with valid JSON: {"allowed": boolean, "reason": string}. Block hate speech, slurs, profanity, harassment, threats, or scam links. Allow normal passionate sports banter.',
    `Message: ${JSON.stringify(cleaned)}`,
    { maxTokens: 80, temperature: 0, timeoutMs: 2500 }
  );

  if (llm?.text) {
    try {
      const jsonMatch = llm.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.allowed === false) {
          return {
            allowed: false,
            reason: parsed.reason || 'Message flagged by AI moderation policy.',
          };
        }
      }
    } catch {
      // Ignore malformed LLM moderation JSON; deterministic guard already ran
    }
  }

  return { allowed: true };
}

// --- M6(b) Fact Sheet & Grounded Q&A ---
export function buildMatchFactSheet(matchDoc, cycleBalls = []) {
  const inningsSummaries = matchDoc.inningsData
    .filter((inn, idx) => idx === 0 || inn.legalBalls > 0 || inn.runs > 0 || matchDoc.currentInnings === 2)
    .map((inn) => {
      const batsmen = Object.values(inn.batsmenStats || {})
        .filter((b) => b.balls > 0 || b.isOut || b.name === inn.striker || b.name === inn.nonStriker)
        .map((b) => ({
          name: b.name,
          runs: b.runs,
          balls: b.balls,
          fours: b.fours,
          sixes: b.sixes,
          strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0,
          isOut: b.isOut,
          dismissal: b.dismissal,
        }))
        .sort((a, b) => b.runs - a.runs || a.balls - b.balls);

      const bowlers = Object.values(inn.bowlersStats || {})
        .filter((bw) => bw.legalBalls > 0 || bw.wides > 0 || bw.noBalls > 0)
        .map((bw) => ({
          name: bw.name,
          overs: bw.overs,
          legalBalls: bw.legalBalls,
          runsConceded: bw.runsConceded,
          wickets: bw.wickets,
          wides: bw.wides,
          noBalls: bw.noBalls,
          economy: bw.economy,
        }))
        .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);

      return {
        inningsNumber: inn.inningsNumber,
        battingTeam: inn.battingTeam,
        battingShort: inn.battingShort,
        bowlingTeam: inn.bowlingTeam,
        bowlingShort: inn.bowlingShort,
        runs: inn.runs,
        wickets: inn.wickets,
        overs: inn.overs,
        legalBalls: inn.legalBalls,
        runRate: inn.runRate,
        extras: inn.extras,
        striker: inn.striker,
        nonStriker: inn.nonStriker,
        bowler: inn.bowler,
        batsmen,
        bowlers,
        fallOfWickets: inn.fallOfWickets,
        completedOversRuns: inn.completedOversRuns,
      };
    });

  const allBatters = inningsSummaries.flatMap((i) =>
    i.batsmen.map((b) => ({ ...b, team: i.battingTeam, inningsNumber: i.inningsNumber }))
  );
  const allBowlers = inningsSummaries.flatMap((i) =>
    i.bowlers.map((b) => ({ ...b, team: i.bowlingTeam, inningsNumber: i.inningsNumber }))
  );

  const maxRuns = allBatters.length ? Math.max(...allBatters.map((b) => b.runs)) : 0;
  const topScorers = allBatters.filter((b) => b.runs === maxRuns && maxRuns > 0);

  const maxWickets = allBowlers.length ? Math.max(...allBowlers.map((b) => b.wickets)) : 0;
  const topBowlers = allBowlers
    .filter((b) => b.wickets === maxWickets && maxWickets > 0)
    .sort((a, b) => a.runsConceded - b.runsConceded);

  const maxSixes = allBatters.length ? Math.max(...allBatters.map((b) => b.sixes)) : 0;
  const topSixHitters = allBatters.filter((b) => b.sixes === maxSixes && maxSixes > 0);

  const maxFours = allBatters.length ? Math.max(...allBatters.map((b) => b.fours)) : 0;
  const topFourHitters = allBatters.filter((b) => b.fours === maxFours && maxFours > 0);

  const lastBall = cycleBalls.length ? cycleBalls[cycleBalls.length - 1] : null;

  return {
    matchId: matchDoc.id,
    title: matchDoc.title,
    venue: matchDoc.venue,
    format: matchDoc.format,
    oversPerInnings: matchDoc.oversPerInnings,
    cycle: matchDoc.cycle,
    status: matchDoc.status,
    currentInnings: matchDoc.currentInnings,
    target: matchDoc.target,
    result: matchDoc.result,
    totalDeliveriesRecorded: cycleBalls.length,
    innings: inningsSummaries,
    highlights: {
      topScorers,
      topBowlers,
      topSixHitters,
      topFourHitters,
      lastBall: lastBall
        ? {
            seq: lastBall.seq,
            innings: lastBall.innings,
            over: lastBall.displayOver,
            bowler: lastBall.bowler,
            batsman: lastBall.batsman,
            runs: lastBall.runs,
            extraType: lastBall.extraType,
            isWicket: lastBall.isWicket,
            wicketType: lastBall.wicketType,
            score: `${lastBall.scoreSnapshot?.runs}/${lastBall.scoreSnapshot?.wickets}`,
          }
        : null,
    },
  };
}

const UNSTORED_TOPIC_PATTERNS = [
  /\b(weather|rain|humidity|temperature|wind|forecast|cloudy|sunny)\b/i,
  /\b(crowd|attendance|spectators|fans in stadium|ticket|tickets)\b/i,
  /\b(umpire|referee|third umpire|match referee)\b/i,
  /\b(toss|won the toss|elected to bat|elected to bowl)\b/i,
  /\b(pitch report|pitch moisture|dew|grass)\b/i,
  /\b(speed|kmph|mph|fastest ball|bowling speed|speedgun)\b/i,
  /\b(salary|auction|price|net worth|age|birthday|height|wife|career|odi|test match|world cup)\b/i,
  /\b(who will win|predict the winner|win probability|odds|betting)\b/i,
  /\b(man of the match|player of the match|coach|captain|owner|jersey)\b/i,
  /\b(drs|hawkeye|ball tracking|ultraedge|snicko)\b/i,
];

function formatPlayerStatsLine(b) {
  return `${b.name} (${b.team}): ${b.runs} runs off ${b.balls} balls (${b.fours}x4, ${b.sixes}x6, SR ${b.strikeRate}, ${b.dismissal})`;
}

function deterministicAnswerFromFacts(question, facts, cycleBalls) {
  const q = question.trim().toLowerCase();

  for (const rx of UNSTORED_TOPIC_PATTERNS) {
    if (rx.test(q)) {
      return 'I cannot answer that because the stored match data only tracks ball-by-ball deliveries, team scores, overs, run rates, extras, batting/bowling figures, and fall of wickets—it does not record weather, toss, umpires, ball speeds, crowd figures, career history, or future predictions.';
    }
  }

  const activeInn =
    facts.innings.find((i) => i.inningsNumber === facts.currentInnings) || facts.innings[0];

  if (facts.totalDeliveriesRecorded === 0 && !activeInn?.legalBalls) {
    return 'No balls have been recorded yet in the current match cycle, so batting and bowling stats are all at 0 so far.';
  }

  // Over-specific query: e.g., "over 2" or "2nd over"
  const overMatch = q.match(/\bover\s+(\d+)\b|\b(\d+)(?:st|nd|rd|th)\s+over\b/);
  if (overMatch) {
    const overNum = Number(overMatch[1] || overMatch[2]);
    const innNum = q.includes('first innings') || q.includes('1st innings') ? 1 : q.includes('second innings') || q.includes('2nd innings') ? 2 : facts.currentInnings;
    const inn = facts.innings.find((i) => i.inningsNumber === innNum);
    const ballsInOver = cycleBalls.filter((b) => b.innings === innNum && b.over === overNum);
    if (!inn || ballsInOver.length === 0) {
      return `I cannot answer that from stored data because over ${overNum} of innings ${innNum} has not been bowled yet.`;
    }
    const overRuns = ballsInOver.reduce((acc, b) => acc + b.runs, 0);
    const overWickets = ballsInOver.filter((b) => b.isWicket).length;
    return `In innings ${innNum} over ${overNum}, ${inn.battingTeam} scored ${overRuns} run${overRuns === 1 ? '' : 's'} with ${overWickets} wicket${overWickets === 1 ? '' : 's'} across ${ballsInOver.length} deliveries.`;
  }

  // Top scorer
  if (/\b(top\s*scorer|highest\s*run|most\s*runs|leading\s*scorer|highest\s*score\s*by\s*a?\s*batter|orange\s*cap|best\s*batsman|best\s*batter)\b/.test(q)) {
    const tops = facts.highlights.topScorers;
    if (!tops.length) {
      return 'No runs have been scored off the bat yet in the stored match data.';
    }
    if (tops.length === 1) {
      const t = tops[0];
      return `The top scorer so far is ${t.name} (${t.team}) with ${t.runs} run${t.runs === 1 ? '' : 's'} off ${t.balls} ball${t.balls === 1 ? '' : 's'} (${t.fours} fours, ${t.sixes} sixes, ${t.isOut ? t.dismissal : 'not out'}).`;
    }
    return `Top scorers (tied at ${tops[0].runs} runs): ${tops.map(formatPlayerStatsLine).join('; ')}.`;
  }

  // Most wickets / top bowler
  if (/\b(most\s*wickets|top\s*bowler|best\s*bowler|leading\s*wicket|purple\s*cap|highest\s*wickets|who\s*took\s*wickets)\b/.test(q)) {
    const tops = facts.highlights.topBowlers;
    if (!tops.length) {
      return 'No bowler has taken a wicket yet in the stored match data.';
    }
    const summary = tops
      .map((b) => `${b.name} (${b.team}): ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} for ${b.runsConceded} runs in ${b.overs} overs (econ ${b.economy})`)
      .join('; ');
    return `Leading wicket-taker${tops.length > 1 ? 's' : ''}: ${summary}.`;
  }

  // Sixes / fours
  if (/\b(six|sixes|6s)\b/.test(q)) {
    const totalSixes = facts.innings.reduce(
      (sum, i) => sum + i.batsmen.reduce((s, b) => s + b.sixes, 0),
      0
    );
    const tops = facts.highlights.topSixHitters;
    if (!tops.length) {
      return `There have been 0 sixes hit so far in the stored match data.`;
    }
    return `Total sixes hit: ${totalSixes}. Most sixes: ${tops.map((b) => `${b.name} (${b.sixes})`).join(', ')}.`;
  }

  if (/\b(four|fours|4s|boundaries)\b/.test(q)) {
    const totalFours = facts.innings.reduce(
      (sum, i) => sum + i.batsmen.reduce((s, b) => s + b.fours, 0),
      0
    );
    const tops = facts.highlights.topFourHitters;
    if (!tops.length) {
      return `There have been 0 fours hit so far in the stored match data.`;
    }
    return `Total fours hit: ${totalFours}. Most fours: ${tops.map((b) => `${b.name} (${b.fours})`).join(', ')}.`;
  }

  // Extras
  if (/\b(extra|extras|wide|wides|no\s*ball|noball|bye|legbye)\b/.test(q)) {
    const parts = facts.innings.map(
      (i) =>
        `Innings ${i.inningsNumber} (${i.battingShort}): ${i.extras.total} extras (wides ${i.extras.wides}, no-balls ${i.extras.noBalls}, byes ${i.extras.byes}, leg-byes ${i.extras.legByes})`
    );
    return parts.join('. ') + '.';
  }

  // Specific player lookup (match full name or last name)
  const allPlayers = new Map();
  for (const inn of facts.innings) {
    for (const b of inn.batsmen) {
      allPlayers.set(b.name.toLowerCase(), { type: 'batter', inn, data: b });
    }
    for (const bw of inn.bowlers) {
      const key = bw.name.toLowerCase();
      if (allPlayers.has(key)) {
        allPlayers.get(key).bowlerData = bw;
      } else {
        allPlayers.set(key, { type: 'bowler', inn, bowlerData: bw });
      }
    }
  }

  for (const [fullLower, info] of allPlayers.entries()) {
    const surname = fullLower.split(/\s+/).pop();
    if (q.includes(fullLower) || (surname && surname.length >= 4 && new RegExp(`\\b${surname}\\b`).test(q))) {
      const chunks = [];
      if (info.data) {
        chunks.push(
          `Batting (${info.inn.battingTeam}): ${info.data.runs} runs off ${info.data.balls} balls (${info.data.fours}x4, ${info.data.sixes}x6, SR ${info.data.strikeRate}, ${info.data.dismissal})`
        );
      }
      if (info.bowlerData) {
        const bw = info.bowlerData;
        chunks.push(
          `Bowling (${info.inn.bowlingTeam}): ${bw.overs} overs, ${bw.runsConceded} runs conceded, ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} (econ ${bw.economy})`
        );
      }
      return `${info.data?.name || info.bowlerData?.name} — ${chunks.join(' | ')}.`;
    }
  }

  // Last ball / latest delivery
  if (/\b(last\s*ball|latest\s*ball|previous\s*ball|last\s*delivery)\b/.test(q)) {
    const lb = facts.highlights.lastBall;
    if (!lb) return 'No deliveries have been recorded yet in this cycle.';
    return `Last ball (seq #${lb.seq}, ${lb.over}): ${lb.bowler} to ${lb.batsman} — ${lb.isWicket ? `WICKET (${lb.wicketType})` : `${lb.runs} run${lb.runs === 1 ? '' : 's'}${lb.extraType !== 'none' ? ` (${lb.extraType})` : ''}`}. Score: ${lb.score}.`;
  }

  // Fall of wickets / last wicket
  if (/\b(wicket|wickets|fall of wickets|fow|dismissal|out)\b/.test(q)) {
    if (!activeInn.fallOfWickets.length) {
      return `No wickets have fallen yet in innings ${activeInn.inningsNumber} (${activeInn.battingTeam} is ${activeInn.runs}/${activeInn.wickets} in ${activeInn.overs} overs).`;
    }
    const list = activeInn.fallOfWickets
      .map((w) => `${w.score} (${w.batsman}, ${w.over} ov)`)
      .join(', ');
    return `Innings ${activeInn.inningsNumber} fall of wickets (${activeInn.wickets} down): ${list}.`;
  }

  // Score, run rate, overs, target, winner, batting now
  if (/\b(score|run\s*rate|crr|rrr|overs|target|chase|result|winner|who\s*won|batting|bowling|status|venue|format)\b/.test(q)) {
    const parts = facts.innings.map(
      (i) =>
        `Innings ${i.inningsNumber}: ${i.battingTeam} ${i.runs}/${i.wickets} in ${i.overs} overs (RR ${i.runRate})`
    );
    if (facts.target !== null) {
      const inn2 = facts.innings[1];
      const need = Math.max(0, facts.target - (inn2?.runs || 0));
      const ballsLeft = Math.max(0, facts.oversPerInnings * 6 - (inn2?.legalBalls || 0));
      parts.push(`Target: ${facts.target} (${need} needed from ${ballsLeft} balls)`);
    }
    if (facts.result) parts.push(`Result: ${facts.result}`);
    if (facts.status === 'live') {
      parts.push(`At crease: ${activeInn.striker}* & ${activeInn.nonStriker}; Bowling: ${activeInn.bowler}`);
    }
    return `${facts.title} at ${facts.venue} (${facts.format}) — ${parts.join('. ')}.`;
  }

  return 'I cannot answer that from the stored match data. The match database only stores ball-by-ball deliveries, team scores, overs, run rates, extras, batting/bowling figures, and fall of wickets for this match.';
}

export async function answerMatchQuestion(question, matchDoc, cycleBalls) {
  const cleaned = String(question || '').trim();
  const facts = buildMatchFactSheet(matchDoc, cycleBalls);

  // Immediately refuse explicitly unstored external topics
  for (const rx of UNSTORED_TOPIC_PATTERNS) {
    if (rx.test(cleaned)) {
      return {
        answer: deterministicAnswerFromFacts(cleaned, facts, cycleBalls),
        source: 'grounded-guard',
      };
    }
  }

  const llm = await callLLM(
    [
      'You are Krikbuzz Match Analyst.',
      'Answer the user question ONLY using numbers and facts explicitly present in MATCH_DATA_JSON.',
      'NEVER invent, guess, or extrapolate any number or fact.',
      'If the stored MATCH_DATA_JSON does not contain enough information to answer the question, politely refuse starting with "I cannot answer that from the stored match data:" and specify what is missing.',
      'Keep answers concise (1-3 sentences).',
    ].join(' '),
    `MATCH_DATA_JSON:\n${JSON.stringify(facts)}\n\nQUESTION: ${cleaned}`,
    { maxTokens: 180, temperature: 0, timeoutMs: 4500 }
  );

  if (llm?.text) {
    return { answer: llm.text, source: 'llm' };
  }

  return {
    answer: deterministicAnswerFromFacts(cleaned, facts, cycleBalls),
    source: 'engine',
  };
}

// --- G2: AI Innings Summary (3 Highlights) ---
export async function generateInningsSummary(matchDoc, inningsNumber) {
  const inn = matchDoc.inningsData[inningsNumber - 1];
  if (!inn) return null;

  const batsmen = Object.values(inn.batsmenStats || {}).sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlers = Object.values(inn.bowlersStats || {}).sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);
  const topBatter = batsmen[0] || null;
  const topBowler = bowlers[0] || null;
  const bigOver = [...(inn.completedOversRuns || [])].sort((a, b) => b.runs - a.runs)[0] || null;

  const payload = {
    inningsNumber,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    score: `${inn.runs}/${inn.wickets}`,
    overs: inn.overs,
    runRate: inn.runRate,
    extras: inn.extras.total,
    topBatter: topBatter ? { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls, fours: topBatter.fours, sixes: topBatter.sixes } : null,
    topBowler: topBowler ? { name: topBowler.name, wickets: topBowler.wickets, runsConceded: topBowler.runsConceded, overs: topBowler.overs } : null,
    biggestOver: bigOver,
    targetSet: inningsNumber === 1 ? inn.runs + 1 : matchDoc.target,
  };

  const llm = await callLLM(
    'Summarize this completed cricket innings strictly from the JSON data. Respond ONLY with valid JSON: {"headline": string, "highlights": [string, string, string]}. Every number MUST come from the JSON.',
    JSON.stringify(payload),
    { maxTokens: 220, temperature: 0.2, timeoutMs: 4500 }
  );

  if (llm?.text) {
    try {
      const match = llm.text.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        if (parsed.headline && Array.isArray(parsed.highlights) && parsed.highlights.length === 3) {
          return {
            inningsNumber,
            battingTeam: inn.battingTeam,
            score: `${inn.runs}/${inn.wickets} (${inn.overs} ov)`,
            headline: String(parsed.headline),
            highlights: parsed.highlights.map((h) => String(h)),
            generatedAt: new Date().toISOString(),
            source: 'llm',
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  const h1 = topBatter
    ? `${topBatter.name} anchored the ${inn.battingShort} innings with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`
    : `${inn.battingTeam} finished at ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`;
  const h2 = topBowler
    ? `${topBowler.name} led ${inn.bowlingShort}'s attack with ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.overs} overs.`
    : `${inn.bowlingTeam} conceded ${inn.extras.total} extras across the innings.`;
  const h3 = bigOver
    ? `Momentum peaked in Over ${bigOver.over} which yielded ${bigOver.runs} runs (${bigOver.bucket} bracket), lifting the run rate to ${inn.runRate}.`
    : `Innings closed at a run rate of ${inn.runRate} with ${inn.extras.total} extras.`;

  return {
    inningsNumber,
    battingTeam: inn.battingTeam,
    score: `${inn.runs}/${inn.wickets} (${inn.overs} ov)`,
    headline:
      inningsNumber === 1
        ? `${inn.battingTeam} post ${inn.runs}/${inn.wickets} — target set at ${inn.runs + 1}!`
        : `${inn.battingTeam} finish on ${inn.runs}/${inn.wickets} (${matchDoc.result || 'Innings Complete'})`,
    highlights: [h1, h2, h3],
    generatedAt: new Date().toISOString(),
    source: 'engine',
  };
}
