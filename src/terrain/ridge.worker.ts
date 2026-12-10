import { ridgeWay, type Corridor } from '../model/ridgeRoute';
import type { Vec2 } from '../model/types';

/** Looks for a border's way along the crest in a corridor read on the main thread (see crestWays.ts); replies with the way. */
self.onmessage = (e: MessageEvent<{ id: number; c: Corridor; b: Vec2; seaLevel: number }>) => {
  const { id, c, b, seaLevel } = e.data;
  (self as unknown as Worker).postMessage({ id, way: ridgeWay(c, b, seaLevel) });
};
