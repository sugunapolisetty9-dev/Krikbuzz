import { collections } from '../db.js';
import { config } from '../config.js';
import {
  applyDelivery,
  createDemoMatchDoc,
  formatMatchPublic,
  pickRealisticOutcome,
  scorePredictionBucket,
} from './cricketEngine.js';
import { generateBallCommentary, generateInningsSummary } from './ai.js';
import { pubsub } from './pubsub.js';

// Serialize single-match ball application per process to prevent out-of-order updates
const matchQueues = new Map();

function enqueueForMatch(matchId, task) {
  const prev = matchQueues.get(matchId) || Promise.resolve();
  const next = prev.then(task, task);
  matchQueues.set(matchId, next.catch(() => {}));
  return next;
}

export async function ensureDemoMatch() {
  const { matches } = collections();
  const existing = await matches.findOne({ _id: 'demo' });
  if (existing) return existing;

  const doc = createDemoMatchDoc(1, config.demoOversPerInnings, 0);
  try {
    await matches.insertOne(doc);
    return doc;
  } catch (err) {
    if (err?.code === 11000) {
      return matches.findOne({ _id: 'demo' });
    }
    throw err;
  }
}

export async function getMatchWithState(matchId) {
  const { matches, balls } = collections();
  const match = await matches.findOne({ _id: matchId });
  if (!match) return null;

  const cycleBalls = await balls
    .find({ matchId, cycle: match.cycle })
    .sort({ seq: 1 })
    .toArray();
  return { match, cycleBalls, publicMatch: formatMatchPublic(match, cycleBalls) };
}

async function scoreCompletedOverPredictions(matchId, cycle, completedOverInfo) {
  if (!completedOverInfo) return [];
  const { predictions } = collections();
  const { innings, over, runs, bucket } = completedOverInfo;

  const pending = await predictions
    .find({ matchId, cycle, innings, over, status: 'pending' })
    .toArray();
  if (!pending.length) return [];

  const ops = pending.map((p) => {
    const points = scorePredictionBucket(p.bucket, bucket);
    return {
      updateOne: {
        filter: { _id: p._id },
        update: {
          $set: {
            status: 'scored',
            actualRuns: runs,
            actualBucket: bucket,
            pointsAwarded: points,
            scoredAt: new Date(),
          },
        },
      },
    };
  });

  await predictions.bulkWrite(ops);
  return pending.map((p) => ({
    userId: p.userId,
    userName: p.userName,
    innings,
    over,
    predictedBucket: p.bucket,
    actualBucket: bucket,
    actualRuns: runs,
    pointsAwarded: scorePredictionBucket(p.bucket, bucket),
  }));
}

export async function deliverBall(matchId, outcomeOverride = null) {
  return enqueueForMatch(matchId, async () => {
    const { matches, balls } = collections();
    let match = await matches.findOne({ _id: matchId });
    if (!match && matchId === 'demo') {
      match = await ensureDemoMatch();
    }
    if (!match) {
      throw Object.assign(new Error('Match not found'), { status: 404 });
    }

    // If in innings break or completed, transition cleanly before bowling next delivery
    if (match.status === 'innings_break') {
      await matches.updateOne(
        { _id: matchId },
        { $set: { status: 'live', currentInnings: 2, updatedAt: new Date() } }
      );
      match = await matches.findOne({ _id: matchId });
      await pubsub.publish(matchId, {
        type: 'match_state',
        matchId,
        match: formatMatchPublic(match),
      });
    } else if (match.status === 'completed') {
      const nextCycleDoc = createDemoMatchDoc(
        (match.cycle || 1) + 1,
        match.oversPerInnings || config.demoOversPerInnings,
        match.lastSeq || 0
      );
      await matches.replaceOne({ _id: matchId }, nextCycleDoc);
      match = nextCycleDoc;
      await pubsub.publish(matchId, {
        type: 'match_state',
        matchId,
        match: formatMatchPublic(match),
      });
    }

    // Atomically reserve strictly increasing seq across all instances
    const seqUpdate = await matches.findOneAndUpdate(
      { _id: matchId },
      { $inc: { lastSeq: 1 } },
      { returnDocument: 'after' }
    );
    const seq = seqUpdate.lastSeq;

    const outcome = outcomeOverride || pickRealisticOutcome(match);
    const { updatedMatch, ballDoc, completedOverInfo, inningsEndedInfo } = applyDelivery(
      match,
      outcome,
      seq
    );

    // Persist ball & updated match state
    await balls.insertOne(ballDoc);
    await matches.replaceOne({ _id: matchId }, updatedMatch);

    // Immediately broadcast ball event over WebSocket/Redis pubsub (<10ms, never waiting for AI)
    const publicMatch = formatMatchPublic(updatedMatch);
    await pubsub.publish(matchId, {
      type: 'ball',
      matchId,
      seq: ballDoc.seq,
      ball: ballDoc,
      match: publicMatch,
    });

    // Non-blocking AI commentary generation (M6a: never blocks live feed)
    setImmediate(async () => {
      try {
        const { commentary, source } = await generateBallCommentary(ballDoc);
        await balls.updateOne(
          { matchId, seq: ballDoc.seq },
          { $set: { commentary, commentarySource: source } }
        );
        await pubsub.publish(matchId, {
          type: 'commentary',
          matchId,
          seq: ballDoc.seq,
          cycle: ballDoc.cycle,
          commentary,
          source,
        });
      } catch (err) {
        console.error('[ai] Non-blocking commentary failed:', err.message);
      }
    });

    // Score over predictions immediately if over completed
    if (completedOverInfo) {
      const scoredList = await scoreCompletedOverPredictions(
        matchId,
        updatedMatch.cycle,
        completedOverInfo
      );
      await pubsub.publish(matchId, {
        type: 'over_completed',
        matchId,
        cycle: updatedMatch.cycle,
        ...completedOverInfo,
        scoredCount: scoredList.length,
      });
    }

    // G2: Non-blocking AI Innings Summary with 3 highlights when innings ends
    if (inningsEndedInfo) {
      setImmediate(async () => {
        try {
          const summary = await generateInningsSummary(updatedMatch, inningsEndedInfo.innings);
          if (summary) {
            const field = `inningsData.${inningsEndedInfo.innings - 1}.summary`;
            await matches.updateOne(
              { _id: matchId, cycle: updatedMatch.cycle },
              { $set: { [field]: summary } }
            );
            await pubsub.publish(matchId, {
              type: 'innings_summary',
              matchId,
              cycle: updatedMatch.cycle,
              innings: inningsEndedInfo.innings,
              summary,
            });
          }
        } catch (err) {
          console.error('[ai] Innings summary error:', err.message);
        }
      });
    }

    return { ball: ballDoc, match: publicMatch };
  });
}

export async function resetMatchCycle(matchId) {
  return enqueueForMatch(matchId, async () => {
    const { matches } = collections();
    const existing = await matches.findOne({ _id: matchId });
    const nextCycle = (existing?.cycle || 0) + 1;
    const preserveSeq = existing?.lastSeq || 0;
    const fresh = createDemoMatchDoc(
      nextCycle,
      existing?.oversPerInnings || config.demoOversPerInnings,
      preserveSeq
    );
    fresh._id = matchId;
    fresh.id = matchId;
    await matches.replaceOne({ _id: matchId }, fresh, { upsert: true });
    const pub = formatMatchPublic(fresh);
    await pubsub.publish(matchId, {
      type: 'match_state',
      matchId,
      match: pub,
    });
    return pub;
  });
}
