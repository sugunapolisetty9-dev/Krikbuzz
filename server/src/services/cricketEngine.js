export const BUCKETS = ['0-5', '6-10', '11+'];

const TEAM_A = {
  name: 'Mumbai Mavericks',
  shortName: 'MUM',
  color: '#0EA5E9',
  squad: [
    'R. Sharma',
    'I. Kishan',
    'S. Yadav',
    'T. Varma',
    'H. Pandya',
    'T. David',
    'N. Dhir',
    'R. Shepherd',
    'P. Chawla',
    'J. Bumrah',
    'A. Madhwal',
  ],
  bowlers: ['J. Bumrah', 'A. Madhwal', 'H. Pandya', 'R. Shepherd', 'P. Chawla'],
};

const TEAM_B = {
  name: 'Bengaluru Blazers',
  shortName: 'BLR',
  color: '#EF4444',
  squad: [
    'V. Kohli',
    'F. du Plessis',
    'R. Patidar',
    'G. Maxwell',
    'C. Green',
    'D. Karthik',
    'M. Lomror',
    'K. Sharma',
    'M. Siraj',
    'Y. Dayal',
    'L. Ferguson',
  ],
  bowlers: ['M. Siraj', 'L. Ferguson', 'Y. Dayal', 'C. Green', 'K. Sharma'],
};

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePredictionBucket(predictedBucket, actualBucket) {
  const predIdx = BUCKETS.indexOf(predictedBucket);
  const actualIdx = BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actualIdx === -1) return 0;
  const diff = Math.abs(predIdx - actualIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

function createBatterEntry(name, order) {
  return {
    name,
    order,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    isOut: false,
    dismissal: 'not out',
  };
}

function createBowlerEntry(name) {
  return {
    name,
    legalBalls: 0,
    overs: '0.0',
    runsConceded: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
    economy: 0,
  };
}

function createInningsState(inningsNumber, battingTeam, bowlingTeam) {
  const striker = battingTeam.squad[0];
  const nonStriker = battingTeam.squad[1];
  const bowler = bowlingTeam.bowlers[0];

  return {
    inningsNumber,
    battingTeam: battingTeam.name,
    battingShort: battingTeam.shortName,
    bowlingTeam: bowlingTeam.name,
    bowlingShort: bowlingTeam.shortName,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    striker,
    nonStriker,
    bowler,
    nextBatterIndex: 2,
    bowlerIndex: 0,
    trackingOver: 1,
    trackingOverRuns: 0,
    recentOverBalls: [],
    completedOversRuns: [],
    fallOfWickets: [],
    batsmenStats: {
      [striker]: createBatterEntry(striker, 1),
      [nonStriker]: createBatterEntry(nonStriker, 2),
    },
    bowlersStats: {
      [bowler]: createBowlerEntry(bowler),
    },
    summary: null,
  };
}

export function createDemoMatchDoc(cycle = 1, oversPerInnings = 6, preserveLastSeq = 0) {
  const swapOrder = cycle % 2 === 0;
  const firstTeam = swapOrder ? TEAM_B : TEAM_A;
  const secondTeam = swapOrder ? TEAM_A : TEAM_B;

  return {
    _id: 'demo',
    id: 'demo',
    title: `${firstTeam.name} vs ${secondTeam.name}`,
    shortTitle: `${firstTeam.shortName} vs ${secondTeam.shortName}`,
    venue: 'Wankhede Stadium, Mumbai',
    format: `T${oversPerInnings}`,
    oversPerInnings,
    cycle,
    status: 'live',
    currentInnings: 1,
    lastSeq: preserveLastSeq,
    target: null,
    result: null,
    teams: {
      teamA: firstTeam,
      teamB: secondTeam,
    },
    inningsData: [
      createInningsState(1, firstTeam, secondTeam),
      createInningsState(2, secondTeam, firstTeam),
    ],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

export function pickRealisticOutcome(matchDoc) {
  const inn = matchDoc.inningsData[matchDoc.currentInnings - 1];
  const r = Math.random();

  // Slightly higher aggression in second innings chase or death overs
  const isDeath = inn.legalBalls >= (matchDoc.oversPerInnings - 2) * 6;
  const wicketThreshold = inn.wickets >= 8 ? 0.025 : 0.055;

  if (r < wicketThreshold) {
    const wicketTypes = [
      { wicketType: 'caught', shotType: 'skied lofted drive to deep mid-wicket' },
      { wicketType: 'bowled', shotType: 'beaten for pace through the gate' },
      { wicketType: 'lbw', shotType: 'rapped on the pads playing across the line' },
      { wicketType: 'caught', shotType: 'thick outside edge taken cleanly behind the stumps' },
      { wicketType: 'runout', shotType: 'sharp direct hit attempting a tight single' },
    ];
    const picked = wicketTypes[Math.floor(Math.random() * wicketTypes.length)];
    return {
      runsOffBat: 0,
      extraRuns: 0,
      extraType: 'none',
      isWicket: true,
      wicketType: picked.wicketType,
      shotType: picked.shotType,
    };
  }

  if (r < 0.085) {
    return {
      runsOffBat: 0,
      extraRuns: 1,
      extraType: 'wide',
      isWicket: false,
      wicketType: null,
      shotType: 'drifting down leg, left alone',
    };
  }

  if (r < 0.105) {
    const batRuns = Math.random() < 0.35 ? 4 : 1;
    return {
      runsOffBat: batRuns,
      extraRuns: 1,
      extraType: 'noball',
      isWicket: false,
      wicketType: null,
      shotType: batRuns === 4 ? 'front-foot no-ball smashed through extra cover' : 'overstepping delivery tucked into the leg side',
    };
  }

  if (r < 0.12) {
    return {
      runsOffBat: 0,
      extraRuns: 1,
      extraType: 'legbye',
      isWicket: false,
      wicketType: null,
      shotType: 'deflected off the thigh pad towards fine leg',
    };
  }

  if (r < 0.39) {
    const dotShots = [
      'solid forward defensive block',
      'crisp punch straight to extra cover fielder',
      'sharp yorker dug out back to the bowler',
      'good-length delivery tapped to point, no run',
    ];
    return {
      runsOffBat: 0,
      extraRuns: 0,
      extraType: 'none',
      isWicket: false,
      wicketType: null,
      shotType: dotShots[Math.floor(Math.random() * dotShots.length)],
    };
  }

  if (r < 0.70) {
    const singleShots = [
      'tucked off the hip to deep square leg for one',
      'guided past backward point for a quick single',
      'driven down to long-on for a comfortable single',
      'dabbed softly towards third man',
    ];
    return {
      runsOffBat: 1,
      extraRuns: 0,
      extraType: 'none',
      isWicket: false,
      wicketType: null,
      shotType: singleShots[Math.floor(Math.random() * singleShots.length)],
    };
  }

  if (r < 0.80) {
    return {
      runsOffBat: 2,
      extraRuns: 0,
      extraType: 'none',
      isWicket: false,
      wicketType: null,
      shotType: 'timed cleanly into the deep mid-wicket gap for two',
    };
  }

  const sixCutoff = isDeath ? 0.90 : 0.93;
  if (r < sixCutoff) {
    const fourShots = [
      'cracking cover drive racing to the boundary',
      'pulled fiercely in front of square for four',
      'edged past short third man to the fence',
      'creamed straight down the ground for four',
    ];
    return {
      runsOffBat: 4,
      extraRuns: 0,
      extraType: 'none',
      isWicket: false,
      wicketType: null,
      shotType: fourShots[Math.floor(Math.random() * fourShots.length)],
    };
  }

  const sixShots = [
    'monstrous slog sweep sailing into the top tier',
    'launched effortlessly over long-on for six',
    'hooked cleanly over fine leg for a maximum',
    'inside-out lofted strike soaring over extra cover',
  ];
  return {
    runsOffBat: 6,
    extraRuns: 0,
    extraType: 'none',
    isWicket: false,
    wicketType: null,
    shotType: sixShots[Math.floor(Math.random() * sixShots.length)],
  };
}

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function applyDelivery(matchDoc, rawOutcome, seq) {
  const updated = structuredClone(matchDoc);
  const inningsNumber = updated.currentInnings;
  const inn = updated.inningsData[inningsNumber - 1];
  const battingTeam = inningsNumber === 1 ? updated.teams.teamA : updated.teams.teamB;
  const bowlingTeam = inningsNumber === 1 ? updated.teams.teamB : updated.teams.teamA;

  const extraType = ['none', 'wide', 'noball', 'bye', 'legbye'].includes(rawOutcome?.extraType)
    ? rawOutcome.extraType
    : 'none';
  const isLegal = extraType !== 'wide' && extraType !== 'noball';
  const runsOffBat = Math.max(0, Math.min(6, Number(rawOutcome?.runsOffBat ?? rawOutcome?.runs ?? 0)));
  const extraRuns = extraType === 'none' ? 0 : Math.max(1, Number(rawOutcome?.extraRuns || 1));
  const totalRuns = runsOffBat + extraRuns;
  const isWicket = Boolean(rawOutcome?.isWicket);
  const wicketType = isWicket ? rawOutcome?.wicketType || 'caught' : null;
  const shotType = rawOutcome?.shotType || (isWicket ? 'dismissed' : runsOffBat === 6 ? 'lofted strike' : runsOffBat === 4 ? 'crisp boundary' : 'worked into the gap');

  // Over number BEFORE incrementing legalBalls (1-indexed)
  const over = Math.floor(inn.legalBalls / 6) + 1;
  const ballInOver = (inn.legalBalls % 6) + 1;

  if (inn.trackingOver !== over) {
    inn.trackingOver = over;
    inn.trackingOverRuns = 0;
    inn.recentOverBalls = [];
  }

  const strikerName = inn.striker;
  const nonStrikerName = inn.nonStriker;
  const bowlerName = inn.bowler;

  if (!inn.batsmenStats[strikerName]) {
    inn.batsmenStats[strikerName] = createBatterEntry(strikerName, Object.keys(inn.batsmenStats).length + 1);
  }
  if (!inn.bowlersStats[bowlerName]) {
    inn.bowlersStats[bowlerName] = createBowlerEntry(bowlerName);
  }

  const batter = inn.batsmenStats[strikerName];
  const bowler = inn.bowlersStats[bowlerName];

  // Update runs & extras
  inn.runs += totalRuns;
  inn.trackingOverRuns += totalRuns;

  if (extraType === 'wide') {
    inn.extras.total += extraRuns;
    inn.extras.wides += extraRuns;
    bowler.wides += 1;
    bowler.runsConceded += totalRuns;
  } else if (extraType === 'noball') {
    inn.extras.total += extraRuns;
    inn.extras.noBalls += extraRuns;
    bowler.noBalls += 1;
    bowler.runsConceded += totalRuns;
    batter.balls += 1;
    batter.runs += runsOffBat;
    if (runsOffBat === 4) batter.fours += 1;
    if (runsOffBat === 6) batter.sixes += 1;
  } else if (extraType === 'bye') {
    inn.extras.total += extraRuns;
    inn.extras.byes += extraRuns;
    batter.balls += 1;
  } else if (extraType === 'legbye') {
    inn.extras.total += extraRuns;
    inn.extras.legByes += extraRuns;
    batter.balls += 1;
  } else {
    batter.balls += 1;
    batter.runs += runsOffBat;
    if (runsOffBat === 4) batter.fours += 1;
    if (runsOffBat === 6) batter.sixes += 1;
    bowler.runsConceded += runsOffBat;
  }

  if (isLegal) {
    inn.legalBalls += 1;
    bowler.legalBalls += 1;
  }

  inn.overs = formatOvers(inn.legalBalls);
  inn.runRate = inn.legalBalls > 0 ? Number(((inn.runs * 6) / inn.legalBalls).toFixed(2)) : 0;
  bowler.overs = formatOvers(bowler.legalBalls);
  bowler.economy = bowler.legalBalls > 0 ? Number(((bowler.runsConceded * 6) / bowler.legalBalls).toFixed(2)) : 0;

  const displayOver = isLegal
    ? `${over - 1}.${ballInOver}`
    : `${over - 1}.${ballInOver}${extraType === 'wide' ? 'wd' : 'nb'}`;

  let dismissedPlayer = null;
  let dismissalText = null;
  if (isWicket) {
    inn.wickets += 1;
    dismissedPlayer = strikerName;
    if (wicketType !== 'runout') {
      bowler.wickets += 1;
    }
    const fielder = bowlingTeam.squad[Math.floor(Math.random() * bowlingTeam.squad.length)];
    if (wicketType === 'bowled') dismissalText = `b ${bowlerName}`;
    else if (wicketType === 'lbw') dismissalText = `lbw b ${bowlerName}`;
    else if (wicketType === 'stumped') dismissalText = `st wk b ${bowlerName}`;
    else if (wicketType === 'runout') dismissalText = `run out (${fielder})`;
    else dismissalText = `c ${fielder} b ${bowlerName}`;

    batter.isOut = true;
    batter.dismissal = dismissalText;

    inn.fallOfWickets.push({
      wicket: inn.wickets,
      score: `${inn.runs}/${inn.wickets}`,
      over: inn.overs,
      batsman: dismissedPlayer,
      dismissal: dismissalText,
    });
  }

  // Build short ball token for "This Over" pill
  let ballToken = String(totalRuns);
  if (isWicket) ballToken = 'W';
  else if (extraType === 'wide') ballToken = totalRuns > 1 ? `${totalRuns - 1}wd` : 'wd';
  else if (extraType === 'noball') ballToken = runsOffBat > 0 ? `${runsOffBat}nb` : 'nb';
  else if (extraType === 'legbye') ballToken = `${extraRuns}lb`;
  else if (extraType === 'bye') ballToken = `${extraRuns}b`;
  else if (totalRuns === 0) ballToken = '•';
  inn.recentOverBalls.push(ballToken);

  const overCompleted = isLegal && inn.legalBalls % 6 === 0;
  const maxLegalBalls = updated.oversPerInnings * 6;
  const chaseAchieved = inningsNumber === 2 && updated.target !== null && inn.runs >= updated.target;
  const allOut = inn.wickets >= 10 || (isWicket && inn.nextBatterIndex >= battingTeam.squad.length);
  const oversFinished = inn.legalBalls >= maxLegalBalls;
  const inningsCompleted = allOut || oversFinished || chaseAchieved;

  // Bring in new batter if wicket and innings continues
  if (isWicket && !inningsCompleted) {
    const nextBatter = battingTeam.squad[inn.nextBatterIndex];
    inn.nextBatterIndex += 1;
    inn.striker = nextBatter;
    if (!inn.batsmenStats[nextBatter]) {
      inn.batsmenStats[nextBatter] = createBatterEntry(nextBatter, Object.keys(inn.batsmenStats).length + 1);
    }
  }

  // Rotate strike on odd runs (for bat/bye/legbye/additional wides)
  const runningRuns = extraType === 'wide' ? Math.max(0, extraRuns - 1) : extraType === 'noball' ? runsOffBat : totalRuns;
  if (runningRuns % 2 === 1) {
    const temp = inn.striker;
    inn.striker = inn.nonStriker;
    inn.nonStriker = temp;
  }

  // End of over: swap strike and rotate bowler
  let completedOverInfo = null;
  if (overCompleted || inningsCompleted) {
    const bucket = getBucketForRuns(inn.trackingOverRuns);
    completedOverInfo = {
      innings: inningsNumber,
      over,
      runs: inn.trackingOverRuns,
      bucket,
    };
    const alreadyRecorded = inn.completedOversRuns.some((o) => o.over === over);
    if (!alreadyRecorded) {
      inn.completedOversRuns.push({
        over,
        runs: inn.trackingOverRuns,
        bucket,
      });
    }
  }

  if (overCompleted && !inningsCompleted) {
    const temp = inn.striker;
    inn.striker = inn.nonStriker;
    inn.nonStriker = temp;
    inn.bowlerIndex = (inn.bowlerIndex + 1) % bowlingTeam.bowlers.length;
    inn.bowler = bowlingTeam.bowlers[inn.bowlerIndex];
    if (!inn.bowlersStats[inn.bowler]) {
      inn.bowlersStats[inn.bowler] = createBowlerEntry(inn.bowler);
    }
  }

  if (inningsCompleted) {
    if (inningsNumber === 1) {
      updated.target = inn.runs + 1;
      updated.status = 'innings_break';
    } else {
      updated.status = 'completed';
      if (inn.runs >= updated.target) {
        const wicketsLeft = 10 - inn.wickets;
        updated.result = `${inn.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
      } else if (inn.runs === updated.target - 1) {
        updated.result = 'Match Tied!';
      } else {
        const runMargin = updated.target - 1 - inn.runs;
        updated.result = `${inn.bowlingTeam} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
      }
    }
  }

  updated.lastSeq = seq;
  updated.updatedAt = new Date();

  const ballDoc = {
    matchId: updated.id,
    cycle: updated.cycle,
    seq,
    innings: inningsNumber,
    over,
    ballInOver,
    displayOver,
    batsman: strikerName,
    nonStriker: nonStrikerName,
    bowler: bowlerName,
    runs: totalRuns,
    runsOffBat,
    extraRuns,
    extraType,
    isLegal,
    isFour: extraType !== 'wide' && runsOffBat === 4,
    isSix: extraType !== 'wide' && runsOffBat === 6,
    isWicket,
    wicketType,
    dismissedPlayer,
    dismissalText,
    shotType,
    scoreSnapshot: {
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      legalBalls: inn.legalBalls,
      runRate: inn.runRate,
      target: updated.target,
      battingTeam: inn.battingShort,
    },
    overCompleted,
    inningsCompleted,
    commentary: null,
    commentarySource: 'pending',
    timestamp: new Date(),
  };

  return {
    updatedMatch: updated,
    ballDoc,
    completedOverInfo,
    inningsEndedInfo: inningsCompleted ? { innings: inningsNumber } : null,
  };
}

export function getOpenPredictionOver(matchDoc, existingBallsInCycle = []) {
  if (matchDoc.status === 'completed') {
    return { innings: matchDoc.currentInnings, over: null };
  }
  if (matchDoc.status === 'innings_break') {
    return { innings: 2, over: 1 };
  }

  const innings = matchDoc.currentInnings;
  const inn = matchDoc.inningsData[innings - 1];
  const startedOvers = new Set(
    existingBallsInCycle.filter((b) => b.innings === innings).map((b) => b.over)
  );

  const currentOver = Math.floor(inn.legalBalls / 6) + 1;
  const currentOverStarted =
    inn.legalBalls % 6 > 0 ||
    (inn.trackingOver === currentOver && (inn.recentOverBalls?.length || 0) > 0) ||
    startedOvers.has(currentOver);

  const startCandidate = currentOverStarted ? currentOver + 1 : currentOver;
  for (let ov = startCandidate; ov <= matchDoc.oversPerInnings; ov++) {
    if (!startedOvers.has(ov)) {
      return { innings, over: ov };
    }
  }
  return { innings, over: null };
}

export function formatMatchPublic(matchDoc, existingBallsInCycle = []) {
  const inn = matchDoc.inningsData[matchDoc.currentInnings - 1];
  const openPred = getOpenPredictionOver(matchDoc, existingBallsInCycle);
  const maxLegalBalls = matchDoc.oversPerInnings * 6;
  const ballsRemaining = Math.max(0, maxLegalBalls - inn.legalBalls);
  const runsNeeded = matchDoc.target !== null ? Math.max(0, matchDoc.target - inn.runs) : null;
  const requiredRunRate =
    matchDoc.currentInnings === 2 && runsNeeded !== null && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : null;

  return {
    id: matchDoc._id || matchDoc.id,
    title: matchDoc.title,
    shortTitle: matchDoc.shortTitle,
    venue: matchDoc.venue,
    format: matchDoc.format,
    oversPerInnings: matchDoc.oversPerInnings,
    cycle: matchDoc.cycle,
    status: matchDoc.status,
    currentInnings: matchDoc.currentInnings,
    lastSeq: matchDoc.lastSeq,
    target: matchDoc.target,
    result: matchDoc.result,
    openPrediction: openPred,
    scoreboard: {
      innings: matchDoc.currentInnings,
      battingTeam: inn.battingTeam,
      battingShort: inn.battingShort,
      bowlingTeam: inn.bowlingTeam,
      bowlingShort: inn.bowlingShort,
      runs: inn.runs,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
      overs: inn.overs,
      runRate: inn.runRate,
      striker: inn.striker,
      nonStriker: inn.nonStriker,
      bowler: inn.bowler,
      recentOverBalls: inn.recentOverBalls || [],
      runsNeeded,
      ballsRemaining,
      requiredRunRate,
      firstInningsScore:
        matchDoc.currentInnings === 2
          ? `${matchDoc.inningsData[0].battingShort} ${matchDoc.inningsData[0].runs}/${matchDoc.inningsData[0].wickets} (${matchDoc.inningsData[0].overs})`
          : null,
    },
    inningsData: matchDoc.inningsData.map((item) => ({
      inningsNumber: item.inningsNumber,
      battingTeam: item.battingTeam,
      battingShort: item.battingShort,
      bowlingTeam: item.bowlingTeam,
      bowlingShort: item.bowlingShort,
      runs: item.runs,
      wickets: item.wickets,
      legalBalls: item.legalBalls,
      overs: item.overs,
      runRate: item.runRate,
      extras: item.extras,
      striker: item.striker,
      nonStriker: item.nonStriker,
      bowler: item.bowler,
      completedOversRuns: item.completedOversRuns,
      fallOfWickets: item.fallOfWickets,
      batsmen: Object.values(item.batsmenStats || {}).sort((a, b) => a.order - b.order),
      bowlers: Object.values(item.bowlersStats || {}),
      summary: item.summary,
    })),
    updatedAt: matchDoc.updatedAt,
  };
}
