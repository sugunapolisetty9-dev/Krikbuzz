import { Router } from 'express';
import { collections } from '../db.js';
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth.js';
import { BUCKETS, formatMatchPublic } from '../services/cricketEngine.js';
import { deliverBall, getMatchWithState, resetMatchCycle } from '../services/matchService.js';
import { checkRateLimit } from '../services/rateLimiter.js';
import { answerMatchQuestion, moderateChatMessage } from '../services/ai.js';
import { pubsub } from '../services/pubsub.js';

const router = Router();

router.get('/', async (_req, res, next) => {
  try {
    const { matches, balls } = collections();
    const list = await matches.find({}).sort({ updatedAt: -1 }).toArray();
    const formatted = await Promise.all(
      list.map(async (m) => {
        const cycleBalls = await balls
          .find({ matchId: m._id, cycle: m.cycle })
          .sort({ seq: 1 })
          .toArray();
        return formatMatchPublic(m, cycleBalls);
      })
    );
    return res.json({ matches: formatted });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const state = await getMatchWithState(req.params.id);
    if (!state) {
      return res.status(404).json({ error: 'Match not found' });
    }
    return res.json({ match: state.publicMatch });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/balls', async (req, res, next) => {
  try {
    const { matches, balls } = collections();
    const match = await matches.findOne({ _id: req.params.id });
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const since = Math.max(0, Number.parseInt(req.query.since ?? '0', 10) || 0);
    const filter = { matchId: req.params.id, seq: { $gt: since } };
    if (req.query.cycle === 'current') {
      filter.cycle = match.cycle;
    }

    const list = await balls.find(filter).sort({ seq: 1 }).toArray();
    return res.json({ balls: list });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/predictions', requireAuth, async (req, res, next) => {
  try {
    const { matches, balls, predictions } = collections();
    const match = await matches.findOne({ _id: req.params.id });
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const innings = Number.parseInt(req.body?.innings, 10);
    const over = Number.parseInt(req.body?.over, 10);
    const bucket = String(req.body?.bucket || '').trim();

    if (![1, 2].includes(innings)) {
      return res.status(400).json({ error: 'innings must be 1 or 2' });
    }
    if (!Number.isInteger(over) || over < 1 || over > match.oversPerInnings) {
      return res
        .status(400)
        .json({ error: `over must be an integer between 1 and ${match.oversPerInnings}` });
    }
    if (!BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: 'bucket must be one of: 0-5, 6-10, 11+' });
    }

    // Lock check (M4): locked once the over has started, or if match/innings already moved past it
    if (match.status === 'completed') {
      return res.status(409).json({ error: 'Match has completed; predictions are locked' });
    }
    if (innings < match.currentInnings) {
      return res.status(409).json({ error: `Innings ${innings} is already complete` });
    }
    if (match.status === 'innings_break' && innings === 1) {
      return res.status(409).json({ error: 'Innings 1 is already complete' });
    }

    const ballsInTargetOver = await balls.countDocuments({
      matchId: req.params.id,
      cycle: match.cycle,
      innings,
      over,
    });
    if (ballsInTargetOver > 0) {
      return res.status(409).json({
        error: `Predictions for innings ${innings} over ${over} are locked because the over has already started`,
      });
    }

    const existing = await predictions.findOne({
      matchId: req.params.id,
      cycle: match.cycle,
      userId: req.user.id,
      innings,
      over,
    });
    if (existing) {
      return res.status(409).json({
        error: `You already placed a prediction for innings ${innings} over ${over}`,
      });
    }

    const doc = {
      matchId: req.params.id,
      cycle: match.cycle,
      userId: req.user.id,
      userName: req.user.name,
      innings,
      over,
      bucket,
      status: 'pending',
      actualRuns: null,
      actualBucket: null,
      pointsAwarded: 0,
      createdAt: new Date(),
    };

    const result = await predictions.insertOne(doc);
    return res.status(201).json({
      prediction: { id: String(result.insertedId), ...doc },
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ error: 'Only one prediction per fan per over is allowed' });
    }
    return next(err);
  }
});

router.get('/:id/predictions/me', requireAuth, async (req, res, next) => {
  try {
    const { matches, predictions } = collections();
    const match = await matches.findOne({ _id: req.params.id });
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const list = await predictions
      .find({ matchId: req.params.id, cycle: match.cycle, userId: req.user.id })
      .sort({ innings: 1, over: 1 })
      .toArray();
    return res.json({ predictions: list });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/leaderboard', async (req, res, next) => {
  try {
    const { matches, predictions } = collections();
    const match = await matches.findOne({ _id: req.params.id });
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const rows = await predictions
      .aggregate([
        { $match: { matchId: req.params.id } },
        {
          $group: {
            _id: '$userId',
            userName: { $last: '$userName' },
            points: { $sum: '$pointsAwarded' },
            exactHits: {
              $sum: {
                $cond: [{ $eq: ['$pointsAwarded', 10] }, 1, 0],
              },
            },
            nearHits: {
              $sum: {
                $cond: [{ $eq: ['$pointsAwarded', 3] }, 1, 0],
              },
            },
            scoredPredictions: {
              $sum: {
                $cond: [{ $eq: ['$status', 'scored'] }, 1, 0],
              },
            },
            totalPredictions: { $sum: 1 },
          },
        },
        { $sort: { points: -1, exactHits: -1, nearHits: -1, totalPredictions: 1, userName: 1 } },
        { $limit: 50 },
      ])
      .toArray();

    const leaderboard = rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r._id,
      name: r.userName,
      points: r.points,
      exactHits: r.exactHits,
      nearHits: r.nearHits,
      scoredPredictions: r.scoredPredictions,
      totalPredictions: r.totalPredictions,
    }));

    return res.json({ leaderboard });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/chat', async (req, res, next) => {
  try {
    const { matches, chatMessages } = collections();
    const match = await matches.findOne({ _id: req.params.id });
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const list = await chatMessages
      .find({ matchId: req.params.id })
      .sort({ createdAt: -1 })
      .limit(60)
      .toArray();
    return res.json({ messages: list.reverse() });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/chat', requireAuth, async (req, res, next) => {
  try {
    const { matches, chatMessages } = collections();
    const match = await matches.findOne({ _id: req.params.id });
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Message text cannot be empty' });
    }
    if (text.length > 500) {
      return res.status(400).json({ error: 'Message text must be 500 characters or fewer' });
    }

    // M5: Check 5 messages / 10s rate limit before running moderation
    const rateKey = `chat:${req.params.id}:${req.user.id}`;
    const peekRate = await checkRateLimit(rateKey, 5, 10_000, { consume: false });
    if (!peekRate.allowed) {
      res.set('Retry-After', String(Math.ceil(peekRate.retryAfterMs / 1000)));
      return res.status(429).json({
        error: 'Rate limit exceeded: maximum 5 chat messages per 10 seconds',
        retryAfterMs: peekRate.retryAfterMs,
      });
    }

    // M5: AI moderation blocks abuse with HTTP 422 (does not consume valid chat quota)
    const mod = await moderateChatMessage(text);
    if (!mod.allowed) {
      return res.status(422).json({
        error: mod.reason || 'Message blocked by AI moderation',
        code: 'MODERATION_BLOCKED',
      });
    }

    // Consume rate-limit slot once message passes moderation
    const rate = await checkRateLimit(rateKey, 5, 10_000, { consume: true });
    if (!rate.allowed) {
      res.set('Retry-After', String(Math.ceil(rate.retryAfterMs / 1000)));
      return res.status(429).json({
        error: 'Rate limit exceeded: maximum 5 chat messages per 10 seconds',
        retryAfterMs: rate.retryAfterMs,
      });
    }

    const msgDoc = {
      matchId: req.params.id,
      userId: req.user.id,
      userName: req.user.name,
      role: req.user.role,
      text,
      createdAt: new Date(),
    };
    const result = await chatMessages.insertOne(msgDoc);
    const saved = { id: String(result.insertedId), ...msgDoc };

    await pubsub.publish(req.params.id, {
      type: 'chat',
      matchId: req.params.id,
      message: saved,
    });

    return res.status(201).json({ message: saved });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/ask', optionalAuth, async (req, res, next) => {
  try {
    const question = String(req.body?.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'Question is required' });
    }
    if (question.length > 400) {
      return res.status(400).json({ error: 'Question must be 400 characters or fewer' });
    }

    const state = await getMatchWithState(req.params.id);
    if (!state) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const { answer, source } = await answerMatchQuestion(question, state.match, state.cycleBalls);
    return res.json({ answer, source });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const action = req.body?.action || 'ball';
    const matchId = req.params.id;

    if (action === 'reset') {
      const match = await resetMatchCycle(matchId);
      return res.json({ match });
    }

    if (action === 'over') {
      const delivered = [];
      let latestMatch = null;
      for (let i = 0; i < 12; i++) {
        const resBall = await deliverBall(matchId);
        delivered.push(resBall.ball);
        latestMatch = resBall.match;
        if (resBall.ball.overCompleted || resBall.ball.inningsCompleted) break;
      }
      return res.json({
        ball: delivered[delivered.length - 1],
        balls: delivered,
        match: latestMatch,
      });
    }

    const count = Math.max(1, Math.min(36, Number.parseInt(req.body?.count ?? '1', 10) || 1));
    const outcome = req.body?.outcome || null;

    if (count === 1) {
      const result = await deliverBall(matchId, outcome);
      return res.json(result);
    }

    const delivered = [];
    let latestMatch = null;
    for (let i = 0; i < count; i++) {
      const resBall = await deliverBall(matchId, outcome);
      delivered.push(resBall.ball);
      latestMatch = resBall.match;
    }
    return res.json({
      ball: delivered[delivered.length - 1],
      balls: delivered,
      match: latestMatch,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
