import { config } from '../config.js';
import { collections } from '../db.js';
import { deliverBall } from './matchService.js';
import { pubsub } from './pubsub.js';

export function startDemoSimulator() {
  if (!config.enableSimulator) {
    return { stop: () => {} };
  }

  let stopped = false;
  let timer = null;
  let pauseTicks = 0;

  async function tick() {
    if (stopped) return;
    try {
      const isLeader = await pubsub.acquireLeaderLock('krikbuzz:sim:demo', 4500);
      if (isLeader) {
        if (pauseTicks > 0) {
          pauseTicks -= 1;
        } else {
          const { matches } = collections();
          const current = await matches.findOne({ _id: 'demo' });
          const res = await deliverBall('demo');
          // Briefly pause after an innings ends or match ends so fans can read the AI summary
          if (res.ball.inningsCompleted && current?.status === 'live') {
            pauseTicks = res.match.status === 'completed' ? 3 : 2;
          }
        }
      }
    } catch (err) {
      console.error('[simulator] Tick error:', err.message);
    } finally {
      if (!stopped) {
        timer = setTimeout(tick, config.simulatorIntervalMs);
        timer.unref?.();
      }
    }
  }

  timer = setTimeout(tick, config.simulatorIntervalMs);
  timer.unref?.();

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
